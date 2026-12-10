import { normalizeRuntimePathForComparison } from '../../../../src/shared/file-access/cross-platform-path'
import {
  getRepoMainWorktreeId,
  isFolderWorkspaceInstanceId,
  worktreeIdsEqual
} from '../../../../src/shared/worktree/id'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type {
  AggregatedProjectGroup,
  AggregatedProjectInstance,
  MainWorktreeResolution,
  ProjectWorktreeItem,
  SessionsHostFilter
} from './sessions-grouping-types'

function rowMatchesQuery(item: ProjectWorktreeItem, needle: string): boolean {
  if (
    item.displayName.toLowerCase().includes(needle) ||
    item.branch.toLowerCase().includes(needle) ||
    item.hostLabel.toLowerCase().includes(needle) ||
    item.row.repo.toLowerCase().includes(needle) ||
    item.pathTail?.toLowerCase().includes(needle)
  ) {
    return true
  }
  return (item.row.agents ?? []).some(
    (agent) =>
      agent.conversationName?.toLowerCase().includes(needle) ||
      agent.taskTitle?.toLowerCase().includes(needle) ||
      agent.prompt?.toLowerCase().includes(needle) ||
      agent.lastAssistantMessage?.toLowerCase().includes(needle)
  )
}

export function filterAggregatedProjectGroups(
  groups: readonly AggregatedProjectGroup[],
  hostFilter: SessionsHostFilter,
  query: string
): readonly AggregatedProjectGroup[] {
  const needle = query.trim().toLowerCase()
  const filtered: AggregatedProjectGroup[] = []
  for (const group of groups) {
    const instances = hostFilter
      ? group.instances.filter(
          (instance) =>
            instance.pairedHostId === hostFilter.pairedHostId &&
            instance.executionHostId === hostFilter.executionHostId
        )
      : group.instances
    if (instances.length === 0) {
      continue
    }
    const hostWorktrees = hostFilter
      ? group.worktrees.filter(
          (item) =>
            item.pairedHostId === hostFilter.pairedHostId &&
            item.executionHostId === hostFilter.executionHostId
        )
      : group.worktrees
    let worktrees = hostWorktrees
    if (needle !== '') {
      const groupMatched =
        group.title.toLowerCase().includes(needle) ||
        group.disambiguator?.toLowerCase().includes(needle) === true ||
        instances.some(
          (instance) =>
            instance.hostLabel.toLowerCase().includes(needle) ||
            instance.pathTail?.toLowerCase().includes(needle) === true
        )
      if (!groupMatched) {
        worktrees = hostWorktrees.filter((item) => rowMatchesQuery(item, needle))
        if (worktrees.length === 0) {
          continue
        }
      }
    }
    if (instances === group.instances && worktrees === group.worktrees) {
      filtered.push(group)
      continue
    }
    filtered.push({
      ...group,
      instances,
      worktrees,
      hasNeedsYou: worktrees.some((item) => item.needsYou),
      hasActiveAgent: worktrees.some((item) => item.isActive),
      hasUnread: worktrees.some((item) => item.unread),
      lastActivityAt: worktrees.reduce(
        (max, item) => Math.max(max, item.lastActivityAt),
        instances.reduce((max, inst) => Math.max(max, inst.lastActivityAt), 0)
      )
    })
  }
  return filtered
}

function isBotOwnedWorktreeRow(row: Worktree): boolean {
  return row.botHome === true || row.bot !== undefined
}

export function resolveMainWorktreeForRepo(
  instance: Pick<
    AggregatedProjectInstance,
    'repoId' | 'repoName' | 'repoPath' | 'kind' | 'folderUpgradeGitRootPath'
  >,
  allHostRows: readonly Worktree[]
): MainWorktreeResolution {
  const repoRows = allHostRows.filter(
    (row) => row.repoId === instance.repoId && !isBotOwnedWorktreeRow(row)
  )
  const activeRows = repoRows.filter((row) => row.isArchived !== true)
  const archivedRows = repoRows.filter((row) => row.isArchived === true)
  if (instance.repoId.startsWith('folder-workspace:')) {
    const picked =
      activeRows.find((row) => row.isMainWorktree === true) ??
      [...activeRows].sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0))[0]
    if (picked) {
      return {
        kind: 'available',
        worktreeId: picked.worktreeId,
        displayName: picked.displayName || instance.repoName,
        existingRow: picked,
        isFolder: true
      }
    }
    return {
      kind: 'unavailable',
      reason: archivedRows.length > 0 ? 'archived' : 'missing-path'
    }
  }
  const activeMainFlag = activeRows.find((row) => row.isMainWorktree === true)
  if (activeMainFlag) {
    return {
      kind: 'available',
      worktreeId: activeMainFlag.worktreeId,
      displayName: activeMainFlag.displayName || instance.repoName,
      existingRow: activeMainFlag,
      isFolder: instance.kind === 'folder'
    }
  }
  if (archivedRows.some((row) => row.isMainWorktree === true)) {
    return { kind: 'unavailable', reason: 'archived' }
  }
  const normalizedRepoPath = instance.repoPath.trim()
    ? normalizeRuntimePathForComparison(instance.repoPath)
    : ''
  if (normalizedRepoPath) {
    const matchesBasePath = (row: Worktree) =>
      normalizeRuntimePathForComparison(row.path) === normalizedRepoPath &&
      (instance.kind !== 'folder' || !isFolderWorkspaceInstanceId(row.worktreeId))
    const activeByPath = activeRows.find(matchesBasePath)
    if (activeByPath) {
      return {
        kind: 'available',
        worktreeId: activeByPath.worktreeId,
        displayName: activeByPath.displayName || instance.repoName,
        existingRow: activeByPath,
        isFolder: instance.kind === 'folder'
      }
    }
    if (archivedRows.some(matchesBasePath)) {
      return { kind: 'unavailable', reason: 'archived' }
    }
    const mainWorktreeId = getRepoMainWorktreeId({
      id: instance.repoId,
      path: instance.repoPath,
      kind: instance.kind,
      folderUpgradeGitRootPath: instance.folderUpgradeGitRootPath
    })
    if (archivedRows.some((row) => worktreeIdsEqual(row.worktreeId, mainWorktreeId))) {
      return { kind: 'unavailable', reason: 'archived' }
    }
    return {
      kind: 'available',
      worktreeId: mainWorktreeId,
      displayName: instance.repoName,
      existingRow: null,
      isFolder: instance.kind === 'folder'
    }
  }
  return {
    kind: 'unavailable',
    reason: archivedRows.length > 0 ? 'archived' : 'missing-path'
  }
}
