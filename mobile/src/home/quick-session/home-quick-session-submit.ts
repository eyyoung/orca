// Worktree-free session launch (worktree.activate + agent.launchReplay with legacy agentSession.create / createTerminal fallback).
import type { TuiAgent } from '../../../../src/shared/agent-launch/catalog/tui-agent'
import type { AgentLaunchSurface } from '../../../../src/shared/agent-launch/contracts/agent-launch-surface'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import {
  isTerminalLeafId,
  makePaneKey
} from '../../../../src/shared/workspace-layout/stable-pane-id'
import { worktreeActivate } from '../../host-screen/host-screen-operations'
import { randomV4Uuid } from '../../platform/random-v4-uuid'
import { launchAgentInExistingWorkspace } from '../../session/agent-launch/mobile-existing-agent-launch'
import { createMobileStructuredAgentSession } from '../../session/native-chat/agent-session/mobile-structured-agent-session-launch'
import { sessionTabCreateTerminal } from '../../session/tabs/mobile-session-tab-write-operations'
import { requestMobileSessionTerminalCreate } from '../../terminal/session/creation/mobile-session-terminal-create-request'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { QuickSessionProjectOption } from './home-quick-session-projects'

export {
  buildQuickSessionProjects,
  readQuickSessionProjects,
  type QuickSessionFolderWire,
  type QuickSessionProjectOption,
  type QuickSessionRepoWire
} from './home-quick-session-projects'

export type QuickSessionSelection =
  | { kind: 'agent'; agent: TuiAgent; surface?: AgentLaunchSurface; nativeChatDefault?: boolean }
  | { kind: 'terminal' }

export type QuickSessionSubmitResult =
  | {
      kind: 'opened'
      hostId: string
      executionHostId: ExecutionHostId
      isRelayed: boolean
      worktreeId: string
      worktreeName: string
      paneKey?: string
    }
  | { kind: 'error'; message: string }

function paneKeyOfCreatedTerminalTab(tab: Record<string, unknown>): string | undefined {
  if (typeof tab.paneKey === 'string' && tab.paneKey.length > 0) {
    return tab.paneKey
  }
  const tabId =
    typeof tab.parentTabId === 'string' && tab.parentTabId.length > 0
      ? tab.parentTabId
      : typeof tab.id === 'string'
        ? tab.id
        : ''
  if (
    tabId &&
    !tabId.includes(':') &&
    typeof tab.leafId === 'string' &&
    isTerminalLeafId(tab.leafId)
  ) {
    return makePaneKey(tabId, tab.leafId)
  }
  return undefined
}

/** Activates the existing worktree and launches an agent or blank terminal with legacy fallbacks. */
export async function submitHomeQuickSession(args: {
  client: RpcClient
  hostId: string
  executionHostId: ExecutionHostId
  isRelayed: boolean
  hostCapabilities: readonly string[] | null | undefined
  project: QuickSessionProjectOption
  selection: QuickSessionSelection
  prompt?: string
  mintId?: () => string
}): Promise<QuickSessionSubmitResult> {
  const { client, hostId, executionHostId, isRelayed, project, selection } = args
  const mintId = args.mintId ?? randomV4Uuid
  const trimmedPrompt = args.prompt?.trim() ?? ''

  await worktreeActivate
    .request(client, { worktree: `id:${project.worktreeId}` })
    .catch(() => undefined)

  const baseOpened = {
    kind: 'opened' as const,
    hostId,
    executionHostId,
    isRelayed: isRelayed && executionHostId !== LOCAL_EXECUTION_HOST_ID,
    worktreeId: project.worktreeId,
    worktreeName: project.name
  }

  if (selection.kind === 'terminal') {
    try {
      const reply = await requestMobileSessionTerminalCreate({
        client,
        worktreeId: project.worktreeId,
        clientMutationId: mintId()
      })
      const tab = sessionTabCreateTerminal.interpret(reply)
      const paneKey = paneKeyOfCreatedTerminalTab(tab)
      return { ...baseOpened, ...(paneKey ? { paneKey } : {}) }
    } catch (error) {
      return {
        kind: 'error',
        message:
          error instanceof Error && error.message ? error.message : 'Could not open terminal.'
      }
    }
  }

  const launched = await launchAgentInExistingWorkspace({
    client,
    hostCapabilities: args.hostCapabilities,
    worktreeId: project.worktreeId,
    agent: selection.agent,
    ...(selection.surface ? { surface: selection.surface } : {}),
    ...(selection.nativeChatDefault !== undefined
      ? { nativeChatDefault: selection.nativeChatDefault }
      : {}),
    ...(trimmedPrompt ? { prompt: { text: trimmedPrompt, delivery: 'submit' as const } } : {}),
    launchSource: 'home_quick_session',
    mintOperationId: mintId
  })

  if (launched.kind === 'launched') {
    const outcome = launched.result.outcome
    const paneKey =
      outcome.kind === 'structured'
        ? chatPaneKey(outcome.sessionId)
        : (outcome.paneKey ?? undefined)
    return { ...baseOpened, ...(paneKey ? { paneKey } : {}) }
  }
  if (launched.kind === 'failed' || launched.kind === 'unknown' || launched.kind === 'tab-closed') {
    return { kind: 'error', message: launched.message }
  }

  // Legacy host fallback when agent.launchReplay is unsupported: try agentSession.create, then createTerminal.
  if (selection.surface !== 'terminal') {
    const structured = await createMobileStructuredAgentSession(
      client,
      project.worktreeId,
      selection.agent
    )
    if (structured.kind === 'created') {
      return { ...baseOpened, paneKey: chatPaneKey(structured.sessionId) }
    }
    if (structured.kind === 'failed' || structured.kind === 'unknown') {
      return { kind: 'error', message: structured.message }
    }
  }

  try {
    const reply = await requestMobileSessionTerminalCreate({
      client,
      worktreeId: project.worktreeId,
      clientMutationId: mintId(),
      agent: selection.agent,
      ...(trimmedPrompt ? { options: { agentPrompt: trimmedPrompt } } : {})
    })
    const tab = sessionTabCreateTerminal.interpret(reply)
    const paneKey = paneKeyOfCreatedTerminalTab(tab)
    return { ...baseOpened, ...(paneKey ? { paneKey } : {}) }
  } catch (error) {
    return {
      kind: 'error',
      message: error instanceof Error && error.message ? error.message : 'Could not start session.'
    }
  }
}
