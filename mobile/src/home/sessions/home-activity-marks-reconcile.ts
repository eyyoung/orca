// Pure reconciliation helpers merging endpoint activity-mark snapshots and write acks into target maps.
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import type { HomeActivityMarkEndpoint } from './home-activity-marks-endpoint'
import {
  capTimestampRecord,
  toParentDesktopRelayedPaneKey,
  type HomeActivityMarkRoute
} from './home-activity-marks-routing'
import { homeSessionTargetKey } from './home-global-session-types'

export function lookupColdStartParentMirrorMark(args: {
  targetKey: string
  paneKey: string
  endpoints: ReadonlyMap<string, HomeActivityMarkEndpoint>
  persistedEndpointMarks: ReadonlyMap<string, Record<string, number>>
}): number | undefined {
  const sep = args.targetKey.indexOf('|')
  if (sep <= 0) {
    return undefined
  }
  const hostId = args.targetKey.slice(0, sep)
  const executionHostId = args.targetKey.slice(sep + 1)
  if (executionHostId === LOCAL_EXECUTION_HOST_ID) {
    return undefined
  }
  const parentEndpointKey = homeSessionTargetKey(hostId, LOCAL_EXECUTION_HOST_ID)
  const parentMirror =
    args.endpoints.get(parentEndpointKey)?.marksByWireKey ??
    args.persistedEndpointMarks.get(parentEndpointKey)
  if (!parentMirror) {
    return undefined
  }
  const mirroredKey = toParentDesktopRelayedPaneKey(args.paneKey)
  return Object.hasOwn(parentMirror, mirroredKey) ? parentMirror[mirroredKey] : undefined
}

export function reconcileEndpointMarksUpdate(args: {
  endpoint: HomeActivityMarkEndpoint
  reset: boolean
  routesByTargetKey: ReadonlyMap<string, HomeActivityMarkRoute>
  localByTargetKey: Map<string, Record<string, number>>
  dirtyByTargetKey: ReadonlyMap<string, Record<string, number | null>>
  persistedEndpointMarks: Map<string, Record<string, number>>
}): void {
  const { endpoint, reset, routesByTargetKey, localByTargetKey, dirtyByTargetKey } = args
  args.persistedEndpointMarks.set(endpoint.endpointKey, { ...endpoint.marksByWireKey })
  for (const [targetKey, route] of routesByTargetKey) {
    if (route.endpointKey !== endpoint.endpointKey) {
      continue
    }
    const dirty = dirtyByTargetKey.get(targetKey)
    const previous = localByTargetKey.get(targetKey) ?? {}
    const next: Record<string, number> = reset ? {} : { ...previous }
    if (route.tier === 'host-v2') {
      for (const [paneKey, value] of Object.entries(endpoint.marksByWireKey)) {
        if (!dirty || !Object.hasOwn(dirty, paneKey)) {
          next[paneKey] = value
        }
      }
    } else if (route.tier === 'parent-desktop-proxy') {
      for (const paneKey of Object.keys(previous)) {
        if (dirty && Object.hasOwn(dirty, paneKey)) {
          continue
        }
        const wireKey = route.toWirePaneKey(paneKey)
        if (Object.hasOwn(endpoint.marksByWireKey, wireKey)) {
          next[paneKey] = endpoint.marksByWireKey[wireKey]
        } else {
          delete next[paneKey]
        }
      }
    }
    if (dirty) {
      for (const [paneKey, value] of Object.entries(dirty)) {
        if (value === null) {
          delete next[paneKey]
        } else {
          next[paneKey] = value
        }
      }
    }
    localByTargetKey.set(targetKey, capTimestampRecord(next))
  }
}

export function reconcileSettledEndpointWrite(args: {
  endpoint: HomeActivityMarkEndpoint
  acknowledgedWirePatch: Readonly<Record<string, number | null>>
  routesByTargetKey: ReadonlyMap<string, HomeActivityMarkRoute>
  dirtyByTargetKey: Map<string, Record<string, number | null>>
}): void {
  const { endpoint, acknowledgedWirePatch, routesByTargetKey, dirtyByTargetKey } = args
  for (const [targetKey, route] of routesByTargetKey) {
    if (route.endpointKey !== endpoint.endpointKey) {
      continue
    }
    const dirty = dirtyByTargetKey.get(targetKey)
    if (!dirty) {
      continue
    }
    let mutated = false
    const nextDirty = { ...dirty }
    for (const [paneKey, dirtyVal] of Object.entries(dirty)) {
      const wireKey = route.toWirePaneKey(paneKey)
      if (
        Object.hasOwn(acknowledgedWirePatch, wireKey) &&
        acknowledgedWirePatch[wireKey] === dirtyVal &&
        !Object.hasOwn(endpoint.pendingPatch, wireKey)
      ) {
        delete nextDirty[paneKey]
        mutated = true
      }
    }
    if (mutated) {
      if (Object.keys(nextDirty).length === 0) {
        dirtyByTargetKey.delete(targetKey)
      } else {
        dirtyByTargetKey.set(targetKey, nextDirty)
      }
    }
  }
}

export function enqueueRestoredDirtyMarksForTarget(args: {
  targetKey: string
  route: HomeActivityMarkRoute
  dirtyByTargetKey: ReadonlyMap<string, Record<string, number | null>>
  endpoints: ReadonlyMap<string, HomeActivityMarkEndpoint>
}): void {
  if (args.route.endpointKey === null) {
    return
  }
  const dirty = args.dirtyByTargetKey.get(args.targetKey)
  if (!dirty || Object.keys(dirty).length === 0) {
    return
  }
  const endpoint = args.endpoints.get(args.route.endpointKey)
  if (!endpoint || endpoint.unsupportedEpoch !== null) {
    return
  }
  let queued = false
  for (const [paneKey, value] of Object.entries(dirty)) {
    const wireKey = args.route.toWirePaneKey(paneKey)
    if (!endpoint.isWireKeyQueued(wireKey)) {
      endpoint.pendingPatch[wireKey] = value
      queued = true
    }
  }
  if (queued && endpoint.client.getState() === 'connected') {
    endpoint.scheduleFlush()
  }
}
