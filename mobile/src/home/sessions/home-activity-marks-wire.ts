// Wire read/write operations and remote snapshot merging for one v2 ActivityMarkRegistry endpoint.
import {
  chunkActivityMarkPatch,
  isActivityMarkPatchEmpty,
  type ActivityMarkPatch
} from '../../../../src/shared/agent-status/activity-marks/activity-mark-patch'
import { AGENT_ACTIVITY_MARK_MAX_KEYS } from '../../../../src/shared/rpc-contract/agent-activity/agent-activity-marks-params'
import { isMobileMethodUnavailableError } from '../../transport/rpc/mobile-method-unavailable'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import {
  agentActivityMarksRead,
  agentActivityMarkWrite,
  capTimestampRecord,
  isMarksUnavailableError,
  MAX_PANE_KEY_LENGTH,
  type ActivityMarkPatchWire
} from './home-activity-marks-routing'

export type ReadEndpointMarksOutcome =
  | {
      kind: 'ok'
      epoch: string
      revision: number
      patch: { reset: boolean; marks: ActivityMarkPatchWire } | null
    }
  | { kind: 'unsupported' }
  | { kind: 'failed' }
  | { kind: 'ignored' }

export async function readEndpointActivityMarks(
  client: RpcClient,
  params: { epoch?: string; sinceRevision?: number }
): Promise<ReadEndpointMarksOutcome> {
  try {
    const reply = await agentActivityMarksRead.request(client, params, {
      failWhenDisconnected: true
    })
    if (!reply.ok) {
      return isMobileMethodUnavailableError(reply.error?.code, reply.error?.message)
        ? { kind: 'unsupported' }
        : { kind: 'failed' }
    }
    const interpreted = agentActivityMarksRead.interpret(reply)
    if (!interpreted.accepted) {
      return { kind: 'ignored' }
    }
    const result = interpreted.value
    return {
      kind: 'ok',
      epoch: result.epoch,
      revision: result.revision,
      patch: 'unchanged' in result ? null : { reset: result.reset, marks: result.marks }
    }
  } catch (error) {
    return isMarksUnavailableError(error) ? { kind: 'unsupported' } : { kind: 'failed' }
  }
}

export type WriteEndpointMarksOutcome = Readonly<{
  empty: boolean
  hadTransportFailure: boolean
  hitUnsupported: boolean
  failedKeys: Record<string, number | null>
}>

export async function writeEndpointActivityMarks(
  client: RpcClient,
  completionChanges: Record<string, number | null>,
  ackChanges: Record<string, number>
): Promise<WriteEndpointMarksOutcome> {
  const patch: ActivityMarkPatch = {
    sessionCompletedAtByPaneKey: completionChanges,
    ...(Object.keys(ackChanges).length > 0 ? { acknowledgedAgentsByPaneKey: ackChanges } : {})
  }
  if (isActivityMarkPatchEmpty(patch)) {
    return { empty: true, hadTransportFailure: false, hitUnsupported: false, failedKeys: {} }
  }

  const parts = chunkActivityMarkPatch(patch, AGENT_ACTIVITY_MARK_MAX_KEYS)
  let hadTransportFailure = false
  let hitUnsupported = false
  const failedKeys: Record<string, number | null> = {}

  for (const part of parts) {
    try {
      const reply = await agentActivityMarkWrite.request(
        client,
        { patch: part },
        { failWhenDisconnected: true }
      )
      agentActivityMarkWrite.interpret(reply)
    } catch (error) {
      if (isMarksUnavailableError(error)) {
        hitUnsupported = true
        break
      }
      hadTransportFailure = true
      for (const [key, value] of Object.entries(part.sessionCompletedAtByPaneKey ?? {})) {
        failedKeys[key] = value
      }
    }
  }
  return { empty: false, hadTransportFailure, hitUnsupported, failedKeys }
}

export function mergeRemoteActivityMarksPatch(args: {
  currentMarks: Readonly<Record<string, number>>
  reset: boolean
  rawPatch: ActivityMarkPatchWire
  isWireKeyQueued: (wireKey: string) => boolean
}): { marksByWireKey: Record<string, number>; deferredReRead: boolean } {
  const incoming = args.rawPatch.sessionCompletedAtByPaneKey ?? {}
  const nextMarks: Record<string, number> = args.reset ? {} : { ...args.currentMarks }
  let deferredReRead = false

  if (args.reset) {
    for (const [wireKey, value] of Object.entries(args.currentMarks)) {
      if (args.isWireKeyQueued(wireKey)) {
        nextMarks[wireKey] = value
        deferredReRead = true
      }
    }
  }
  for (const [wireKey, value] of Object.entries(incoming)) {
    if (wireKey.length > MAX_PANE_KEY_LENGTH) {
      continue
    }
    if (args.isWireKeyQueued(wireKey)) {
      deferredReRead = true
      continue
    }
    if (value === null) {
      delete nextMarks[wireKey]
    } else if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      nextMarks[wireKey] = value
    }
  }
  return { marksByWireKey: capTimestampRecord(nextMarks), deferredReRead }
}
