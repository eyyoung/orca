// RPC schemas, pane-key translation, persisted-file codec, and three-tier capability routing for activity marks.
import * as z from 'zod'
import { chatPaneKeySessionId } from '../../../../src/shared/agent-session/view/chat-pane-address'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import { AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY } from '../../../../src/shared/remote-runtime/protocol/activity-marks-runtime-capabilities'
import {
  AGENT_ACTIVITY_MARK_METHOD,
  AGENT_ACTIVITY_MARKS_METHOD
} from '../../../../src/shared/rpc-contract/agent-activity/agent-activity-marks-params'
import { makePaneKey, parsePaneKey } from '../../../../src/shared/workspace-layout/stable-pane-id'
import {
  isWebTerminalSurfaceTabId,
  toWebTerminalSurfaceTabId
} from '../../../../src/shared/workspace-layout/terminal-surface-id'
import { isMobileMethodUnavailableError } from '../../transport/rpc/mobile-method-unavailable'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import { homeSessionTargetKey } from './home-global-session-types'

export const HOME_ACTIVITY_MARKS_STORE_KEY = 'home.globalSessions.completedMarks.v1'
export const MAX_STORED_MARKS_PER_MAP = 500
export const MAX_PANE_KEY_LENGTH = 512

const markValueSchema = z.number().finite().positive().nullable()
const markRecordSchema = z.record(z.string(), markValueSchema)

export const activityMarkPatchWireSchema = z.looseObject({
  acknowledgedAgentsByPaneKey: markRecordSchema.optional().catch(undefined),
  activityClearedAtByPaneKey: markRecordSchema.optional().catch(undefined),
  manuallyUnreadTurnsByPaneKey: markRecordSchema.optional().catch(undefined),
  sessionCompletedAtByPaneKey: markRecordSchema.optional().catch(undefined)
})

export type ActivityMarkPatchWire = z.output<typeof activityMarkPatchWireSchema>

const agentActivityMarksResultSchema = z.union([
  z.object({
    epoch: z.string(),
    revision: z.number().int().nonnegative(),
    unchanged: z.literal(true)
  }),
  z.object({
    epoch: z.string(),
    revision: z.number().int().nonnegative(),
    reset: z.boolean(),
    marks: activityMarkPatchWireSchema
  })
])

export const agentActivityMarksRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'agentActivity.mobile-marks-read',
    method: AGENT_ACTIVITY_MARKS_METHOD,
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('activity-marks', agentActivityMarksResultSchema)
  })
)

export const agentActivityMarkWrite = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'agentActivity.mobile-mark-write',
    method: AGENT_ACTIVITY_MARK_METHOD,
    acceptance: 'require-result-or-throw',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'activity-mark-ack',
      z.object({
        epoch: z.string(),
        revision: z.number().int().nonnegative()
      })
    )
  })
)

const persistedMarksFileSchema = z.object({
  version: z.literal(1),
  byTarget: z.record(z.string(), z.record(z.string(), z.number().finite().positive())).catch({}),
  byEndpoint: z.record(z.string(), z.record(z.string(), z.number().finite().positive())).catch({}),
  dirtyByTarget: z.record(z.string(), markRecordSchema).catch({})
})

export type PersistedMarksFile = z.output<typeof persistedMarksFileSchema>

export function parsePersistedMarksFile(raw: string): PersistedMarksFile | null {
  try {
    const parsed = persistedMarksFileSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function capTimestampRecord(record: Record<string, number>): Record<string, number> {
  const entries = Object.entries(record)
  if (entries.length <= MAX_STORED_MARKS_PER_MAP) {
    return record
  }
  entries.sort((a, b) => b[1] - a[1])
  return Object.fromEntries(entries.slice(0, MAX_STORED_MARKS_PER_MAP))
}

export function isMarksUnavailableError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  const message = error.message
  return (
    isMobileMethodUnavailableError(undefined, message) ||
    message.includes('method_not_found') ||
    message.includes('forbidden')
  )
}

/**
 * Translates a relayed child host's canonical paneKey to the key stored in its parent desktop's
 * ActivityMarkRegistry: chats keep `structured-agent-session-<id>:<leaf>`, terminals use `web-terminal-<tab>:<leaf>`.
 */
export function toParentDesktopRelayedPaneKey(childHostPaneKey: string): string {
  if (chatPaneKeySessionId(childHostPaneKey) !== null) {
    return childHostPaneKey
  }
  const parsed = parsePaneKey(childHostPaneKey)
  if (!parsed || isWebTerminalSurfaceTabId(parsed.tabId)) {
    return childHostPaneKey
  }
  return makePaneKey(toWebTerminalSurfaceTabId(parsed.tabId), parsed.leafId)
}

export type HomeActivityMarkTargetDescriptor = Readonly<{
  targetKey: string
  hostId: string
  executionHostId: ExecutionHostId
  isRelayed: boolean
  client: RpcClient | null
  parentClient?: RpcClient | null
  targetCapabilities: readonly string[] | null
  parentCapabilities?: readonly string[] | null
}>

export type HomeActivityMarkRoute =
  | Readonly<{
      tier: 'host-v2'
      endpointKey: string
      hostId: string
      client: RpcClient
      eventClient: RpcClient
      toWirePaneKey: (paneKey: string) => string
    }>
  | Readonly<{
      tier: 'parent-desktop-proxy'
      endpointKey: string
      hostId: string
      client: RpcClient
      eventClient: RpcClient
      toWirePaneKey: (paneKey: string) => string
    }>
  | Readonly<{
      tier: 'local-only'
      endpointKey: null
      hostId: string
      client: null
      eventClient: null
      toWirePaneKey: (paneKey: string) => string
    }>

export type HomeCompletionWriteEntry = Readonly<{
  targetKey: string
  hostId: string
  executionHostId: ExecutionHostId
  paneKey: string
  completedAt: number | null
  acknowledgeRead?: boolean
}>

const identityPaneKey = (paneKey: string): string => paneKey

/** Strictly negotiates agent-activity.marks.v2 to pick Tier 1, Tier 2, or Tier 3 for a target host. */
export function resolveHomeActivityMarkRoute(
  descriptor: HomeActivityMarkTargetDescriptor
): HomeActivityMarkRoute {
  const targetSupportsV2 =
    descriptor.targetCapabilities?.includes(AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY) === true
  const parentSupportsV2 =
    descriptor.parentCapabilities?.includes(AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY) === true

  if (!descriptor.isRelayed) {
    if (targetSupportsV2 && descriptor.client) {
      return {
        tier: 'host-v2',
        endpointKey: descriptor.targetKey,
        hostId: descriptor.hostId,
        client: descriptor.client,
        eventClient: descriptor.client,
        toWirePaneKey: identityPaneKey
      }
    }
    return {
      tier: 'local-only',
      endpointKey: null,
      hostId: descriptor.hostId,
      client: null,
      eventClient: null,
      toWirePaneKey: identityPaneKey
    }
  }

  if (targetSupportsV2 && parentSupportsV2 && descriptor.client && descriptor.parentClient) {
    return {
      tier: 'host-v2',
      endpointKey: descriptor.targetKey,
      hostId: descriptor.hostId,
      client: descriptor.client,
      eventClient: descriptor.parentClient,
      toWirePaneKey: identityPaneKey
    }
  }

  if (!targetSupportsV2 && parentSupportsV2 && descriptor.parentClient) {
    return {
      tier: 'parent-desktop-proxy',
      endpointKey: homeSessionTargetKey(descriptor.hostId, LOCAL_EXECUTION_HOST_ID),
      hostId: descriptor.hostId,
      client: descriptor.parentClient,
      eventClient: descriptor.parentClient,
      toWirePaneKey: toParentDesktopRelayedPaneKey
    }
  }

  return {
    tier: 'local-only',
    endpointKey: null,
    hostId: descriptor.hostId,
    client: null,
    eventClient: null,
    toWirePaneKey: identityPaneKey
  }
}
