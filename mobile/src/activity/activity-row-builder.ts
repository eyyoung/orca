import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { agentListTitle } from '../agents/agent-list-row-text'
import { listedAgentVerdict, type AgentListRow } from '../agents/agent-list-rows'
import {
  flattenAgentRowLineage,
  type AgentRowNode
} from '../worktree/agent-lineage/agent-row-lineage'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import {
  createActivityBotResolutionContext,
  resolveActivityEntryBot,
  type ActivityBotResolutionContext,
  type ActivityBotRole,
  type ActivityRowBot
} from './activity-bot-resolution'
import { extractAgentSessionId } from './activity-bot-workers'
import type { ActivityPartition } from './activity-rank-lock'
import {
  activityRowKeyForEntry,
  evaluateHostActivityEntries,
  resolveHostMergedEntries,
  type ActivityCommandInput
} from './activity-row-evaluation'
import type { ActivityInterventionReason } from './activity-row-presentation'
import { classifyActivityPartition } from './activity-state-classification'
import { canCloseActivityRowTab } from './activity-tab-close-policy'

export { activityRowKeyForEntry, resolveHostMergedEntries, type ActivityCommandInput }

export type ActivityCommandRow = Readonly<
  Omit<AgentListRow, 'unread' | 'workers'> & {
    unread: boolean
    reason: ActivityInterventionReason
    stopping: boolean
    locallyCleared: boolean
    worktreeMissing?: true
    overlay?: AgentSessionStatusSummary
    cachedLastMessage?: string
    bot?: ActivityRowBot
    botRole?: ActivityBotRole
    dispatchId?: string
    botChatSessionId?: string
    synthetic?: true
    neverStarted?: true
    canCloseTab: boolean
    naturalPartition: ActivityPartition
    naturalSubRank: number
    workers: readonly ActivityCommandRow[]
  }
>

export function buildHostCommandRows(
  input: ActivityCommandInput,
  hostId: string,
  sharedBotContext?: ActivityBotResolutionContext
): { roots: ActivityCommandRow[]; live: boolean } {
  const botContext =
    sharedBotContext ?? createActivityBotResolutionContext(input.worktreeInfo, input.botIndex)
  const { entries, evaluatedByKey, live, connected } = evaluateHostActivityEntries({
    input,
    hostId,
    botContext
  })

  const toRow = (
    node: AgentRowNode,
    depth: number,
    server: string | undefined,
    inheritedBot?: ActivityRowBot
  ): ActivityCommandRow | null => {
    const key = activityRowKeyForEntry(hostId, server, node.row.paneKey)
    const evaluated = evaluatedByKey.get(key)
    if (!evaluated) {
      return null
    }
    const {
      entry,
      overlay,
      liveVerdict,
      dotState,
      reason,
      stopping,
      timeAt,
      locallyCleared,
      unread,
      clearable,
      worktreeMissing
    } = evaluated
    const { agent } = entry
    const sessionId = extractAgentSessionId(agent)
    const canonicalChatKey = sessionId
      ? activityRowKeyForEntry(hostId, server, chatPaneKey(sessionId))
      : null
    const title =
      overlay?.conversationName?.trim() || liveVerdict?.title.trim() || agentListTitle(agent)
    const forked = agent.conversationForked === true && title === agent.conversationName?.trim()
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
        stale: !live,
        locallyCleared,
        depth,
        dotState,
        reason,
        stopping,
        bot,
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
      ...(worktreeMissing ? { worktreeMissing: true } : {}),
      ...(overlay ? { overlay } : {}),
      ...(cachedLastMessage ? { cachedLastMessage } : {}),
      ...(bot && botRole ? { bot, botRole } : {}),
      ...(entry.dispatchId ? { dispatchId: entry.dispatchId } : {}),
      ...(entry.botChatSessionId ? { botChatSessionId: entry.botChatSessionId } : {}),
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
