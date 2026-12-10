import { formatAgentTypeLabel } from '../../../src/shared/agent-status/presentation/agent-type-label'
import type { AgentListGroupBy } from '../agents/agent-list-model'
import { applyFrozenKeyOrder } from './activity-rank-lock'
import type { ActivityCommandRow } from './activity-row-builder'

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

export function groupActivityCustomSections(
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
