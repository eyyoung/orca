// Coordinates three-tier session completion mark sync across paired hosts, relayed children, and local DeviceStore.
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { HomeActivityMarkEndpoint } from './home-activity-marks-endpoint'
import { HomeActivityMarksPersistence } from './home-activity-marks-persistence'
import {
  enqueueRestoredDirtyMarksForTarget,
  lookupColdStartParentMirrorMark,
  reconcileEndpointMarksUpdate,
  reconcileSettledEndpointWrite
} from './home-activity-marks-reconcile'
import {
  capTimestampRecord,
  MAX_PANE_KEY_LENGTH,
  resolveHomeActivityMarkRoute,
  type HomeActivityMarkRoute,
  type HomeActivityMarkTargetDescriptor,
  type HomeCompletionWriteEntry
} from './home-activity-marks-routing'

export {
  agentActivityMarksRead,
  agentActivityMarkWrite,
  HOME_ACTIVITY_MARKS_STORE_KEY,
  resolveHomeActivityMarkRoute,
  toParentDesktopRelayedPaneKey,
  type HomeActivityMarkRoute,
  type HomeActivityMarkTargetDescriptor,
  type HomeCompletionWriteEntry
} from './home-activity-marks-routing'

export class HomeActivityMarksCoordinator {
  private routesByTargetKey = new Map<string, HomeActivityMarkRoute>()
  private endpoints = new Map<string, HomeActivityMarkEndpoint>()
  private localByTargetKey = new Map<string, Record<string, number>>()
  private persistedEndpointMarks = new Map<string, Record<string, number>>()
  private dirtyByTargetKey = new Map<string, Record<string, number | null>>()
  private persistence = new HomeActivityMarksPersistence({
    localByTargetKey: this.localByTargetKey,
    persistedEndpointMarks: this.persistedEndpointMarks,
    dirtyByTargetKey: this.dirtyByTargetKey
  })
  private listeners = new Set<() => void>()
  private version = 0

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getVersion = (): number => this.version

  getRoute(targetKey: string): HomeActivityMarkRoute | undefined {
    return this.routesByTargetKey.get(targetKey)
  }

  /** Resolves the current completion timestamp for (targetKey, paneKey) across Tier 1, Tier 2, and Tier 3. */
  getCompletedAt(targetKey: string, paneKey: string): number | undefined {
    const dirty = this.dirtyByTargetKey.get(targetKey)
    if (dirty && Object.hasOwn(dirty, paneKey)) {
      const value = dirty[paneKey]
      return value === null ? undefined : value
    }

    const route = this.routesByTargetKey.get(targetKey)
    if (route && route.endpointKey !== null) {
      const endpoint = this.endpoints.get(route.endpointKey)
      const wireKey = route.toWirePaneKey(paneKey)
      if (endpoint) {
        const remote = endpoint.readWireMark(wireKey)
        if (remote.known) {
          return remote.value
        }
      }
      const mirroredEndpoint = this.persistedEndpointMarks.get(route.endpointKey)
      if (mirroredEndpoint && Object.hasOwn(mirroredEndpoint, wireKey)) {
        return mirroredEndpoint[wireKey]
      }
    }

    const local = this.localByTargetKey.get(targetKey)
    if (local && Object.hasOwn(local, paneKey)) {
      return local[paneKey]
    }

    return lookupColdStartParentMirrorMark({
      targetKey,
      paneKey,
      endpoints: this.endpoints,
      persistedEndpointMarks: this.persistedEndpointMarks
    })
  }

  /** Hydrates local completion marks and offline mirrors from processDeviceStore(). */
  async hydrateHosts(hostIds: readonly string[]): Promise<void> {
    const hydrated = await this.persistence.hydrateHosts(hostIds)
    if (!hydrated) {
      return
    }
    for (const [targetKey, route] of this.routesByTargetKey) {
      if (route.endpointKey !== null) {
        enqueueRestoredDirtyMarksForTarget({
          targetKey,
          route,
          dirtyByTargetKey: this.dirtyByTargetKey,
          endpoints: this.endpoints
        })
      }
    }
    this.emit()
  }

  /** Registers or updates active sync targets (paired hosts + deduplicated ready relayed children). */
  syncTargets(descriptors: readonly HomeActivityMarkTargetDescriptor[]): void {
    const activeTargets = new Set<string>()
    const activeEndpoints = new Map<
      string,
      { hostId: string; client: RpcClient; eventClient: RpcClient }
    >()
    let changed = false

    for (const descriptor of descriptors) {
      activeTargets.add(descriptor.targetKey)
      const route = resolveHomeActivityMarkRoute(descriptor)
      const previous = this.routesByTargetKey.get(descriptor.targetKey)
      if (
        !previous ||
        previous.tier !== route.tier ||
        previous.endpointKey !== route.endpointKey ||
        previous.client !== route.client ||
        previous.eventClient !== route.eventClient
      ) {
        this.routesByTargetKey.set(descriptor.targetKey, route)
        changed = true
      }
      if (route.endpointKey !== null) {
        activeEndpoints.set(route.endpointKey, {
          hostId: route.hostId,
          client: route.client,
          eventClient: route.eventClient
        })
      }
    }

    for (const targetKey of Array.from(this.routesByTargetKey.keys())) {
      if (!activeTargets.has(targetKey)) {
        this.routesByTargetKey.delete(targetKey)
        changed = true
      }
    }

    for (const [endpointKey, endpoint] of Array.from(this.endpoints.entries())) {
      const next = activeEndpoints.get(endpointKey)
      if (!next || next.client !== endpoint.client || next.eventClient !== endpoint.eventClient) {
        endpoint.dispose()
        this.endpoints.delete(endpointKey)
        changed = true
      }
    }

    for (const [endpointKey, config] of activeEndpoints) {
      if (!this.endpoints.has(endpointKey)) {
        const endpoint = new HomeActivityMarkEndpoint(
          endpointKey,
          config.hostId,
          config.client,
          config.eventClient,
          this.persistedEndpointMarks.get(endpointKey),
          {
            onMarksUpdated: (ep, reset) => {
              reconcileEndpointMarksUpdate({
                endpoint: ep,
                reset,
                routesByTargetKey: this.routesByTargetKey,
                localByTargetKey: this.localByTargetKey,
                dirtyByTargetKey: this.dirtyByTargetKey,
                persistedEndpointMarks: this.persistedEndpointMarks
              })
              this.persistence.schedulePersist(ep.hostId)
              this.emit()
            },
            onWriteSettled: (ep, sent, unsupported) => {
              reconcileSettledEndpointWrite({
                endpoint: ep,
                acknowledgedWirePatch: sent,
                routesByTargetKey: this.routesByTargetKey,
                dirtyByTargetKey: this.dirtyByTargetKey
              })
              this.persistence.schedulePersist(ep.hostId)
              if (unsupported) {
                this.emit()
              }
            }
          }
        )
        this.endpoints.set(endpointKey, endpoint)
        if (endpoint.client.getState() === 'connected') {
          endpoint.read()
        }
        changed = true
      }
    }

    for (const [targetKey, route] of this.routesByTargetKey) {
      if (route.endpointKey !== null) {
        enqueueRestoredDirtyMarksForTarget({
          targetKey,
          route,
          dirtyByTargetKey: this.dirtyByTargetKey,
          endpoints: this.endpoints
        })
      }
    }
    if (changed) {
      this.emit()
    }
  }

  /** Applies completion/reopen/undo writes across Tier 1, Tier 2, and Tier 3 targets. */
  applyCompletionWrites(entries: readonly HomeCompletionWriteEntry[]): void {
    if (entries.length === 0) {
      return
    }
    const touchedHosts = new Set<string>()
    for (const entry of entries) {
      if (!entry.paneKey || entry.paneKey.length > MAX_PANE_KEY_LENGTH) {
        continue
      }
      touchedHosts.add(entry.hostId)
      const local = { ...this.localByTargetKey.get(entry.targetKey) }
      if (entry.completedAt === null) {
        delete local[entry.paneKey]
      } else {
        local[entry.paneKey] = entry.completedAt
      }
      this.localByTargetKey.set(entry.targetKey, capTimestampRecord(local))

      const route = this.routesByTargetKey.get(entry.targetKey)
      if (!route || route.tier === 'local-only' || route.endpointKey === null) {
        continue
      }
      const endpoint = this.endpoints.get(route.endpointKey)
      if (endpoint && endpoint.unsupportedEpoch !== null) {
        continue
      }

      const dirty = { ...this.dirtyByTargetKey.get(entry.targetKey) }
      dirty[entry.paneKey] = entry.completedAt
      this.dirtyByTargetKey.set(entry.targetKey, dirty)

      const wireKey = route.toWirePaneKey(entry.paneKey)
      const mirrored = { ...this.persistedEndpointMarks.get(route.endpointKey) }
      if (entry.completedAt === null) {
        delete mirrored[wireKey]
      } else {
        mirrored[wireKey] = entry.completedAt
      }
      this.persistedEndpointMarks.set(route.endpointKey, capTimestampRecord(mirrored))
      endpoint?.queueWrite(
        wireKey,
        entry.completedAt,
        route.tier === 'host-v2' && entry.acknowledgeRead === true
      )
    }

    for (const hostId of touchedHosts) {
      this.persistence.schedulePersist(hostId)
    }
    this.emit()
  }

  refreshAllEndpoints(): void {
    for (const endpoint of this.endpoints.values()) {
      endpoint.read()
    }
  }

  forgetHost(hostId: string): void {
    this.persistence.forgetHost(hostId)
    const prefix = `${hostId}|`
    for (const map of [
      this.localByTargetKey,
      this.dirtyByTargetKey,
      this.routesByTargetKey,
      this.persistedEndpointMarks
    ]) {
      for (const key of Array.from(map.keys())) {
        if (key.startsWith(prefix)) {
          map.delete(key)
        }
      }
    }
    for (const [endpointKey, endpoint] of Array.from(this.endpoints)) {
      if (endpoint.hostId === hostId) {
        endpoint.dispose()
        this.endpoints.delete(endpointKey)
      }
    }
    this.emit()
  }

  async flushPersistenceForHost(hostId: string): Promise<void> {
    await this.persistence.flushHost(hostId)
  }

  dispose(): void {
    for (const endpoint of this.endpoints.values()) {
      endpoint.dispose()
    }
    this.endpoints.clear()
    this.persistence.dispose()
  }

  private emit(): void {
    this.version += 1
    for (const listener of this.listeners) {
      listener()
    }
  }
}

const processCoordinator = new HomeActivityMarksCoordinator()

export function processHomeActivityMarksCoordinator(): HomeActivityMarksCoordinator {
  return processCoordinator
}

export function hydrateHomeActivityMarks(hostIds: readonly string[]): Promise<void> {
  return processCoordinator.hydrateHosts(hostIds)
}

export function forgetHomeActivityMarks(hostId: string): void {
  processCoordinator.forgetHost(hostId)
}
