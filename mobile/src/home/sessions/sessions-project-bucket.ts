import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type {
  AggregatedProjectGroup,
  AggregatedProjectInstance,
  ProjectWorktreeItem,
  SessionsHostTarget
} from './sessions-grouping-types'
import {
  compareWorktreeItems,
  formatRepoPathTail,
  summarizeWorktreeRowState
} from './sessions-worktree-state'

export type RepoCandidate = Readonly<{
  target: SessionsHostTarget
  repoId: string
  displayName: string
  path: string
  kind: 'git' | 'folder'
  folderUpgradeGitRootPath?: string
  source: 'catalog' | 'synthetic'
  badgeColor?: string
  repoIcon?: unknown
  strongKey: string | null
  normName: string
  rows: readonly Worktree[]
}>

function pickGroupTitle(
  instances: readonly AggregatedProjectInstance[],
  candidates: readonly RepoCandidate[]
): string {
  const hasMixedCase = (name: string) => name !== name.toLowerCase()
  const ranked = [...candidates].sort((a, b) => {
    const aOnline = a.target.connected ? 1 : 0
    const bOnline = b.target.connected ? 1 : 0
    const aCatalog = a.source === 'catalog' ? 1 : 0
    const bCatalog = b.source === 'catalog' ? 1 : 0
    const aMixed = hasMixedCase(a.displayName) ? 1 : 0
    const bMixed = hasMixedCase(b.displayName) ? 1 : 0
    return bOnline - aOnline || bCatalog - aCatalog || bMixed - aMixed
  })
  return ranked[0]?.displayName || instances[0]?.repoName || ''
}

export function disambiguatorForStrongKey(mergeKey: string): string | undefined {
  if (mergeKey.startsWith('github:')) {
    return mergeKey.slice('github:'.length)
  }
  if (mergeKey.startsWith('git:')) {
    return mergeKey.slice('git:'.length)
  }
  return undefined
}

export function buildGroupFromBucket(
  mergeKey: string,
  groupCandidates: readonly RepoCandidate[],
  now: number
): AggregatedProjectGroup {
  const targetCounts = new Map<string, number>()
  for (const candidate of groupCandidates) {
    targetCounts.set(
      candidate.target.targetKey,
      (targetCounts.get(candidate.target.targetKey) ?? 0) + 1
    )
  }
  const hasDuplicatePathsOnSameHost = [...targetCounts.values()].some((count) => count > 1)
  const instances: AggregatedProjectInstance[] = []
  const worktrees: ProjectWorktreeItem[] = []
  let badgeColor: string | undefined
  let repoIcon: unknown
  let hasNeedsYou = false
  let hasActiveAgent = false
  let hasUnread = false
  let lastActivityAt = 0

  for (const candidate of groupCandidates) {
    const duplicateOnHost = (targetCounts.get(candidate.target.targetKey) ?? 0) > 1
    const pathTail = duplicateOnHost ? formatRepoPathTail(candidate.path, 2) : undefined
    let instanceLastActivity = 0
    if (!badgeColor && candidate.badgeColor) {
      badgeColor = candidate.badgeColor
    }
    if (!repoIcon && candidate.repoIcon) {
      repoIcon = candidate.repoIcon
    }
    for (const row of candidate.rows) {
      const summary = summarizeWorktreeRowState(row, now)
      instanceLastActivity = Math.max(instanceLastActivity, summary.lastActivityAt)
      hasNeedsYou ||= summary.needsYou
      hasActiveAgent ||= summary.isActive
      hasUnread ||= row.unread === true
      worktrees.push({
        itemKey: `${candidate.target.targetKey}\n${candidate.repoId}\n${row.worktreeId}`,
        targetKey: candidate.target.targetKey,
        pairedHostId: candidate.target.pairedHostId,
        executionHostId: candidate.target.executionHostId,
        hostLabel: candidate.target.label,
        hostStatus: candidate.target.status,
        hostConnected: candidate.target.connected,
        repoId: candidate.repoId,
        worktreeId: row.worktreeId,
        displayName: row.displayName || row.branch || candidate.displayName,
        branch: row.branch.replace(/^refs\/heads\//, ''),
        path: row.path,
        isMainWorktree: row.isMainWorktree === true,
        isFolder: candidate.kind === 'folder',
        unread: row.unread === true,
        needsYou: summary.needsYou,
        isWorking: summary.isWorking,
        isActive: summary.isActive,
        dotState: summary.dotState,
        lastActivityAt: summary.lastActivityAt,
        primaryAgent: summary.primaryAgent,
        liveTerminalCount: row.liveTerminalCount,
        ...(pathTail ? { pathTail } : {}),
        row
      })
    }
    lastActivityAt = Math.max(lastActivityAt, instanceLastActivity)
    instances.push({
      instanceKey: `${candidate.target.targetKey}\n${candidate.repoId}`,
      targetKey: candidate.target.targetKey,
      pairedHostId: candidate.target.pairedHostId,
      executionHostId: candidate.target.executionHostId,
      hostLabel: candidate.target.label,
      hostStatus: candidate.target.status,
      hostConnected: candidate.target.connected,
      repoId: candidate.repoId,
      repoName: candidate.displayName,
      repoPath: candidate.path,
      kind: candidate.kind,
      ...(candidate.folderUpgradeGitRootPath
        ? { folderUpgradeGitRootPath: candidate.folderUpgradeGitRootPath }
        : {}),
      source: candidate.source,
      ...(candidate.badgeColor ? { badgeColor: candidate.badgeColor } : {}),
      ...(candidate.repoIcon !== undefined ? { repoIcon: candidate.repoIcon } : {}),
      lastActivityAt: instanceLastActivity,
      ...(pathTail ? { pathTail } : {})
    })
  }
  worktrees.sort(compareWorktreeItems)
  const groupKind: 'git' | 'folder' = groupCandidates.every((c) => c.kind === 'folder')
    ? 'folder'
    : 'git'
  return {
    mergeKey,
    title: pickGroupTitle(instances, groupCandidates),
    kind: groupKind,
    ...(badgeColor ? { badgeColor } : {}),
    ...(repoIcon !== undefined ? { repoIcon } : {}),
    hasNeedsYou,
    hasActiveAgent,
    hasUnread,
    lastActivityAt,
    hasDuplicatePathsOnSameHost,
    instances,
    worktrees
  }
}
