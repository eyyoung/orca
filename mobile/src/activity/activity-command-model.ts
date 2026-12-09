import { formatAgentTypeLabel } from '../../../src/shared/agent-status/presentation/agent-type-label'
import type { AgentListGroupBy, AgentListView } from '../agents/agent-list-model'
import { listedAgentVerdict } from '../agents/agent-list-rows'
import { createActivityBotResolutionContext } from './activity-bot-resolution'
import {
  applyFrozenKeyOrder,
  NO_ACTIVITY_RANKS,
  orderActivityRowsWithRankLock,
  type ActivityCommittedRanks,
  type ActivityPartition
} from './activity-rank-lock'
import {
  buildHostCommandRows,
  flattenActivityRows,
  type ActivityCommandInput,
  type ActivityCommandRow
} from './activity-row-builder'
import {
  activityRowMatchesQuery,
  matchesActivityHostFilter,
  type ActivityHostFilter
} from './activity-row-rollup'

export type { ActivityBotIndex, ActivityBotRole, ActivityRowBot } from './activity-bot-resolution'
export type { ActivityCommandInput, ActivityCommandRow } from './activity-row-builder'
export type { ActivityBadgeRollup, ActivityHostFilter } from './activity-row-rollup'
export { activityRowMatchesQuery, computeActivityBadgeRollup } from './activity-row-rollup'

export type ActivityStatusFilter = 'all' | 'needs-you' | 'working' | 'done'

export type ActivitySectionKind =
  | 'needs-you'
  | 'working'
  | 'recent'
  | 'desktop'
  | 'project'
  | 'workspace'
  | 'agent'

export type ActivityCommandSection = Readonly<{
  key: string
  kind: ActivitySectionKind
  title?: string
  hostId?: string
  data: readonly ActivityCommandRow[]
}>

export type ActivityCommandCounts = Readonly<{
  all: number
  needsYou: number
  working: number
  done: number
  idle: number
  cleared: number
  offline: number
}>

export type ActivityCommandModel = Readonly<{
  sections: readonly ActivityCommandSection[]
  collapsedRows: readonly ActivityCommandRow[]
  counts: ActivityCommandCounts
  ranks: ActivityCommittedRanks
  anyLive: boolean
  nameDesktop: boolean
}>

const PARTITION_ORDER: readonly Exclude<ActivityPartition, 'collapsed'>[] = [
  'needs-you',
  'working',
  'recent'
]

function matchesStatusFilter(partition: ActivityPartition, filter: ActivityStatusFilter): boolean {
  if (filter === 'all') {
    return true
  }
  if (filter === 'needs-you') {
    return partition === 'needs-you'
  }
  if (filter === 'working') {
    return partition === 'working'
  }
  return partition === 'recent'
}

function sectionDescriptorFor(
  row: ActivityCommandRow,
  groupBy: Exclude<AgentListGroupBy, 'status'>,
  hostNameById: ReadonlyMap<string, string>
): { key: string; kind: ActivitySectionKind; title?: string; hostId?: string } {
  if (groupBy === 'desktop') {
    return row.entry.executionHost
      ? {
          key: `${row.hostId}:${row.entry.executionHost.id}`,
          kind: 'desktop',
          title: row.entry.executionHost.label,
          hostId: row.hostId
        }
      : {
          key: row.hostId,
          kind: 'desktop',
          title: hostNameById.get(row.hostId) ?? row.hostId,
          hostId: row.hostId
        }
  }
  if (groupBy === 'project') {
    return {
      key: `${row.hostId}:${row.entry.repo}`,
      kind: 'project',
      title:
        row.entry.repo ||
        (row.bot && row.botRole === 'home' ? row.bot.name : row.entry.workspaceName),
      hostId: row.hostId
    }
  }
  if (groupBy === 'workspace') {
    return {
      key: `${row.hostId}:${row.entry.worktreeId}`,
      kind: 'workspace',
      title: row.bot && row.botRole === 'home' ? row.bot.name : row.entry.workspaceName,
      hostId: row.hostId
    }
  }
  const label = formatAgentTypeLabel(row.entry.agent.agentType)
  return { key: label, kind: 'agent', title: label }
}

function groupCustomSections(
  rows: readonly ActivityCommandRow[],
  groupBy: Exclude<AgentListGroupBy, 'status'>,
  hostNameById: ReadonlyMap<string, string>,
  frozenOrderBySection?: ReadonlyMap<string, readonly string[]> | null
): ActivityCommandSection[] {
  const drafts = new Map<
    string,
    {
      key: string
      kind: ActivitySectionKind
      title?: string
      hostId?: string
      rows: ActivityCommandRow[]
    }
  >()
  for (const row of rows) {
    const descriptor = sectionDescriptorFor(row, groupBy, hostNameById)
    const existing = drafts.get(descriptor.key)
    if (existing) {
      existing.rows.push(row)
    } else {
      drafts.set(descriptor.key, { ...descriptor, rows: [row] })
    }
  }
  return [...drafts.values()]
    .sort((a, b) => {
      const urgentA = a.rows.some((r) => r.naturalPartition === 'needs-you') ? 0 : 1
      const urgentB = b.rows.some((r) => r.naturalPartition === 'needs-you') ? 0 : 1
      const latestA = Math.max(...a.rows.map((r) => r.timeAt))
      const latestB = Math.max(...b.rows.map((r) => r.timeAt))
      return urgentA - urgentB || latestB - latestA
    })
    .map((draft) => {
      const sorted = [...draft.rows].sort(
        (a, b) =>
          (a.naturalPartition === 'needs-you' ? 0 : 1) -
            (b.naturalPartition === 'needs-you' ? 0 : 1) || b.timeAt - a.timeAt
      )
      return {
        key: draft.key,
        kind: draft.kind,
        title: draft.title,
        hostId: draft.hostId,
        data: applyFrozenKeyOrder(sorted, frozenOrderBySection?.get(draft.key))
      }
    })
}

export function buildActivityCommandModel(
  input: ActivityCommandInput,
  options: Readonly<{
    view: AgentListView
    statusFilter: ActivityStatusFilter
    hostFilter: ActivityHostFilter
    query: string
    committedRanks?: ActivityCommittedRanks
    frozenOrderBySection?: ReadonlyMap<string, readonly string[]> | null
  }>
): ActivityCommandModel {
  const { view, statusFilter, hostFilter } = options
  const query = options.query.trim().toLowerCase()
  const hostNameById = new Map(input.hosts.map((host) => [host.id, host.name]))
  const botContext = createActivityBotResolutionContext(input.worktreeInfo, input.botIndex)
  const builtHosts = input.hosts.map((host) => buildHostCommandRows(input, host.id, botContext))
  const anyLive = builtHosts.some((host) => host.live)
  const nameDesktop = input.hosts.length > 1 && hostFilter === null

  const isBotWorkerRow = (row: ActivityCommandRow): boolean =>
    row.botRole === 'worker' || Boolean(row.dispatchId)

  const selectRows = (roots: readonly ActivityCommandRow[]): ActivityCommandRow[] => {
    if (query) {
      return flattenActivityRows(roots)
        .filter((row) => matchesActivityHostFilter(row, hostFilter))
        .filter((row) => activityRowMatchesQuery(row, query, hostNameById))
        .map((row) => ({ ...row, depth: 0, workers: [] }))
    }
    if (!view.showWorkers) {
      return flattenActivityRows(roots)
        .filter((row) => matchesActivityHostFilter(row, hostFilter))
        .filter((row) => {
          if (row.naturalPartition === 'needs-you') {
            return true
          }
          if (isBotWorkerRow(row) || row.depth > 0) {
            return false
          }
          const verdict = listedAgentVerdict(row.entry.agent)
          return !verdict?.foldedChild
        })
        .map((row) => ({ ...row, depth: 0, workers: [] }))
    }
    const hostRoots = roots.filter((row) => matchesActivityHostFilter(row, hostFilter))
    const surfacedWorkers = hostRoots.flatMap((root) =>
      root.workers
        .filter(
          (worker) =>
            isBotWorkerRow(worker) ||
            worker.naturalPartition === 'needs-you' ||
            worker.locallyCleared
        )
        .map((worker) => ({ ...worker, depth: 0, workers: [] }))
    )
    const surfacedKeys = new Set(surfacedWorkers.map((worker) => worker.key))
    const trimmedRoots = hostRoots.map((root) =>
      root.workers.some((worker) => surfacedKeys.has(worker.key))
        ? { ...root, workers: root.workers.filter((worker) => !surfacedKeys.has(worker.key)) }
        : root
    )
    return [...trimmedRoots, ...surfacedWorkers]
  }

  const baseRows = builtHosts
    .flatMap((host) => selectRows(host.roots))
    .filter(
      (row) =>
        !view.unreadOnly ||
        row.unread ||
        row.naturalPartition === 'needs-you' ||
        row.workers.some((worker) => worker.unread)
    )

  const liveActiveOnly = baseRows.filter(
    (row) => !row.stale && !row.locallyCleared && row.naturalPartition !== 'collapsed'
  )
  const collapsedCandidates = baseRows.filter(
    (row) => row.stale || row.locallyCleared || row.naturalPartition === 'collapsed'
  )

  const { byPartition, ranks } = orderActivityRowsWithRankLock(
    options.committedRanks ?? NO_ACTIVITY_RANKS,
    liveActiveOnly
  )

  const counts: ActivityCommandCounts = {
    needsYou: liveActiveOnly.filter((row) => row.naturalPartition === 'needs-you').length,
    working: liveActiveOnly.filter((row) => row.naturalPartition === 'working').length,
    done: liveActiveOnly.filter((row) => row.naturalPartition === 'recent').length,
    all: liveActiveOnly.length,
    idle: collapsedCandidates.filter((row) => !row.stale && !row.locallyCleared).length,
    cleared: collapsedCandidates.filter((row) => row.locallyCleared).length,
    offline: collapsedCandidates.filter((row) => row.stale).length
  }

  const collapsedRows = [...collapsedCandidates].sort(
    (a, b) => a.naturalSubRank - b.naturalSubRank || b.timeAt - a.timeAt
  )

  if (view.groupBy !== 'status') {
    const filtered = PARTITION_ORDER.filter((p) => matchesStatusFilter(p, statusFilter)).flatMap(
      (p) => byPartition[p]
    )
    return {
      sections: groupCustomSections(
        filtered,
        view.groupBy,
        hostNameById,
        options.frozenOrderBySection
      ),
      collapsedRows: statusFilter === 'all' ? collapsedRows : [],
      counts,
      ranks,
      anyLive,
      nameDesktop
    }
  }

  const sections: ActivityCommandSection[] = PARTITION_ORDER.filter((partition) =>
    matchesStatusFilter(partition, statusFilter)
  )
    .map((partition) => ({
      key: partition,
      kind: partition,
      data: applyFrozenKeyOrder(
        byPartition[partition],
        options.frozenOrderBySection?.get(partition)
      )
    }))
    .filter((section) => section.data.length > 0)

  return {
    sections,
    collapsedRows: statusFilter === 'all' ? collapsedRows : [],
    counts,
    ranks,
    anyLive,
    nameDesktop
  }
}
