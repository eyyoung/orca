// Fuses all 5 live data sources for one host or relayed child target without activity.listed truncation.
import type { AgentSessionConversationNames } from '../../../../src/shared/agent-session/conversation-naming/agent-session-conversation-names'
import type { AgentSessionStatusSnapshot } from '../../../../src/shared/agent-session/view/agent-session-status-snapshot-fold'
import {
  chatPaneKey,
  chatPaneKeySessionId
} from '../../../../src/shared/agent-session/view/chat-pane-address'
import { terminalTabPaneKey } from '../../../../src/shared/remote-runtime/session-graph/session-tab-pane-key'
import { parsePaneKey } from '../../../../src/shared/workspace-layout/stable-pane-id'
import { worktreeIdentityKey } from '../../../../src/shared/worktree/id'
import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { agentListPreview, agentListTitle } from '../../agents/agent-list-row-text'
import { agentStatusGroup, listedAgentVerdict } from '../../agents/agent-list-rows'
import { agentDotState } from '../../worktree/agent-lineage/agent-row-display'
import type { HomeAgentBot } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeGlobalSessionItem, HomeSessionTarget } from './home-global-session-types'
import type { HomeSessionTabsFeedSnapshot } from './home-session-tabs-feed'
import type { HomeTargetLineageSnapshot } from './home-session-targets'
import {
  buildAgentSessionTabItem,
  buildTerminalTabItem,
  buildWorktreeMeta,
  finalizeTargetSessionItem,
  type SessionBuildContext
} from './home-target-session-builders'
import {
  agentEntryToTimestamps,
  resolveAgentType,
  resolveStructuredPreview,
  structuredSummaryToStatus,
  structuredSummaryToTimestamps
} from './home-target-session-fields'

export type FuseTargetGlobalSessionsInput = Readonly<{
  target: Pick<
    HomeSessionTarget,
    | 'targetKey'
    | 'hostId'
    | 'executionHostId'
    | 'hostLabel'
    | 'parentHostLabel'
    | 'isRelayed'
    | 'connected'
  >
  tabsSnapshot: HomeSessionTabsFeedSnapshot | null
  structuredStatusBySessionId: AgentSessionStatusSnapshot
  structuredNamesBySessionId?: AgentSessionConversationNames
  worktrees: readonly Worktree[]
  lineage?: HomeTargetLineageSnapshot | null
  botByHomeWorktreeId?: ReadonlyMap<string, HomeAgentBot>
  getCompletedAt: (targetKey: string, paneKey: string) => number | undefined
  localLastSentAtByKey?: ReadonlyMap<string, number>
  now: number
}>

export function fuseTargetGlobalSessions(
  input: FuseTargetGlobalSessionsInput
): HomeGlobalSessionItem[] {
  const { target, tabsSnapshot, worktrees } = input

  const worktreesById = new Map<string, Worktree>()
  const worktreesByIdentityKey = new Map<string, Worktree>()
  const worktreeAgentsByPaneKey = new Map<
    string,
    { worktree: Worktree; agent: RuntimeWorktreeAgentRow }
  >()
  const registerPriorWorktreeIds = (worktree: Worktree): void => {
    for (const priorId of worktree.priorWorktreeIds ?? []) {
      if (!worktreesById.has(priorId)) {
        worktreesById.set(priorId, worktree)
      }
      const priorKey = worktreeIdentityKey(priorId)
      if (!worktreesByIdentityKey.has(priorKey)) {
        worktreesByIdentityKey.set(priorKey, worktree)
      }
    }
  }
  const archivedWorktrees: Worktree[] = []
  for (const worktree of worktrees) {
    if (worktree.isArchived === true) {
      archivedWorktrees.push(worktree)
      continue
    }
    worktreesById.set(worktree.worktreeId, worktree)
    worktreesByIdentityKey.set(worktreeIdentityKey(worktree.worktreeId), worktree)
    for (const agent of worktree.agents ?? []) {
      worktreeAgentsByPaneKey.set(agent.paneKey, { worktree, agent })
    }
  }
  for (const worktree of worktrees) {
    if (worktree.isArchived !== true) {
      registerPriorWorktreeIds(worktree)
    }
  }
  // Keep archived rows for metadata lookup only so tabs in archived workspaces retain repo/displayName.
  for (const worktree of archivedWorktrees) {
    if (!worktreesById.has(worktree.worktreeId)) {
      worktreesById.set(worktree.worktreeId, worktree)
    }
    const identityKey = worktreeIdentityKey(worktree.worktreeId)
    if (!worktreesByIdentityKey.has(identityKey)) {
      worktreesByIdentityKey.set(identityKey, worktree)
    }
    registerPriorWorktreeIds(worktree)
  }

  const ctx: SessionBuildContext = {
    targetBase: {
      targetKey: target.targetKey,
      hostId: target.hostId,
      executionHostId: target.executionHostId,
      hostLabel: target.hostLabel,
      ...(target.parentHostLabel ? { parentHostLabel: target.parentHostLabel } : {}),
      isRelayed: target.isRelayed,
      stale: false,
      offline: !target.connected
    },
    structuredStatusBySessionId: input.structuredStatusBySessionId,
    structuredNamesBySessionId: input.structuredNamesBySessionId,
    worktreesById,
    worktreesByIdentityKey,
    worktreeAgentsByPaneKey,
    lineage: input.lineage,
    botByHomeWorktreeId: input.botByHomeWorktreeId ?? new Map<string, HomeAgentBot>(),
    getCompletedAt: input.getCompletedAt,
    localLastSentAtByKey: input.localLastSentAtByKey,
    now: input.now
  }

  const seenPaneKeys = new Set<string>()
  const items: HomeGlobalSessionItem[] = []
  const tabsReady = tabsSnapshot?.ready === true
  const tabsAuthoritative = tabsReady && tabsSnapshot?.authoritative === true
  const snapshotsByWorktree = tabsReady ? tabsSnapshot.snapshotsByWorktree : null

  if (snapshotsByWorktree) {
    for (const [worktreeId, snapshot] of snapshotsByWorktree) {
      for (const tab of snapshot.tabs) {
        if (tab.type === 'agent-session') {
          const paneKey = chatPaneKey(tab.sessionId)
          if (seenPaneKeys.has(paneKey)) {
            continue
          }
          seenPaneKeys.add(paneKey)
          items.push(buildAgentSessionTabItem(ctx, worktreeId, tab))
          continue
        }
        if (tab.type === 'terminal') {
          const paneKey = terminalTabPaneKey(tab)
          if (!paneKey || seenPaneKeys.has(paneKey)) {
            continue
          }
          const row = worktreeAgentsByPaneKey.get(paneKey)?.agent
          if (!tab.agentStatus && tab.launchAgent === undefined && !row) {
            continue
          }
          seenPaneKeys.add(paneKey)
          items.push(buildTerminalTabItem(ctx, worktreeId, tab, paneKey))
        }
      }
    }
  }

  const snapshotIdentityKeys = snapshotsByWorktree
    ? new Set([...snapshotsByWorktree.keys()].map(worktreeIdentityKey))
    : null

  for (const [paneKey, { worktree, agent }] of worktreeAgentsByPaneKey) {
    if (
      seenPaneKeys.has(paneKey) ||
      tabsAuthoritative ||
      (snapshotsByWorktree &&
        (snapshotsByWorktree.has(worktree.worktreeId) ||
          snapshotIdentityKeys?.has(worktreeIdentityKey(worktree.worktreeId))))
    ) {
      continue
    }
    seenPaneKeys.add(paneKey)
    items.push(buildWorktreeAgentFallbackItem(ctx, worktree, agent, paneKey))
  }

  return items
}

function buildWorktreeAgentFallbackItem(
  ctx: SessionBuildContext,
  worktree: Worktree,
  agent: RuntimeWorktreeAgentRow,
  paneKey: string
): HomeGlobalSessionItem {
  const chatSessionId = chatPaneKeySessionId(paneKey)
  const kind = chatSessionId !== null ? 'agent-session' : 'terminal'
  const summary =
    chatSessionId !== null ? ctx.structuredStatusBySessionId.get(chatSessionId) : undefined
  const parsed = kind === 'terminal' ? parsePaneKey(paneKey) : null
  const meta = buildWorktreeMeta(ctx, worktree.worktreeId, worktree)
  const verdict = listedAgentVerdict(agent)
  const status = summary
    ? structuredSummaryToStatus(summary)
    : verdict
      ? verdict.status
      : agentDotState(agent, ctx.now)
  const title = verdict?.title.trim() || summary?.conversationName?.trim() || agentListTitle(agent)
  const parentPaneKey = verdict?.childOf ?? agent.parentPaneKey ?? null

  return finalizeTargetSessionItem(ctx, {
    paneKey,
    kind,
    sessionId: chatSessionId,
    tabId: parsed?.tabId ?? paneKey,
    leafId: parsed?.leafId ?? null,
    worktreeId: worktree.worktreeId,
    meta,
    agentType: resolveAgentType(summary?.agent, agent.agentType),
    title,
    rawPreview:
      kind === 'agent-session'
        ? resolveStructuredPreview(summary, agent, status, title)
        : agentListPreview(agent, agentStatusGroup(status), title),
    forked: agent.conversationForked === true && title === agent.conversationName?.trim(),
    status,
    unread: verdict?.unread === true,
    sleeping: typeof summary?.sleptAt === 'number',
    isChildAgent: parentPaneKey !== null,
    parentPaneKey,
    createdAt: meta.worktreeCreatedAt,
    entry:
      (summary ? structuredSummaryToTimestamps(summary) : null) ??
      agentEntryToTimestamps(undefined, agent),
    hostLastMessageAt: summary?.lastMessageAt
  })
}
