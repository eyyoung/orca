import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { agentDotState, agentRowTimeAt } from '../../worktree/agent-lineage/agent-row-display'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type {
  AggregatedProjectGroup,
  ProjectWorktreeDotState,
  ProjectWorktreeItem
} from './sessions-grouping-types'

const NEEDS_YOU_SIDEBAR_STATUSES = new Set([
  'permission',
  'blocked',
  'waiting',
  'failed',
  'unconfirmed',
  'interrupted'
])

const NEEDS_YOU_AGENT_DOT_STATES = new Set([
  'blocked',
  'waiting',
  'permission',
  'failed',
  'unconfirmed',
  'interrupted'
])

function isAgentNeedsYou(agent: RuntimeWorktreeAgentRow, now: number): boolean {
  return NEEDS_YOU_AGENT_DOT_STATES.has(agentDotState(agent, now))
}

function isAgentWorking(agent: RuntimeWorktreeAgentRow, now: number): boolean {
  const state = agentDotState(agent, now)
  return state === 'working' || state === 'monitoring'
}

export function selectPrimaryAgent(
  agents: readonly RuntimeWorktreeAgentRow[] | undefined,
  now: number
): RuntimeWorktreeAgentRow | null {
  if (!agents || agents.length === 0) {
    return null
  }
  let best: RuntimeWorktreeAgentRow | null = null
  let bestRank = -1
  let bestAt = -1
  for (const agent of agents) {
    const rank = isAgentNeedsYou(agent, now) ? 3 : isAgentWorking(agent, now) ? 2 : 1
    const at = Math.max(agent.updatedAt ?? 0, agentRowTimeAt(agent) ?? 0)
    if (rank > bestRank || (rank === bestRank && at > bestAt)) {
      best = agent
      bestRank = rank
      bestAt = at
    }
  }
  return best
}

export function summarizeWorktreeRowState(
  row: Worktree,
  now: number
): Readonly<{
  needsYou: boolean
  isWorking: boolean
  isActive: boolean
  dotState: ProjectWorktreeDotState
  lastActivityAt: number
  primaryAgent: RuntimeWorktreeAgentRow | null
}> {
  const agents = row.agents ?? []
  const needsYou =
    (row.sidebarStatus !== undefined && NEEDS_YOU_SIDEBAR_STATUSES.has(row.sidebarStatus)) ||
    row.status === 'permission' ||
    agents.some((agent) => isAgentNeedsYou(agent, now))
  const isWorking =
    !needsYou &&
    (row.sidebarStatus === 'working' ||
      row.sidebarStatus === 'monitoring' ||
      row.status === 'working' ||
      agents.some((agent) => isAgentWorking(agent, now)))
  const isActive =
    needsYou ||
    isWorking ||
    row.isActive === true ||
    row.hasHostSidebarActivity === true ||
    (row.liveTerminalCount ?? 0) > 0
  const dotState: ProjectWorktreeDotState = needsYou
    ? 'needs-you'
    : isWorking
      ? 'working'
      : row.sidebarStatus === 'done' ||
          row.status === 'done' ||
          agents.some((agent) => agent.state === 'done')
        ? 'done'
        : 'idle'
  let lastActivityAt = Math.max(row.lastActivityAt ?? 0, row.lastOutputAt ?? 0)
  for (const agent of agents) {
    lastActivityAt = Math.max(lastActivityAt, agent.updatedAt ?? 0, agent.stateStartedAt ?? 0)
  }
  return {
    needsYou,
    isWorking,
    isActive,
    dotState,
    lastActivityAt,
    primaryAgent: selectPrimaryAgent(agents, now)
  }
}

export function compareWorktreeItems(a: ProjectWorktreeItem, b: ProjectWorktreeItem): number {
  return (
    Number(b.needsYou) - Number(a.needsYou) ||
    Number(b.isWorking) - Number(a.isWorking) ||
    Number(b.isActive) - Number(a.isActive) ||
    Number(b.unread) - Number(a.unread) ||
    Number(b.isMainWorktree) - Number(a.isMainWorktree) ||
    b.lastActivityAt - a.lastActivityAt ||
    a.displayName.localeCompare(b.displayName) ||
    a.worktreeId.localeCompare(b.worktreeId)
  )
}

export function compareProjectGroups(a: AggregatedProjectGroup, b: AggregatedProjectGroup): number {
  return (
    Number(b.hasNeedsYou) - Number(a.hasNeedsYou) ||
    Number(b.hasActiveAgent) - Number(a.hasActiveAgent) ||
    b.lastActivityAt - a.lastActivityAt ||
    Number(b.worktrees.length > 0) - Number(a.worktrees.length > 0) ||
    a.title.localeCompare(b.title) ||
    a.mergeKey.localeCompare(b.mergeKey)
  )
}

export function formatRepoPathTail(repoPath: string, depth = 2): string | undefined {
  const segments = repoPath
    .trim()
    .replace(/[\\/]+$/g, '')
    .split(/[\\/]/)
    .filter(Boolean)
  if (segments.length === 0) {
    return undefined
  }
  return segments.slice(-depth).join('/')
}

export function computeDefaultCollapsedProjectKeys(
  groups: readonly AggregatedProjectGroup[]
): Set<string> {
  const collapsed = new Set<string>()
  if (groups.length <= 5) {
    return collapsed
  }
  const withTimestamp = groups
    .filter((group) => group.lastActivityAt > 0)
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt)
  const topRecent = new Set(
    (withTimestamp.length > 0 ? withTimestamp : groups).slice(0, 3).map((group) => group.mergeKey)
  )
  for (const group of groups) {
    const keepOpen =
      group.hasNeedsYou || group.hasActiveAgent || group.hasUnread || topRecent.has(group.mergeKey)
    if (!keepOpen) {
      collapsed.add(group.mergeKey)
    }
  }
  return collapsed
}

export function resolveProjectCollapsed(
  mergeKey: string,
  overrides: Readonly<Record<string, boolean>>,
  defaultCollapsed: ReadonlySet<string>
): boolean {
  const override = overrides[mergeKey]
  return override !== undefined ? override : defaultCollapsed.has(mergeKey)
}
