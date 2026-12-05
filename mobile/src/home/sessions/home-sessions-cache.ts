// Persists slim per-host global session snapshots in processDeviceStore() so cold starts and disconnects
// keep sessions dimmed (stale: true) instead of blanking the list, then replace in-place per host on first live frame.
import type { HomeGlobalSessionItem } from './home-global-session-types'
import {
  fromCachedHomeSessionSnapshot,
  parsePersistedHomeSessionsFile,
  sameCachedTargetContent,
  toCachedHomeSessionSnapshot,
  type CachedHomeTargetEntry,
  type PersistedHomeSessionsFile
} from './home-sessions-cache-codec'
import { homeSessionsDeviceStore } from './home-sessions-store'

export { fromCachedHomeSessionSnapshot, toCachedHomeSessionSnapshot, type CachedHomeTargetEntry }

export const HOME_SESSIONS_CACHE_STORE_KEY = 'home.globalSessions.snapshot.v1'
const PERSIST_DEBOUNCE_MS = 1_000
const MAX_CACHED_SESSIONS_PER_TARGET = 250

export type HomeSessionsCacheState = Readonly<{
  targetsByKey: ReadonlyMap<string, CachedHomeTargetEntry>
  hydratedHostIds: ReadonlySet<string>
}>

export class HomeSessionsCacheStore {
  private targets = new Map<string, CachedHomeTargetEntry>()
  private hydrated = new Set<string>()
  private reading = new Set<string>()
  private generations = new Map<string, number>()
  private lastSerializedByHost = new Map<string, string>()
  private persistTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private listeners = new Set<() => void>()
  private snapshot: HomeSessionsCacheState = {
    targetsByKey: this.targets,
    hydratedHostIds: this.hydrated
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): HomeSessionsCacheState => this.snapshot

  private emit(): void {
    this.snapshot = {
      targetsByKey: new Map(this.targets),
      hydratedHostIds: new Set(this.hydrated)
    }
    for (const listener of this.listeners) {
      listener()
    }
  }

  private generationOf(hostId: string): number {
    return this.generations.get(hostId) ?? 0
  }

  /** Hydrates each paired host's persisted session snapshot once per generation. */
  async hydrateHosts(hostIds: readonly string[]): Promise<void> {
    const toRead = hostIds.filter((id) => !this.hydrated.has(id) && !this.reading.has(id))
    if (toRead.length === 0) {
      return
    }
    const readGenerations = new Map<string, number>()
    for (const hostId of toRead) {
      this.reading.add(hostId)
      readGenerations.set(hostId, this.generationOf(hostId))
    }
    const store = await homeSessionsDeviceStore().catch(() => null)
    if (!store) {
      for (const hostId of toRead) {
        this.reading.delete(hostId)
        if (this.generationOf(hostId) === readGenerations.get(hostId)) {
          this.hydrated.add(hostId)
        }
      }
      this.emit()
      return
    }
    await Promise.all(
      toRead.map(async (hostId) => {
        const expectedGen = readGenerations.get(hostId)
        try {
          const read = await store
            .read(hostId, 'cache', [HOME_SESSIONS_CACHE_STORE_KEY])
            .catch(() => null)
          if (this.generationOf(hostId) !== expectedGen) {
            return
          }
          const raw = read?.status === 'ok' ? (read.values[0] ?? null) : null
          if (raw !== null) {
            this.lastSerializedByHost.set(hostId, raw)
            const parsed = parsePersistedHomeSessionsFile(raw)
            if (parsed) {
              for (const [targetKey, entry] of Object.entries(parsed.targets)) {
                // Never overwrite a live first-frame snapshot that landed while disk hydration was in flight.
                if (!this.targets.has(targetKey)) {
                  this.targets.set(targetKey, {
                    targetKey,
                    hostId,
                    executionHostId: entry.executionHostId,
                    hostLabel: entry.hostLabel,
                    ...(entry.parentHostLabel ? { parentHostLabel: entry.parentHostLabel } : {}),
                    isRelayed: entry.isRelayed,
                    savedAt: entry.savedAt,
                    sessions: entry.sessions
                  })
                }
              }
            }
          }
          if (read?.status === 'ok') {
            this.hydrated.add(hostId)
          }
        } finally {
          this.reading.delete(hostId)
        }
      })
    )
    this.emit()
  }

  /** Replaces one host/relayed-child target's cached snapshot in-place and schedules disk persistence. */
  recordLiveTargetSessions(
    entry: Omit<CachedHomeTargetEntry, 'sessions' | 'savedAt'> & {
      sessions: readonly HomeGlobalSessionItem[]
      savedAt?: number
    }
  ): void {
    const slim = entry.sessions
      .slice(0, MAX_CACHED_SESSIONS_PER_TARGET)
      .map(toCachedHomeSessionSnapshot)
    const previous = this.targets.get(entry.targetKey)
    const nextEntry: CachedHomeTargetEntry = {
      targetKey: entry.targetKey,
      hostId: entry.hostId,
      executionHostId: entry.executionHostId,
      hostLabel: entry.hostLabel,
      ...(entry.parentHostLabel ? { parentHostLabel: entry.parentHostLabel } : {}),
      isRelayed: entry.isRelayed,
      savedAt: entry.savedAt ?? Date.now(),
      sessions: slim
    }
    if (previous && sameCachedTargetContent(previous, nextEntry)) {
      return
    }
    this.targets.set(entry.targetKey, nextEntry)
    this.emit()
    this.schedulePersist(entry.hostId)
  }

  /** Removes relayed targets that a connected desktop confirmed no longer exist. */
  pruneRelayedTargets(pairedHostId: string, activeRelayedTargetKeys: ReadonlySet<string>): void {
    let changed = false
    for (const [targetKey, entry] of this.targets) {
      if (
        entry.hostId === pairedHostId &&
        entry.isRelayed &&
        !activeRelayedTargetKeys.has(targetKey)
      ) {
        this.targets.delete(targetKey)
        changed = true
      }
    }
    if (changed) {
      this.emit()
      this.schedulePersist(pairedHostId)
    }
  }

  forgetHost(pairedHostId: string): void {
    this.generations.set(pairedHostId, this.generationOf(pairedHostId) + 1)
    this.hydrated.delete(pairedHostId)
    this.reading.delete(pairedHostId)
    this.lastSerializedByHost.delete(pairedHostId)
    const timer = this.persistTimers.get(pairedHostId)
    if (timer) {
      clearTimeout(timer)
      this.persistTimers.delete(pairedHostId)
    }
    let removed = false
    for (const [targetKey, entry] of this.targets) {
      if (entry.hostId === pairedHostId) {
        this.targets.delete(targetKey)
        removed = true
      }
    }
    if (removed) {
      this.emit()
    }
  }

  async flushHost(pairedHostId: string): Promise<void> {
    const timer = this.persistTimers.get(pairedHostId)
    if (timer) {
      clearTimeout(timer)
      this.persistTimers.delete(pairedHostId)
    }
    await this.writeHostNow(pairedHostId, this.generationOf(pairedHostId))
  }

  private schedulePersist(pairedHostId: string): void {
    const expectedGen = this.generationOf(pairedHostId)
    const existing = this.persistTimers.get(pairedHostId)
    if (existing) {
      clearTimeout(existing)
    }
    this.persistTimers.set(
      pairedHostId,
      setTimeout(() => {
        this.persistTimers.delete(pairedHostId)
        void this.writeHostNow(pairedHostId, expectedGen)
      }, PERSIST_DEBOUNCE_MS)
    )
  }

  private async writeHostNow(pairedHostId: string, expectedGen: number): Promise<void> {
    if (this.generationOf(pairedHostId) !== expectedGen) {
      return
    }
    const targets: PersistedHomeSessionsFile['targets'] = {}
    let savedAt = 0
    for (const [targetKey, entry] of this.targets) {
      if (entry.hostId !== pairedHostId) {
        continue
      }
      savedAt = Math.max(savedAt, entry.savedAt)
      targets[targetKey] = {
        hostLabel: entry.hostLabel,
        ...(entry.parentHostLabel ? { parentHostLabel: entry.parentHostLabel } : {}),
        executionHostId: entry.executionHostId,
        isRelayed: entry.isRelayed,
        savedAt: entry.savedAt,
        sessions: [...entry.sessions]
      }
    }
    const payload: PersistedHomeSessionsFile = { version: 1, savedAt, targets }
    const serialized = JSON.stringify(payload)
    if (this.lastSerializedByHost.get(pairedHostId) === serialized) {
      return
    }
    const store = await homeSessionsDeviceStore().catch(() => null)
    if (!store || this.generationOf(pairedHostId) !== expectedGen) {
      return
    }
    const result = await store
      .write(pairedHostId, 'cache', [{ key: HOME_SESSIONS_CACHE_STORE_KEY, value: serialized }])
      .catch(() => null)
    if (result?.written && this.generationOf(pairedHostId) === expectedGen) {
      this.lastSerializedByHost.set(pairedHostId, serialized)
    }
  }
}

const processCache = new HomeSessionsCacheStore()

export function processHomeSessionsCache(): HomeSessionsCacheStore {
  return processCache
}

export function hydrateHomeSessionsCache(hostIds: readonly string[]): Promise<void> {
  return processCache.hydrateHosts(hostIds)
}

export function forgetHomeSessionsCache(hostId: string): void {
  processCache.forgetHost(hostId)
}
