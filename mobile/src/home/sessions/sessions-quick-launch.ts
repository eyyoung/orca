import { isAgentSessionHandleProvider } from '../../../../src/shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import type { TuiAgent } from '../../../../src/shared/agent-launch/catalog/tui-agent'
import { AGENT_LAUNCH_CHAT_OPTIONS_RUNTIME_CAPABILITY } from '../../../../src/shared/agent-launch/contracts/agent-launch-runtime-capability'
import type { NativeChatDefaultSettings } from '../../../../src/shared/agent-launch/choices/structured-native-chat-launch-route'
import type { AgentLaunchSurface } from '../../../../src/shared/agent-launch/contracts/agent-launch-surface'
import { STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY } from '../../../../src/shared/agent-session/capabilities/agent-session-runtime-capabilities'
import {
  normalizeAgentDefaultSurface,
  normalizeNativeChatProviderChoices
} from '../../../../src/shared/native-chat/settings/native-chat-providers'
import {
  isTerminalLeafId,
  makePaneKey
} from '../../../../src/shared/workspace-layout/stable-pane-id'
import { randomV4Uuid } from '../../platform/random-v4-uuid'
import {
  launchAgentInExistingWorkspace,
  supportsMobileExistingAgentLaunch
} from '../../session/agent-launch/mobile-existing-agent-launch'
import {
  reservedAgentLaunchFields,
  reserveMobileAgentLaunch
} from '../../session/agent-launch/mobile-agent-launch-reservation'
import { newTabAgentOptionsFrom } from '../../session/agent-launch/mobile-new-tab-agent-loader'
import type { MobileNewTabAgentOption } from '../../session/agent-launch/mobile-new-tab-agent-options'
import { resolveNewTabAgentSurfaces } from '../../session/agent-launch/new-tab-agent-surface'
import { createMobileStructuredAgentSession } from '../../session/native-chat/agent-session/mobile-structured-agent-session-launch'
import { sessionTabCreateTerminal } from '../../session/tabs/mobile-session-tab-write-operations'
import { hostViewModeForNewAgentTab } from '../../storage/session-view-preferences'
import { requestMobileSessionTerminalCreate } from '../../terminal/session/creation/mobile-session-terminal-create-request'
import { isMobileMethodUnavailableError } from '../../transport/rpc/mobile-method-unavailable'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { AggregatedProjectInstance, SessionsHostFilter } from './sessions-grouping-types'

export const QUICK_LAUNCH_TERMINAL_ID = '__terminal__' as const
export type QuickLaunchChoice =
  | typeof QUICK_LAUNCH_TERMINAL_ID
  | {
      agent: TuiAgent
      nativeChatDefault?: boolean
    }

export type QuickLaunchOutcome =
  | Readonly<{ kind: 'navigate'; paneKey?: string }>
  | Readonly<{ kind: 'fallback-open' }>
  | Readonly<{ kind: 'cancelled' }>
  | Readonly<{ kind: 'error'; message: string }>

/**
 * Picks the default target instance for `+`:
 * 1) Active top-bar host filter (if present and online)
 * 2) Online instance with latest agent/workspace activity
 * 3) Last remembered target for this project (if online)
 * 4) First online instance
 * 5) Remembered or first instance when all are offline
 */
export function pickDefaultProjectInstance(
  instances: readonly AggregatedProjectInstance[],
  options: Readonly<{
    hostFilter: SessionsHostFilter
    lastTargetKey?: string
  }>
): AggregatedProjectInstance | null {
  if (instances.length === 0) {
    return null
  }
  const online = instances.filter((inst) => inst.hostConnected)
  if (options.hostFilter) {
    const filteredMatch = online.find(
      (inst) =>
        inst.pairedHostId === options.hostFilter?.pairedHostId &&
        inst.executionHostId === options.hostFilter?.executionHostId
    )
    if (filteredMatch) {
      return filteredMatch
    }
  }
  const mostActiveOnline = [...online]
    .filter((inst) => inst.lastActivityAt > 0)
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]
  if (mostActiveOnline) {
    return mostActiveOnline
  }
  if (options.lastTargetKey) {
    const rememberedOnline = online.find((inst) => inst.targetKey === options.lastTargetKey)
    if (rememberedOnline) {
      return rememberedOnline
    }
  }
  if (online[0]) {
    return online[0]
  }
  if (options.lastTargetKey) {
    const remembered = instances.find((inst) => inst.targetKey === options.lastTargetKey)
    if (remembered) {
      return remembered
    }
  }
  return instances[0] ?? null
}

function nativeChatDefaultsOf(settings: unknown): NativeChatDefaultSettings | null | undefined {
  if (!settings || typeof settings !== 'object' || !('nativeChatDefaults' in settings)) {
    return undefined
  }
  const defaults = settings.nativeChatDefaults
  if (defaults === null) {
    return null
  }
  if (!defaults || typeof defaults !== 'object') {
    return undefined
  }
  return {
    agentDefaultSurface: normalizeAgentDefaultSurface(
      'agentDefaultSurface' in defaults ? defaults.agentDefaultSurface : undefined
    ),
    nativeChatProviders: normalizeNativeChatProviderChoices(
      'nativeChatProviders' in defaults ? defaults.nativeChatProviders : undefined
    )
  }
}

export function buildQuickLaunchAgentOptions(
  args: Readonly<{
    settings: unknown
    detectedAgents: readonly unknown[]
    hostCapabilities: readonly string[]
    registeredChatAgents?: ReadonlySet<string>
    pickedSurface: AgentLaunchSurface | null
  }>
): MobileNewTabAgentOption[] {
  const listed = newTabAgentOptionsFrom(args.settings, [...args.detectedAgents])
  const structuredHost = args.hostCapabilities.includes(STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY)
  if (!structuredHost) {
    return listed
  }
  const surfaces = resolveNewTabAgentSurfaces({
    agents: listed.map((option) => option.agent),
    chatAgents: args.registeredChatAgents,
    picked: args.pickedSurface,
    hostDefaults: nativeChatDefaultsOf(args.settings)
  })
  if (!surfaces) {
    return listed
  }
  return listed.map((option) => ({
    ...option,
    cliOnly: !surfaces.canChat(option.agent),
    nativeChatDefault: surfaces.nativeChatDefaultFor(option.agent)
  }))
}

export function parseCreatedTerminalPaneKey(created: {
  id: string
  parentTabId?: unknown
  leafId?: unknown
}): string | undefined {
  const parentTabId =
    typeof created.parentTabId === 'string' && created.parentTabId.length > 0
      ? created.parentTabId
      : created.id
  const leafId = typeof created.leafId === 'string' ? created.leafId : ''
  if (!parentTabId || !isTerminalLeafId(leafId)) {
    return undefined
  }
  return makePaneKey(parentTabId, leafId)
}

export async function launchDirectMainWorktreeSession(
  args: Readonly<{
    client: RpcClient
    hostCapabilities: readonly string[]
    worktreeId: string
    choice: QuickLaunchChoice
    uuid?: () => string
  }>
): Promise<QuickLaunchOutcome> {
  const { client, hostCapabilities, worktreeId, choice } = args
  const uuid = args.uuid ?? randomV4Uuid

  if (choice !== QUICK_LAUNCH_TERMINAL_ID && supportsMobileExistingAgentLaunch(hostCapabilities)) {
    const reservation = reserveMobileAgentLaunch(choice.agent, hostCapabilities, uuid)
    const launched = await launchAgentInExistingWorkspace({
      client,
      hostCapabilities,
      worktreeId,
      agent: choice.agent,
      nativeChatDefault: choice.nativeChatDefault,
      reservation,
      launchSource: hostCapabilities.includes(AGENT_LAUNCH_CHAT_OPTIONS_RUNTIME_CAPABILITY)
        ? 'mobile_sessions_quick_launch'
        : undefined
    })
    if (launched.kind === 'launched') {
      const paneKey =
        launched.result.outcome.kind === 'structured'
          ? chatPaneKey(launched.result.outcome.sessionId)
          : (launched.result.outcome.paneKey ?? reservedAgentLaunchFields(reservation).paneKey)
      return { kind: 'navigate', paneKey }
    }
    if (launched.kind === 'tab-closed') {
      return { kind: 'cancelled' }
    }
    if (launched.kind === 'failed' || launched.kind === 'unknown') {
      return { kind: 'error', message: launched.message }
    }
    // 'unsupported' falls through cleanly to Branch 2.
  }

  const agent = choice === QUICK_LAUNCH_TERMINAL_ID ? undefined : choice.agent
  if (agent && isAgentSessionHandleProvider(agent)) {
    const structured = await createMobileStructuredAgentSession(client, worktreeId, agent)
    if (structured.kind === 'created') {
      return { kind: 'navigate', paneKey: chatPaneKey(structured.sessionId) }
    }
    if (structured.kind === 'failed' || structured.kind === 'unknown') {
      return { kind: 'error', message: structured.message }
    }
  }

  const clientMutationId = `mobile-sessions:${Date.now().toString(36)}-${uuid().slice(0, 8)}`
  try {
    const response = await requestMobileSessionTerminalCreate({
      client,
      worktreeId,
      clientMutationId,
      agent,
      viewMode: agent ? await hostViewModeForNewAgentTab(agent) : undefined
    })
    if (!response.ok) {
      if (isMobileMethodUnavailableError(response.error.code, response.error.message)) {
        return { kind: 'fallback-open' }
      }
      return {
        kind: 'error',
        message: response.error.message?.trim() || "Couldn't open a new session."
      }
    }
    const created = sessionTabCreateTerminal.interpret(response)
    return {
      kind: 'navigate',
      paneKey: parseCreatedTerminalPaneKey(created)
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message.trim() : ''
    return { kind: 'error', message: message || "Couldn't open a new session." }
  }
}
