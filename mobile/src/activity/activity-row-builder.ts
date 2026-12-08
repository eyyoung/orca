import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import { formatAgentTypeLabel } from '../../../src/shared/agent-status/presentation/agent-type-label'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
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
  isRowClearedLocally,
  isSettledClearableState,
  resolveHybridUnread,
  type MobileActivityMarksSnapshot
} from './activity-marks-rules'
import type { ActivityPartition } from './activity-rank-lock'
import {
  denoiseAssistantMessage,
  type ActivityInterventionReason
} from './activity-row-presentation'
import {
  classifyActivityPartition,
  deriveOverlayStateAndReason
} from './activity-state-classification'

export type ActivityHostFilter =
  | null
  | Readonly<{ kind: 'desktop'; hostId: string }>
  | Readonly<{ kind: 'relayed'; hostId: string; executionHostId: ExecutionHostId }>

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
  const entries = (liveAgents ?? info?.lastSeenAgents ?? info?.agents ?? []).filter(
    (entry) => entry.agent.activity?.listed !== false
  )
  const entryByKey = new Map(
    entries.map((entry) => [rowKeyOf(hostId, entry.executionHost?.id, entry.agent.paneKey), entry])
  )
  const botContext =
    sharedBotContext ?? createActivityBotResolutionContext(input.worktreeInfo, input.botIndex)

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
    const overlay = live ? input.statusByRowKey.get(key) : undefined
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
    const cachedLastMessage = input.lastMessageCache.get(key)
    const resolvedBot = resolveActivityEntryBot(botContext, hostId, entry)
    const bot = resolvedBot?.bot ?? inheritedBot
    // Level 4: descendants of a bot row inherit its attribution as workers (both nested and surfaced).
    const botRole: ActivityBotRole | undefined =
      bot === undefined
        ? undefined
        : depth > 0 && inheritedBot
          ? 'worker'
          : (resolvedBot?.botRole ?? 'worker')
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

export function matchesActivityHostFilter(
  row: ActivityCommandRow,
  filter: ActivityHostFilter
): boolean {
  if (!filter) {
    return true
  }
  if (filter.kind === 'desktop') {
    return row.hostId === filter.hostId && row.entry.executionHost === undefined
  }
  return row.hostId === filter.hostId && row.entry.executionHost?.id === filter.executionHostId
}

export function activityRowMatchesQuery(
  row: ActivityCommandRow,
  query: string,
  hostNameById: ReadonlyMap<string, string>
): boolean {
  const { entry, overlay, cachedLastMessage } = row
  const { agent } = entry
  const fields: (string | null | undefined)[] = [
    row.title,
    row.bot?.name,
    denoiseAssistantMessage(
      overlay?.lastAssistantMessage ?? agent.lastAssistantMessage,
      agent.prompt
    ),
    cachedLastMessage,
    overlay?.toolName ?? agent.toolName,
    overlay?.toolInput ?? agent.toolInput,
    overlay?.awaitsApproval?.tool,
    overlay?.awaitsApproval?.input,
    overlay?.awaitsBlockingQuestion?.text,
    overlay?.awaitsQuestion?.text,
    entry.repo,
    entry.branch,
    entry.workspaceName,
    entry.executionHost?.label,
    hostNameById.get(row.hostId),
    formatAgentTypeLabel(agent.agentType),
    agent.prompt
  ]
  return fields.some((field) => field?.toLowerCase().includes(query))
}

export type ActivityBadgeRollup = Readonly<{
  totalNeedsYou: number
  needsYouByHost: Readonly<Record<string, number>>
  needsYouByRelayedHost: Readonly<Record<string, number>>
}>

export function computeActivityBadgeRollup(input: ActivityCommandInput): ActivityBadgeRollup {
  let totalNeedsYou = 0
  const needsYouByHost: Record<string, number> = {}
  const needsYouByRelayedHost: Record<string, number> = {}
  const botContext = createActivityBotResolutionContext(input.worktreeInfo, input.botIndex)
  for (const host of input.hosts) {
    const { roots, live } = buildHostCommandRows(input, host.id, botContext)
    if (!live) {
      continue
    }
    for (const row of flattenActivityRows(roots)) {
      if (row.naturalPartition !== 'needs-you') {
        continue
      }
      totalNeedsYou += 1
      needsYouByHost[host.id] = (needsYouByHost[host.id] ?? 0) + 1
      const execId = row.entry.executionHost?.id
      if (execId) {
        const key = `${host.id}:${execId}`
        needsYouByRelayedHost[key] = (needsYouByRelayedHost[key] ?? 0) + 1
      }
    }
  }
  return { totalNeedsYou, needsYouByHost, needsYouByRelayedHost }
}
