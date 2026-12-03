import { resolveActivityThreadStatusPreview } from '@/lib/workspace/activity/activity-thread-display'
import { readWebChatMark } from '@/store/slices/agent-status/structured-sessions/chat-read-mark-aliases'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { agentListStatusNeedsYou } from '../../../../../shared/agent-status/presentation/agent-list-status'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { tabHasLivePty } from '../../../../../shared/workspace-layout/terminal-surfaces/tab-has-live-pty'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { ActivityTabHostIndex } from '../../activity/events/activity-event-builder-context'
import { isChildWorkerEntry } from '../../activity/inbox/activity-inbox'
import {
  computeReopenActivityAt,
  computeSessionSortAt,
  isSessionCompleted,
  resolveSessionExecutionHostId,
  resolveSessionOwner,
  resolveSessionStatus,
  resolveSessionTitle,
  resolveSessionUnread
} from './global-session-scoring'
import type {
  BuildGlobalSessionsArgs,
  GlobalSessionItem,
  GlobalSessionKind,
  GlobalSessionTimestampInputs
} from './global-session-types'

export type GlobalSessionBuildContext = {
  buildArgs: BuildGlobalSessionsArgs
  now: number
  generatedTitlesEnabled: boolean
  repoMap: ReadonlyMap<string, Repo>
  worktreeMap: ReadonlyMap<string, Worktree>
  tabHostIndex: ActivityTabHostIndex
}

export type GlobalSessionCandidate = {
  paneKey: string
  kind: GlobalSessionKind
  sessionId: string | null
  tabId: string
  leafId: string | null
  worktreeId: string
  tab: TerminalTab
  explicitHostId?: ExecutionHostId
  rawEntry: AgentStatusEntry | null
  fallbackAgentType?: AgentStatusEntry['agentType']
  migrationUnsupportedPtyId?: string
  sleeping: boolean
}

export function buildGlobalSessionItem(
  ctx: GlobalSessionBuildContext,
  input: GlobalSessionCandidate
): GlobalSessionItem {
  const { buildArgs } = ctx
  const runtimeOrchestration = buildArgs.runtimeAgentOrchestrationByPaneKey?.[input.paneKey]
  const entry =
    input.rawEntry && runtimeOrchestration && input.rawEntry.orchestration !== runtimeOrchestration
      ? { ...input.rawEntry, orchestration: runtimeOrchestration }
      : input.rawEntry
  const executionHostId = resolveSessionExecutionHostId({
    worktreeId: input.worktreeId,
    tabId: input.tabId,
    entry,
    terminalPtyId: input.tab.ptyId,
    explicitHostId: input.explicitHostId,
    tabHostIndex: ctx.tabHostIndex
  })
  const owner = resolveSessionOwner({
    buildArgs,
    worktreeId: input.worktreeId,
    executionHostId,
    repoMap: ctx.repoMap,
    worktreeMap: ctx.worktreeMap
  })
  const hasLivePty =
    input.kind === 'terminal' &&
    buildArgs.ptyIdsByTabId !== undefined &&
    tabHasLivePty(buildArgs.ptyIdsByTabId, input.tab.id)
  const { status, liveState } = resolveSessionStatus({
    entry,
    migrationUnsupportedPtyId: input.migrationUnsupportedPtyId,
    hasLivePty,
    now: ctx.now
  })
  const tsInputs: GlobalSessionTimestampInputs = {
    entry,
    tab: input.tab,
    localLastSentAt: buildArgs.lastSessionUserActivityAtByPaneKey?.[input.paneKey],
    hostLastMessageAt: buildArgs.hostLastMessageAtByPaneKey?.[input.paneKey]
  }
  const rawCompletedAt = readWebChatMark(buildArgs, 'sessionCompletedAtByPaneKey', input.paneKey)
  const isCompleted = isSessionCompleted(tsInputs, rawCompletedAt)
  const bot = buildArgs.resolveBotForWorkspace?.(owner.worktree) ?? null

  return {
    paneKey: input.paneKey,
    kind: input.kind,
    sessionId: input.sessionId,
    tabId: input.tabId,
    leafId: input.leafId,
    worktreeId: input.worktreeId,
    worktree: owner.worktree,
    repo: owner.repo,
    executionHostId,
    tab: input.tab,
    agentType: entry?.agentType ?? input.fallbackAgentType ?? 'unknown',
    title: resolveSessionTitle({
      entry,
      tab: input.tab,
      worktree: owner.worktree,
      generatedTitlesEnabled: ctx.generatedTitlesEnabled
    }),
    preview:
      entry && entry.sessionBoundary !== true
        ? resolveActivityThreadStatusPreview(entry, entry.state)
        : '',
    status,
    liveState,
    needsAttention: agentListStatusNeedsYou(status),
    unread: resolveSessionUnread(buildArgs, input.paneKey, entry, input.migrationUnsupportedPtyId),
    sleeping: input.sleeping,
    entry,
    migrationUnsupportedPtyId: input.migrationUnsupportedPtyId,
    isChildAgent: isChildWorkerEntry(entry) || runtimeOrchestration !== undefined,
    isBotSession: bot !== null,
    bot,
    createdAt: input.tab.createdAt ?? 0,
    sortAt: computeSessionSortAt(tsInputs),
    reopenActivityAt: computeReopenActivityAt(tsInputs),
    completedAt: isCompleted ? (rawCompletedAt ?? null) : null,
    isCompleted
  }
}
