import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { agentListTitle } from '../agents/agent-list-row-text'
import {
  agentListRowKey,
  listedAgentVerdict,
  type AgentActivityChange,
  type AgentListRow
} from '../agents/agent-list-rows'
import type { HostProfile } from '../host-catalog/host-profile'
import type { ConnectionState } from '../transport/connection/connection-state'
import { agentRowTimeAt } from '../worktree/agent-lineage/agent-row-display'
import {
  flattenAgentRowLineage,
  type AgentRowNode
} from '../worktree/agent-lineage/agent-row-lineage'
import type { HomeAgentEntry, HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import {
  createActivityBotResolutionContext,
  resolveActivityEntryBot,
  type ActivityBotIndex,
  type ActivityBotResolutionContext,
  type ActivityBotRole,
  type ActivityRowBot
} from './activity-bot-resolution'
import {
  extractAgentSessionId,
  filterVisibleActivityEntries,
  mergeBotChatTreeWorkersForHost,
  type HomeBotChatTreeEntry
} from './activity-bot-workers'
import { canCloseActivityRowTab } from './activity-tab-close-policy'
import {
  isRowClearedLocally,
  isSettledClearableState,
  resolveHybridUnread,
  type MobileActivityMarksSnapshot
} from './activity-marks-rules'
import type { ActivityPartition } from './activity-rank-lock'
import type { ActivityInterventionReason } from './activity-row-presentation'
import {
  classifyActivityPartition,
  deriveOverlayStateAndReason
} from './activity-state-classification'

export type ActivityCommandInput = Readonly<{
  hosts: readonly HostProfile[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  now: number
  pendingActivity?: Readonly<Record<string, AgentActivityChange>>
  marks: MobileActivityMarksSnapshot
  statusByRowKey: ReadonlyMap<string, AgentSessionStatusSummary>
  lastMessageCache: ReadonlyMap<string, string>
  botIndex?: ActivityBotIndex
  botChatTrees?: readonly HomeBotChatTreeEntry[]
  pendingClosedKeys?: ReadonlySet<string>
  relayedLabels?: ReadonlyMap<string, string>
}>

export type ActivityCommandRow = Readonly<
  Omit<AgentListRow, 'unread' | 'workers'> & {
    unread: boolean
    reason: ActivityInterventionReason
    stopping: boolean
    locallyCleared: boolean
    overlay?: AgentSessionStatusSummary
    cachedLastMessage?: string
    bot?: ActivityRowBot
    botRole?: ActivityBotRole
    dispatchId?: string
    synthetic?: true
    neverStarted?: true
    canCloseTab: boolean
    naturalPartition: ActivityPartition
    naturalSubRank: number
    workers: readonly ActivityCommandRow[]
  }
>

function rowKeyOf(hostId: string, server: string | undefined, paneKey: string): string {
  return agentListRowKey(hostId, server ? `${server}:${paneKey}` : paneKey)
}

export function buildHostCommandRows(
  input: ActivityCommandInput,
  hostId: string,
  sharedBotContext?: ActivityBotResolutionContext
): { roots: ActivityCommandRow[]; live: boolean } {
  const info = input.worktreeInfo[hostId]
  const connected = input.hostStates[hostId] === 'connected'
  const liveAgents = connected && !info?.catalogUnavailable ? info?.agents : undefined
  const live = liveAgents !== undefined
  const rawEntries = liveAgents ?? info?.lastSeenAgents ?? info?.agents ?? []
  const botContext =
    sharedBotContext ?? createActivityBotResolutionContext(input.worktreeInfo, input.botIndex)
  const mergedEntries = input.botChatTrees?.length
    ? mergeBotChatTreeWorkersForHost({
        hostId,
        entries: rawEntries,
        chatTrees: input.botChatTrees,
        worktreeInfo: input.worktreeInfo,
        hosts: input.hosts,
        botIndex: input.botIndex,
        now: input.now,
        pendingClosedKeys: input.pendingClosedKeys,
        relayedLabels: input.relayedLabels
      })
    : rawEntries
  const entries = filterVisibleActivityEntries({
    hostId,
    entries: mergedEntries,
    worktreeInfo: input.worktreeInfo,
    statusByRowKey: input.statusByRowKey,
    pendingClosedKeys: input.pendingClosedKeys,
    botIndex: input.botIndex,
    botContext
  })
  const entryByKey = new Map(
    entries.map((entry) => [rowKeyOf(hostId, entry.executionHost?.id, entry.agent.paneKey), entry])
  )

  const toRow = (
    node: AgentRowNode,
    depth: number,
    server: string | undefined,
    inheritedBot?: ActivityRowBot
  ): ActivityCommandRow | null => {
    const key = rowKeyOf(hostId, server, node.row.paneKey)
    const entry = entryByKey.get(key)
    if (!entry) {
      return null
    }
    const { agent } = entry
    const verdict = listedAgentVerdict(agent)
    const liveVerdict = live && !server ? verdict : undefined
    const sessionId = extractAgentSessionId(agent)
    const canonicalChatKey = sessionId ? rowKeyOf(hostId, server, chatPaneKey(sessionId)) : null
    const overlay = live
      ? (input.statusByRowKey.get(key) ??
        (canonicalChatKey ? input.statusByRowKey.get(canonicalChatKey) : undefined))
      : undefined
    const mark = input.marks[key]
    const pending = input.pendingActivity?.[key]
    const { dotState, reason, stopping } = deriveOverlayStateAndReason({
      agent,
      overlay,
      verdictStatus: verdict?.status,
      live,
      now: input.now
    })
    const timeAt = overlay?.statusStartedAt ?? verdict?.sortAt ?? agentRowTimeAt(agent)
    const pendingCleared = pending !== undefined && 'cleared' in pending
    const locallyCleared = live && (pendingCleared || isRowClearedLocally(mark, timeAt, dotState))
    const unread = !live
      ? false
      : pending !== undefined && 'unread' in pending
        ? pending.unread
        : resolveHybridUnread({ dotState, timeAt, serverUnread: liveVerdict?.unread, mark })
    const title =
      overlay?.conversationName?.trim() || verdict?.title.trim() || agentListTitle(agent)
    const forked = agent.conversationForked === true && title === agent.conversationName?.trim()
    const clearable =
      live &&
      !locallyCleared &&
      (liveVerdict?.clearable === true || isSettledClearableState(dotState))
    const { naturalPartition, naturalSubRank } = classifyActivityPartition({
      dotState,
      reason,
      unread,
      stopping,
      stale: !live,
      locallyCleared
    })
    const cachedLastMessage =
      input.lastMessageCache.get(key) ??
      (canonicalChatKey ? input.lastMessageCache.get(canonicalChatKey) : undefined)
    const resolvedBot = resolveActivityEntryBot(botContext, hostId, entry)
    const bot = resolvedBot?.bot ?? inheritedBot
    // Level 4: descendants of a bot row inherit its attribution as workers (both nested and surfaced).
    const botRole: ActivityBotRole | undefined =
      bot === undefined
        ? undefined
        : depth > 0 && inheritedBot
          ? 'worker'
          : (resolvedBot?.botRole ?? 'worker')
    const canCloseTab = canCloseActivityRowTab(
      {
        hostId,
        offline: !connected,
        locallyCleared,
        depth,
        botRole,
        dispatchId: entry.dispatchId,
        synthetic: entry.synthetic,
        neverStarted: entry.neverStarted,
        entry
      },
      input.botIndex
    )
    return {
      key,
      hostId,
      entry,
      title,
      forked,
      dotState,
      timeAt,
      stale: !live,
      offline: !connected,
      unread,
      clearable,
      depth,
      reason,
      stopping,
      locallyCleared,
      ...(overlay ? { overlay } : {}),
      ...(cachedLastMessage ? { cachedLastMessage } : {}),
      ...(bot && botRole ? { bot, botRole } : {}),
      ...(entry.dispatchId ? { dispatchId: entry.dispatchId } : {}),
      ...(entry.synthetic ? { synthetic: true } : {}),
      ...(entry.neverStarted ? { neverStarted: true } : {}),
      canCloseTab,
      naturalPartition,
      naturalSubRank,
      workers: node.children.flatMap((child) => descendants(child, depth + 1, server, bot))
    }
  }

  const descendants = (
    node: AgentRowNode,
    depth: number,
    server: string | undefined,
    inheritedBot?: ActivityRowBot
  ): ActivityCommandRow[] => {
    const row = toRow(node, depth, server, inheritedBot)
    return row ? [{ ...row, workers: [] }, ...row.workers] : []
  }

  const byServer = new Map<string | undefined, HomeAgentEntry[]>()
  for (const entry of entries) {
    const server = entry.executionHost?.id
    const list = byServer.get(server)
    if (list) {
      list.push(entry)
    } else {
      byServer.set(server, [entry])
    }
  }

  const roots = [...byServer].flatMap(([server, hostEntries]) => {
    const lineage = hostEntries.map(({ agent }) => {
      const verdict = listedAgentVerdict(agent)
      return verdict ? { ...agent, parentPaneKey: verdict.childOf ?? null } : agent
    })
    return flattenAgentRowLineage(lineage)
      .filter((node) => node.depth === 0)
      .map((node) => toRow(node, 0, server))
      .filter((row): row is ActivityCommandRow => row !== null)
  })
  return { roots, live }
}

export function flattenActivityRows(roots: readonly ActivityCommandRow[]): ActivityCommandRow[] {
  return roots.flatMap((row) => [row, ...row.workers])
}
