// Multi-dimensional grouping adapter for MobileHomeAgentsTab backed directly by globalSessions.allSessions.
import { formatAgentTypeLabel } from '../../../../src/shared/agent-status/presentation/agent-type-label'
import { compareGlobalSessionTimestamps } from '../../../../src/shared/sessions/global-session-scoring'
import type { AgentListSectionKind, AgentListView } from '../../agents/agent-list-model'
import { agentStatusGroup, type AgentStatusGroup } from '../../agents/agent-list-rows'
import type { HomeGlobalSessionItem } from './home-global-session-types'

export type GlobalSessionAgentGroup = Readonly<{
  key: string
  kind: AgentListSectionKind
  title?: string
  hostId?: string
  rows: readonly HomeGlobalSessionItem[]
  idleRows?: readonly HomeGlobalSessionItem[]
  nameDesktop: boolean
}>

export type GroupedGlobalSessionsResult = Readonly<{
  sections: readonly GlobalSessionAgentGroup[]
  completedSessions: readonly HomeGlobalSessionItem[]
  totalActiveCount: number
  anyLive: boolean
}>

const STATUS_ORDER: readonly Exclude<AgentStatusGroup, 'idle'>[] = [
  'needs-you',
  'failed',
  'working',
  'done'
]

function matchesQuery(item: HomeGlobalSessionItem, query: string): boolean {
  if (!query) {
    return true
  }
  const haystack = [
    item.title,
    item.preview,
    item.worktreeDisplayName,
    item.repo,
    item.branch,
    item.hostLabel,
    item.agentType ?? ''
  ]
    .join(' ')
    .toLowerCase()
  return haystack.includes(query)
}

function bySortAtDesc(a: HomeGlobalSessionItem, b: HomeGlobalSessionItem): number {
  return compareGlobalSessionTimestamps(a, b, a.key, b.key)
}

function groupByKey(
  rows: readonly HomeGlobalSessionItem[],
  keyOf: (item: HomeGlobalSessionItem) => { key: string; title?: string; hostId?: string }
): { key: string; title?: string; hostId?: string; rows: HomeGlobalSessionItem[] }[] {
  const groups = new Map<
    string,
    { key: string; title?: string; hostId?: string; rows: HomeGlobalSessionItem[] }
  >()
  for (const row of rows) {
    const desc = keyOf(row)
    const existing = groups.get(desc.key)
    if (existing) {
      existing.rows.push(row)
    } else {
      groups.set(desc.key, { ...desc, rows: [row] })
    }
  }
  return [...groups.values()]
}

function byUrgencyThenRecent(
  a: { rows: readonly HomeGlobalSessionItem[] },
  b: { rows: readonly HomeGlobalSessionItem[] }
): number {
  const urgent = (group: { rows: readonly HomeGlobalSessionItem[] }) =>
    group.rows.some((row) => !row.stale && row.needsAttention) ? 0 : 1
  const latest = (group: { rows: readonly HomeGlobalSessionItem[] }) =>
    Math.max(0, ...group.rows.map((row) => row.sortAt))
  return urgent(a) - urgent(b) || latest(b) - latest(a)
}

/** Projects globalSessions.allSessions into Agents Tab's 5 Group-By modes + collapsible Completed list. */
export function groupGlobalSessionsForAgentsTab(args: {
  allSessions: readonly HomeGlobalSessionItem[]
  view: AgentListView
  hostFilter: string | null
  query: string
  multiHost: boolean
}): GroupedGlobalSessionsResult {
  const { view, hostFilter, multiHost } = args
  const query = args.query.trim().toLowerCase()
  const nameDesktop = multiHost && hostFilter === null

  const filtered = args.allSessions.filter((item) => {
    if (item.isBotSession) {
      return false
    }
    if (hostFilter !== null && item.hostId !== hostFilter && item.targetKey !== hostFilter) {
      return false
    }
    if (
      !view.showWorkers &&
      item.isChildAgent &&
      !item.needsAttention &&
      item.status !== 'failed'
    ) {
      return false
    }
    if (view.unreadOnly && !item.unread) {
      return false
    }
    if (!matchesQuery(item, query)) {
      return false
    }
    return true
  })

  const active = filtered.filter((item) => !item.isCompleted).sort(bySortAtDesc)
  const completedSessions = filtered.filter((item) => item.isCompleted).sort(bySortAtDesc)
  const anyLive = args.allSessions.some((item) => !item.stale)

  if (view.groupBy === 'status') {
    const sections: GlobalSessionAgentGroup[] = []
    for (const kind of STATUS_ORDER) {
      const rows = active.filter((item) => !item.stale && agentStatusGroup(item.status) === kind)
      if (rows.length > 0) {
        sections.push({ key: kind, kind, rows, nameDesktop })
      }
    }
    const idleRows = active.filter((item) => item.stale || agentStatusGroup(item.status) === 'idle')
    if (idleRows.length > 0) {
      const last = sections.at(-1)
      if (last) {
        sections[sections.length - 1] = { ...last, idleRows }
      } else {
        sections.push({ key: 'idle', kind: 'idle', rows: [], idleRows, nameDesktop })
      }
    }
    return { sections, completedSessions, totalActiveCount: active.length, anyLive }
  }

  if (view.groupBy === 'desktop') {
    const drafts = groupByKey(active, (item) => ({
      key: item.targetKey,
      title: item.hostLabel,
      hostId: item.hostId
    }))
    const sections = drafts.sort(byUrgencyThenRecent).map((draft): GlobalSessionAgentGroup => ({
      key: draft.key,
      kind: 'desktop',
      title: draft.title,
      hostId: draft.hostId,
      rows: draft.rows.sort(bySortAtDesc),
      nameDesktop: false
    }))
    return { sections, completedSessions, totalActiveCount: active.length, anyLive }
  }

  const drafts =
    view.groupBy === 'workspace'
      ? groupByKey(active, (item) => ({
          key: `${item.targetKey}:${item.worktreeId}`,
          title: item.worktreeDisplayName || item.branch || item.worktreeId,
          hostId: item.hostId
        }))
      : view.groupBy === 'project'
        ? groupByKey(active, (item) => ({
            key: `${item.targetKey}:${item.repo || item.worktreeDisplayName}`,
            title: item.repo || item.worktreeDisplayName || item.hostLabel,
            hostId: item.hostId
          }))
        : groupByKey(active, (item) => {
            const label = formatAgentTypeLabel(item.agentType ?? undefined)
            return { key: label, title: label }
          })

  const kind = view.groupBy
  const sections = drafts.sort(byUrgencyThenRecent).map((draft): GlobalSessionAgentGroup => ({
    key: draft.key,
    kind,
    title: draft.title,
    hostId: draft.hostId,
    rows: draft.rows.sort(bySortAtDesc),
    nameDesktop: kind === 'agent' ? nameDesktop : false
  }))
  return { sections, completedSessions, totalActiveCount: active.length, anyLive }
}
