// Activity marks for agents that run on a paired host (a web client's host, a remote runtime) live on that host,
// so every device sees the same read / clear / unread. This window sends its per-key changes for those panes to
// their host and folds the host's changes back in, translating between the host's and this client's pane keys.
import { useAppStore } from '@/store'
import { createHostRetryBackoff } from '@/lib/send-retry-scheduling'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { AppState } from '@/store/types'
import {
  ACTIVITY_MARK_FIELDS,
  chunkActivityMarkPatch,
  diffActivityMarks,
  filterActivityMarkPatch,
  isActivityMarkPatchEmpty,
  type ActivityMarkField,
  type ActivityMarkPatch,
  type ActivityMarks
} from '../../../../shared/agent-status/activity-marks/activity-mark-patch'
import {
  AGENT_ACTIVITY_MARK_MAX_KEYS,
  AGENT_ACTIVITY_MARK_METHOD
} from '../../../../shared/rpc-contract/agent-activity/agent-activity-marks-params'
import { toHostSessionPaneKey } from '../../../../shared/workspace-layout/terminal-surface-id'
import { activityMarkSeedKey } from '../../../../shared/agent-status/activity-marks/activity-mark-seeds'
import { provideQueuedWebReadCheck } from '@/store/slices/ui/activity-mark-write-rebase'
import { requireActiveEnvironmentOrNull } from '@/web/runtime/client/web-runtime-session'
import {
  activityMarkFieldsForHost,
  activityMarkHostOfPane,
  applyExactActivityMarks,
  hostSupportsActivityMarks,
  hostSupportsActivityMarksV2,
  readStoreActivityMarks,
  type HostActivityMarkSeedKind
} from './activity-mark-host-capabilities'

export {
  activityMarkHostOfPane,
  hostSupportsActivityMarks,
  hostSupportsActivityMarksV2,
  readStoreActivityMarks
}

// Auto-acks land in bursts as focus moves; one send per host covers the burst.
const SEND_DEBOUNCE_MS = 100

/** What this window last sent or received for each mark, so a received change is never sent back. */
let synced: ActivityMarks | null = null
const pendingByHost = new Map<string, ActivityMarkPatch>()
const inFlightByHost = new Map<string, ActivityMarkPatch>()
// Per host, so one unreachable host's backoff never delays another's changes.
const sendTimers = new Map<string, ReturnType<typeof setTimeout>>()
const retries = createHostRetryBackoff()
/** Bumped on stop: a send answered after it must not requeue or reschedule anything. */
let generation = 0
let onMarksSent: ((environmentId: string) => void) | null = null
/** Hosts whose seed (`seedHostActivityMarks`) is queued or on its way, by seed kind. */
const seedingHosts = new Map<string, Set<HostActivityMarkSeedKind>>()

function route(changes: ActivityMarkPatch, state: AppState): void {
  for (const field of ACTIVITY_MARK_FIELDS) {
    for (const [paneKey, value] of Object.entries(changes[field] ?? {})) {
      // A mark dropped with its pane (tab closed here) is this window's cleanup, never a host's unread: such
      // a pane has no status left, so it has no host either and is skipped.
      const host = activityMarkHostOfPane(state, paneKey, field)
      if (!host) {
        continue
      }
      if (field === 'sessionCompletedAtByPaneKey' && !hostSupportsActivityMarksV2(host)) {
        continue
      }
      let patch = pendingByHost.get(host)
      if (!patch) {
        patch = {}
        pendingByHost.set(host, patch)
      }
      ;(patch[field] ??= {})[toHostSessionPaneKey(paneKey)] = value
    }
  }
  for (const host of pendingByHost.keys()) {
    schedule(host, SEND_DEBOUNCE_MS)
  }
}

function schedule(environmentId: string, delayMs: number): void {
  if (sendTimers.has(environmentId)) {
    return
  }
  sendTimers.set(
    environmentId,
    setTimeout(() => {
      sendTimers.delete(environmentId)
      flushHost(environmentId)
    }, delayMs)
  )
}

/** A failed send goes back in the queue, unless a newer change of the same mark is already there. */
function requeue(environmentId: string, part: ActivityMarkPatch): void {
  let patch = pendingByHost.get(environmentId)
  if (!patch) {
    patch = {}
    pendingByHost.set(environmentId, patch)
  }
  for (const field of ACTIVITY_MARK_FIELDS) {
    for (const [key, value] of Object.entries(part[field] ?? {})) {
      const queued = (patch[field] ??= {})
      if (!Object.hasOwn(queued, key)) {
        queued[key] = value
      }
    }
  }
  const delayMs = retries.fail(environmentId) - Date.now()
  // A host that is down is retried when it connects again (`flushHeldActivityMarks`), not on a timer.
  if (!isHostDown(environmentId)) {
    schedule(environmentId, delayMs)
  }
}

function isHostDown(environmentId: string): boolean {
  const snapshot = readRuntimeStatuses().get(environmentId)?.snapshot
  return snapshot !== undefined && snapshot.transport !== 'ready'
}

function commitHostSeeds(environmentId: string, kinds: Iterable<HostActivityMarkSeedKind>): void {
  const addSeed = useAppStore.getState().addActivityMarkSeed
  for (const kind of kinds) {
    addSeed(activityMarkSeedKey(kind, environmentId))
  }
}

/**
 * Sends this device's own marks for a host's panes that the host lacks (in the host's keys), once per host: marks
 * kept from before the host stored them. The host is seeded when they land.
 */
export function seedHostActivityMarks(
  environmentId: string,
  marks: ActivityMarkPatch,
  seedKinds: readonly HostActivityMarkSeedKind[] = ['host']
): void {
  const allowed = filterActivityMarkPatch(marks, activityMarkFieldsForHost(environmentId))
  if (isActivityMarkPatchEmpty(allowed)) {
    commitHostSeeds(environmentId, seedKinds)
    return
  }
  let kinds = seedingHosts.get(environmentId)
  if (!kinds) {
    kinds = new Set()
    seedingHosts.set(environmentId, kinds)
  }
  seedKinds.forEach((kind) => kinds.add(kind))
  const patch = pendingByHost.get(environmentId) ?? {}
  pendingByHost.set(environmentId, patch)
  for (const field of ACTIVITY_MARK_FIELDS) {
    for (const [key, value] of Object.entries(allowed[field] ?? {})) {
      const queued = (patch[field] ??= {})
      if (!Object.hasOwn(queued, key)) {
        queued[key] = value
      }
    }
  }
  schedule(environmentId, SEND_DEBOUNCE_MS)
}

/** The host is being read again (it connected, or announced a change): send what waited for it. */
export function flushHeldActivityMarks(environmentId: string): void {
  if (pendingByHost.has(environmentId)) {
    schedule(environmentId, SEND_DEBOUNCE_MS)
  }
}

function flushHost(environmentId: string): void {
  const patch = pendingByHost.get(environmentId)
  // One send per host at a time; the running one schedules what queued behind it.
  if (!patch || inFlightByHost.has(environmentId)) {
    return
  }
  if (isHostDown(environmentId)) {
    return
  }
  pendingByHost.delete(environmentId)
  if (
    !hostSupportsActivityMarks(environmentId) ||
    useAppStore.getState().removedRuntimeEnvironmentIds?.has(environmentId)
  ) {
    seedingHosts.delete(environmentId)
    return
  }
  // Defense in depth: strip v2 fields before hitting the wire unless this host explicitly declared v2.
  const wirePatch = filterActivityMarkPatch(patch, activityMarkFieldsForHost(environmentId))
  if (isActivityMarkPatchEmpty(wirePatch)) {
    const settledSeeds = seedingHosts.get(environmentId)
    if (settledSeeds) {
      seedingHosts.delete(environmentId)
      commitHostSeeds(environmentId, settledSeeds)
    }
    return
  }
  const sentIn = generation
  inFlightByHost.set(environmentId, wirePatch)
  let allSent = true
  void Promise.all(
    chunkActivityMarkPatch(wirePatch, AGENT_ACTIVITY_MARK_MAX_KEYS).map((part) =>
      callRuntimeRpc(
        { kind: 'environment', environmentId },
        AGENT_ACTIVITY_MARK_METHOD,
        { patch: part },
        { suppressFeatureInteraction: true, background: true }
      )
        .then(() => {
          if (sentIn === generation) {
            retries.succeed(environmentId)
            onMarksSent?.(environmentId)
          }
        })
        .catch((error: unknown) => {
          allSent = false
          // A host that answered (an older one without the method, or one refusing the patch) is not asked again;
          // only a send that never reached it is resent, with backoff.
          if (sentIn !== generation || error instanceof RuntimeRpcCallError) {
            if (
              error instanceof RuntimeRpcCallError &&
              error.code !== 'method_not_found' &&
              sentIn === generation
            ) {
              console.warn('[activity-marks] the host refused marks; dropped', error)
            }
            return
          }
          console.warn('[activity-marks] sending marks to the host failed; retrying', error)
          requeue(environmentId, part)
        })
    )
  ).finally(() => {
    const settledSeeds = seedingHosts.get(environmentId)
    if (sentIn === generation && allSent && settledSeeds) {
      seedingHosts.delete(environmentId)
      commitHostSeeds(environmentId, settledSeeds)
    }
    if (sentIn !== generation) {
      return
    }
    inFlightByHost.delete(environmentId)
    if (pendingByHost.has(environmentId)) {
      schedule(environmentId, SEND_DEBOUNCE_MS)
    }
  })
}

/** A host snapshot must not replace a local change until its send finishes. */
export function hasQueuedActivityMark(
  environmentId: string,
  field: ActivityMarkField,
  paneKey: string
): boolean {
  const hostKey = toHostSessionPaneKey(paneKey)
  return [pendingByHost, inFlightByHost].some((batches) => {
    const changes = batches.get(environmentId)?.[field]
    return changes !== undefined && Object.hasOwn(changes, hostKey)
  })
}

/**
 * Folds a host's marks, already in this client's pane keys, into the store. They are recorded as synced first,
 * so the store change they cause is not sent back; on a desktop the persisted writer keeps a local copy.
 */
export function applyReceivedActivityMarks(received: ActivityMarkPatch): void {
  const state = useAppStore.getState()
  // This window's own change comes back too; only values the store lacks may change map identities.
  const patch: ActivityMarkPatch = {}
  for (const field of ACTIVITY_MARK_FIELDS) {
    for (const [key, value] of Object.entries(received[field] ?? {})) {
      if (value === null ? Object.hasOwn(state[field], key) : state[field][key] !== value) {
        ;(patch[field] ??= {})[key] = value
      }
    }
  }
  if (isActivityMarkPatchEmpty(patch)) {
    return
  }
  const next = applyExactActivityMarks(readStoreActivityMarks(state), patch)
  synced = synced ? applyExactActivityMarks(synced, patch) : next
  useAppStore.setState(next)
}

/** Starts sending this window's mark changes for hosted panes to their hosts; returns the stop. */
export function startActivityMarkHostSync(onSent: (environmentId: string) => void): () => void {
  provideQueuedWebReadCheck((paneKey) => {
    const environmentId = requireActiveEnvironmentOrNull()?.id
    return (
      environmentId !== undefined &&
      hasQueuedActivityMark(environmentId, 'acknowledgedAgentsByPaneKey', paneKey)
    )
  })
  onMarksSent = onSent
  synced = readStoreActivityMarks(useAppStore.getState())
  let ready = useAppStore.getState().persistedUIReady
  const stop = useAppStore.subscribe((state) => {
    const current = readStoreActivityMarks(state)
    if (!ready) {
      // Marks restored at startup are not edits; they become the baseline the host's reads reconcile.
      synced = current
      ready = state.persistedUIReady
      return
    }
    if (synced && ACTIVITY_MARK_FIELDS.every((field) => current[field] === synced?.[field])) {
      return
    }
    const changes = synced ? diffActivityMarks(synced, current) : {}
    synced = current
    if (!isActivityMarkPatchEmpty(changes)) {
      route(changes, state)
    }
  })
  return () => {
    stop()
    provideQueuedWebReadCheck(null)
    synced = null
    onMarksSent = null
    generation += 1
    pendingByHost.clear()
    inFlightByHost.clear()
    seedingHosts.clear()
    retries.clear()
    sendTimers.forEach((timer) => clearTimeout(timer))
    sendTimers.clear()
  }
}
