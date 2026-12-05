// Builds unified HomeGlobalSessionItem rows from agent-session tabs, terminal tabs, and worktree.ps fallbacks.
import type { AgentSessionConversationNames } from '../../../../src/shared/agent-session/conversation-naming/agent-session-conversation-names'
import type { AgentSessionStatusSnapshot } from '../../../../src/shared/agent-session/view/agent-session-status-snapshot-fold'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import {
  agentListStatusNeedsYou,
  type AgentListStatus
} from '../../../../src/shared/agent-status/presentation/agent-list-status'
import { getAgentRowPrimaryText } from '../../../../src/shared/agent-status/presentation/agent-row-primary-text'
import { formatAgentTypeLabel } from '../../../../src/shared/agent-status/presentation/agent-type-label'
import {
  dedupeGlobalSessionPreview,
  formatGlobalSessionWorktreeSubLabel,
  getGlobalSessionWorkspaceTitle
} from '../../../../src/shared/sessions/global-session-display'
import {
  computeReopenActivityAt,
  computeSessionSortAt,
  isSessionCompleted,
  type GlobalSessionTimestampInputs
} from '../../../../src/shared/sessions/global-session-scoring'
import { parsePaneKey } from '../../../../src/shared/workspace-layout/stable-pane-id'
import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { agentListPreview, agentListTitle } from '../../agents/agent-list-row-text'
import { agentStatusGroup, listedAgentVerdict } from '../../agents/agent-list-rows'
import type { MobileSessionTab } from '../../session/tabs/mobile-session-tabs'
import { agentDotState } from '../../worktree/agent-lineage/agent-row-display'
import type { HomeAgentBot } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import {
  homeGlobalSessionKey,
  type HomeGlobalSessionItem,
  type HomeSessionTarget
} from './home-global-session-types'
import type { HomeTargetLineageSnapshot } from './home-session-targets'
import {
  agentEntryToTimestamps,
  resolveAgentType,
  resolveBotForWorktree,
  resolveStructuredPreview,
  resolveTerminalStatus,
  resolveTerminalTitle,
  structuredSummaryToStatus,
  structuredSummaryToTimestamps
} from './home-target-session-fields'

export type TargetSessionBase = Readonly<{
  targetKey: string
  hostId: string
  executionHostId: HomeSessionTarget['executionHostId']
  hostLabel: string
  parentHostLabel?: string
  isRelayed: boolean
  stale: false
  offline: boolean
}>

export type SessionBuildContext = Readonly<{
  targetBase: TargetSessionBase
  structuredStatusBySessionId: AgentSessionStatusSnapshot
  structuredNamesBySessionId?: AgentSessionConversationNames
  worktreesById: ReadonlyMap<string, Worktree>
  worktreeAgentsByPaneKey: ReadonlyMap<
    string,
    { worktree: Worktree; agent: RuntimeWorktreeAgentRow }
  >
  lineage?: HomeTargetLineageSnapshot | null
  botByHomeWorktreeId: ReadonlyMap<string, HomeAgentBot>
  getCompletedAt: (targetKey: string, paneKey: string) => number | undefined
  localLastSentAtByKey?: ReadonlyMap<string, number>
  now: number
}>

export function buildWorktreeMeta(
  ctx: SessionBuildContext,
  worktreeId: string,
  fallbackWorktree?: Worktree
) {
  const wt = ctx.worktreesById.get(worktreeId) ?? fallbackWorktree
  const worktreeDisplayName = wt?.displayName ?? ''
  const repo = wt?.repo ?? ''
  const branch = wt?.branch ?? ''
  const isMainWorktree = wt?.isMainWorktree === true
  const isFolderWorkspace = wt?.workspaceKind === 'folder-workspace'
  const workspaceTitle = getGlobalSessionWorkspaceTitle({
    displayName: worktreeDisplayName,
    branch
  })
  const { isBotSession, bot } = resolveBotForWorktree(
    worktreeId,
    ctx.worktreesById,
    ctx.botByHomeWorktreeId,
    ctx.lineage
  )
  return {
    worktreeDisplayName,
    repo,
    branch,
    isMainWorktree,
    isFolderWorkspace,
    workspaceTitle,
    isBotSession,
    bot,
    worktreeSubLabel: formatGlobalSessionWorktreeSubLabel({
      workspaceTitle,
      branch,
      isMainWorktree,
      repo: repo ? { displayName: repo, isFolder: isFolderWorkspace } : null,
      isBotSession,
      botName: bot?.name ?? null
    }),
    worktreeCreatedAt: wt?.createdAt ?? 0
  }
}

export function finalizeTargetSessionItem(
  ctx: SessionBuildContext,
  args: {
    paneKey: string
    kind: HomeGlobalSessionItem['kind']
    sessionId: string | null
    tabId: string
    leafId: string | null
    worktreeId: string
    meta: ReturnType<typeof buildWorktreeMeta>
    agentType: HomeGlobalSessionItem['agentType']
    title: string
    rawPreview: string
    forked: boolean
    status: AgentListStatus
    unread: boolean
    sleeping: boolean
    isChildAgent: boolean
    parentPaneKey: string | null
    createdAt: number
    entry: GlobalSessionTimestampInputs['entry']
    hostLastMessageAt?: number
  }
): HomeGlobalSessionItem {
  const sessionKey = homeGlobalSessionKey(ctx.targetBase.targetKey, args.paneKey)
  const needsAttention = agentListStatusNeedsYou(args.status)
  const tsInputs: GlobalSessionTimestampInputs = {
    entry: args.entry,
    tab: { createdAt: args.createdAt },
    localLastSentAt: ctx.localLastSentAtByKey?.get(sessionKey),
    hostLastMessageAt: args.hostLastMessageAt
  }
  const rawCompletedAt = ctx.getCompletedAt(ctx.targetBase.targetKey, args.paneKey)
  const isCompleted = isSessionCompleted(tsInputs, rawCompletedAt)

  return {
    ...ctx.targetBase,
    key: sessionKey,
    paneKey: args.paneKey,
    kind: args.kind,
    sessionId: args.sessionId,
    tabId: args.tabId,
    leafId: args.leafId,
    worktreeId: args.worktreeId,
    worktreeDisplayName: args.meta.worktreeDisplayName,
    repo: args.meta.repo,
    branch: args.meta.branch,
    isMainWorktree: args.meta.isMainWorktree,
    isFolderWorkspace: args.meta.isFolderWorkspace,
    worktreeSubLabel: args.meta.worktreeSubLabel,
    agentType: args.agentType,
    title: args.title,
    preview: dedupeGlobalSessionPreview({
      title: args.title,
      preview: args.rawPreview,
      status: args.status,
      needsAttention,
      workspaceTitle: args.meta.workspaceTitle,
      repoDisplayName: args.meta.repo || null
    }),
    forked: args.forked,
    status: args.status,
    needsAttention,
    unread: args.unread,
    sleeping: args.sleeping,
    isChildAgent: args.isChildAgent,
    isBotSession: args.meta.isBotSession,
    bot: args.meta.bot,
    parentPaneKey: args.parentPaneKey,
    createdAt: args.createdAt,
    sortAt: computeSessionSortAt(tsInputs),
    reopenActivityAt: computeReopenActivityAt(tsInputs),
    completedAt: isCompleted ? (rawCompletedAt ?? null) : null,
    isCompleted
  }
}

export function buildAgentSessionTabItem(
  ctx: SessionBuildContext,
  worktreeId: string,
  tab: Extract<MobileSessionTab, { type: 'agent-session' }>
): HomeGlobalSessionItem {
  const paneKey = chatPaneKey(tab.sessionId)
  const summary = ctx.structuredStatusBySessionId.get(tab.sessionId)
  const naming = ctx.structuredNamesBySessionId?.get(tab.sessionId)
  const rowEntry = ctx.worktreeAgentsByPaneKey.get(paneKey)
  const row = rowEntry?.agent
  const meta = buildWorktreeMeta(ctx, worktreeId, rowEntry?.worktree)
  const verdict = row ? listedAgentVerdict(row) : undefined
  const status: AgentListStatus = summary
    ? structuredSummaryToStatus(summary)
    : verdict
      ? verdict.status
      : row
        ? agentDotState(row, ctx.now)
        : tab.chatStatus
          ? agentDotState(tab.chatStatus, ctx.now)
          : 'idle'
  const savedName =
    naming?.conversationName?.trim() ||
    summary?.conversationName?.trim() ||
    row?.conversationName?.trim() ||
    ''
  const title =
    savedName ||
    tab.title.trim() ||
    (row ? agentListTitle(row) : '') ||
    getAgentRowPrimaryText({ prompt: summary?.latestPrompt ?? '' }) ||
    formatAgentTypeLabel(summary?.agent ?? tab.agent) ||
    meta.workspaceTitle
  const parentPaneKey = verdict?.childOf ?? row?.parentPaneKey ?? null

  return finalizeTargetSessionItem(ctx, {
    paneKey,
    kind: 'agent-session',
    sessionId: tab.sessionId,
    tabId: tab.id,
    leafId: null,
    worktreeId,
    meta,
    agentType: resolveAgentType(summary?.agent, row?.agentType, tab.agent),
    title,
    rawPreview: resolveStructuredPreview(summary, row, status, title),
    forked:
      tab.forked === true ||
      row?.conversationForked === true ||
      (summary?.forkedFrom != null && savedName.length > 0 && title === savedName),
    status,
    unread: tab.unread === true || verdict?.unread === true,
    sleeping: typeof summary?.sleptAt === 'number',
    isChildAgent: parentPaneKey !== null,
    parentPaneKey,
    createdAt: meta.worktreeCreatedAt,
    entry:
      (summary ? structuredSummaryToTimestamps(summary) : null) ??
      agentEntryToTimestamps(undefined, row),
    hostLastMessageAt: summary?.lastMessageAt
  })
}

export function buildTerminalTabItem(
  ctx: SessionBuildContext,
  worktreeId: string,
  tab: Extract<MobileSessionTab, { type: 'terminal' }>,
  paneKey: string
): HomeGlobalSessionItem {
  const rowEntry = ctx.worktreeAgentsByPaneKey.get(paneKey)
  const row = rowEntry?.agent
  const parsed = parsePaneKey(paneKey)
  const meta = buildWorktreeMeta(ctx, worktreeId, rowEntry?.worktree)
  const entry = tab.agentStatus ?? null
  const verdict = row ? listedAgentVerdict(row) : undefined
  const status = resolveTerminalStatus({
    entry,
    row,
    hasLivePty: tab.status === 'ready' || row?.hasLivePty === true,
    now: ctx.now
  })
  const title = resolveTerminalTitle({ tab, row, workspaceTitle: meta.workspaceTitle })
  const rawPreview =
    entry?.sessionBoundary === true
      ? ''
      : row
        ? agentListPreview(row, agentStatusGroup(status), title)
        : entry
          ? agentListPreview(entry, agentStatusGroup(status), title)
          : ''
  const parentPaneKey =
    verdict?.childOf ?? row?.parentPaneKey ?? entry?.orchestration?.parentPaneKey ?? null

  return finalizeTargetSessionItem(ctx, {
    paneKey,
    kind: 'terminal',
    sessionId: entry?.providerSession?.id ?? null,
    tabId: tab.parentTabId ?? tab.id,
    leafId: tab.leafId ?? parsed?.leafId ?? null,
    worktreeId,
    meta,
    agentType: resolveAgentType(entry?.agentType, row?.agentType, tab.launchAgent),
    title,
    rawPreview,
    forked: false,
    status,
    unread: tab.unread === true || verdict?.unread === true,
    sleeping: Boolean(entry?.paneSleep),
    isChildAgent: parentPaneKey !== null || entry?.orchestration !== undefined,
    parentPaneKey,
    createdAt: tab.launchDraftCreatedAt ?? entry?.firstStateStartedAt ?? meta.worktreeCreatedAt,
    entry: agentEntryToTimestamps(entry, row)
  })
}
