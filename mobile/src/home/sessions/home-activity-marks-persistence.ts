// DeviceStore hydration and debounced per-host persistence for mobile session completion marks.
import {
  HOME_ACTIVITY_MARKS_STORE_KEY,
  parsePersistedMarksFile,
  type PersistedMarksFile
} from './home-activity-marks-routing'
import { homeSessionsDeviceStore } from './home-sessions-store'

const PERSIST_DEBOUNCE_MS = 400

export type HomeActivityMarksMaps = Readonly<{
  localByTargetKey: Map<string, Record<string, number>>
  persistedEndpointMarks: Map<string, Record<string, number>>
  dirtyByTargetKey: Map<string, Record<string, number | null>>
}>

export class HomeActivityMarksPersistence {
  private hydratedHosts = new Set<string>()
  private readingHosts = new Set<string>()
  private hostGenerations = new Map<string, number>()
  private persistTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private lastSerializedByHost = new Map<string, string>()

  constructor(private readonly maps: HomeActivityMarksMaps) {}

  generationOf(hostId: string): number {
    return this.hostGenerations.get(hostId) ?? 0
  }

  async hydrateHosts(hostIds: readonly string[]): Promise<boolean> {
    const toRead = hostIds.filter((id) => !this.hydratedHosts.has(id) && !this.readingHosts.has(id))
    if (toRead.length === 0) {
      return false
    }
    const readGenerations = new Map<string, number>()
    for (const hostId of toRead) {
      this.readingHosts.add(hostId)
      readGenerations.set(hostId, this.generationOf(hostId))
    }
    const store = await homeSessionsDeviceStore().catch(() => null)
    if (!store) {
      for (const hostId of toRead) {
        this.readingHosts.delete(hostId)
        if (this.generationOf(hostId) === readGenerations.get(hostId)) {
          this.hydratedHosts.add(hostId)
        }
      }
      return true
    }

    await Promise.all(
      toRead.map(async (hostId) => {
        const expectedGen = readGenerations.get(hostId)
        try {
          const read = await store
            .read(hostId, 'cache', [HOME_ACTIVITY_MARKS_STORE_KEY])
            .catch(() => null)
          if (this.generationOf(hostId) !== expectedGen) {
            return
          }
          const raw = read?.status === 'ok' ? (read.values[0] ?? null) : null
          if (raw !== null) {
            this.lastSerializedByHost.set(hostId, raw)
            const parsed = parsePersistedMarksFile(raw)
            if (parsed) {
              for (const [targetKey, marks] of Object.entries(parsed.byTarget)) {
                this.maps.localByTargetKey.set(targetKey, {
                  ...marks,
                  ...this.maps.localByTargetKey.get(targetKey)
                })
              }
              for (const [endpointKey, marks] of Object.entries(parsed.byEndpoint)) {
                this.maps.persistedEndpointMarks.set(endpointKey, {
                  ...marks,
                  ...this.maps.persistedEndpointMarks.get(endpointKey)
                })
              }
              for (const [targetKey, dirty] of Object.entries(parsed.dirtyByTarget)) {
                this.maps.dirtyByTargetKey.set(targetKey, {
                  ...dirty,
                  ...this.maps.dirtyByTargetKey.get(targetKey)
                })
              }
            }
          }
          if (read?.status === 'ok') {
            this.hydratedHosts.add(hostId)
          }
        } finally {
          this.readingHosts.delete(hostId)
        }
      })
    )
    return true
  }

  schedulePersist(hostId: string): void {
    const expectedGen = this.generationOf(hostId)
    const existing = this.persistTimers.get(hostId)
    if (existing) {
      clearTimeout(existing)
    }
    this.persistTimers.set(
      hostId,
      setTimeout(() => {
        this.persistTimers.delete(hostId)
        void this.writeHostPersistence(hostId, expectedGen)
      }, PERSIST_DEBOUNCE_MS)
    )
  }

  async flushHost(hostId: string): Promise<void> {
    const timer = this.persistTimers.get(hostId)
    if (timer) {
      clearTimeout(timer)
      this.persistTimers.delete(hostId)
    }
    await this.writeHostPersistence(hostId, this.generationOf(hostId))
  }

  forgetHost(hostId: string): void {
    this.hostGenerations.set(hostId, this.generationOf(hostId) + 1)
    this.hydratedHosts.delete(hostId)
    this.readingHosts.delete(hostId)
    this.lastSerializedByHost.delete(hostId)
    const timer = this.persistTimers.get(hostId)
    if (timer) {
      clearTimeout(timer)
      this.persistTimers.delete(hostId)
    }
  }

  dispose(): void {
    for (const timer of this.persistTimers.values()) {
      clearTimeout(timer)
    }
    this.persistTimers.clear()
  }

  private async writeHostPersistence(hostId: string, expectedGen: number): Promise<void> {
    if (this.generationOf(hostId) !== expectedGen) {
      return
    }
    const prefix = `${hostId}|`
    const byTarget: PersistedMarksFile['byTarget'] = {}
    for (const [targetKey, marks] of this.maps.localByTargetKey) {
      if (targetKey.startsWith(prefix) && Object.keys(marks).length > 0) {
        byTarget[targetKey] = marks
      }
    }
    const byEndpoint: PersistedMarksFile['byEndpoint'] = {}
    for (const [endpointKey, marks] of this.maps.persistedEndpointMarks) {
      if (endpointKey.startsWith(prefix) && Object.keys(marks).length > 0) {
        byEndpoint[endpointKey] = marks
      }
    }
    const dirtyByTarget: PersistedMarksFile['dirtyByTarget'] = {}
    for (const [targetKey, dirty] of this.maps.dirtyByTargetKey) {
      if (targetKey.startsWith(prefix) && Object.keys(dirty).length > 0) {
        dirtyByTarget[targetKey] = dirty
      }
    }
    const serialized = JSON.stringify({
      version: 1,
      byTarget,
      byEndpoint,
      dirtyByTarget
    } satisfies PersistedMarksFile)
    if (this.lastSerializedByHost.get(hostId) === serialized) {
      return
    }
    const store = await homeSessionsDeviceStore().catch(() => null)
    if (!store || this.generationOf(hostId) !== expectedGen) {
      return
    }
    const result = await store
      .write(hostId, 'cache', [{ key: HOME_ACTIVITY_MARKS_STORE_KEY, value: serialized }])
      .catch(() => null)
    if (result?.written && this.generationOf(hostId) === expectedGen) {
      this.lastSerializedByHost.set(hostId, serialized)
    }
  }
}
