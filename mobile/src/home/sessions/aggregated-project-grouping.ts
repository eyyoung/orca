import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { getProjectIdentityKey } from '../../../../src/shared/project/host-setup/project-host-setup-projection'
import type { Repo } from '../../../../src/shared/repository/repo-types'
import type { MobileHostRepoIcon } from '../../host-screen/host-screen-reply-schema'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type {
  AggregatedProjectsModel,
  BuildAggregatedProjectsInput,
  SessionsHostTarget
} from './sessions-grouping-types'
import {
  buildBotExclusionLookup,
  buildSessionsHostTargets,
  isGroupHomeRow,
  makeSessionsHostTargetKey
} from './sessions-host-targets'
import {
  buildGroupFromBucket,
  disambiguatorForStrongKey,
  type RepoCandidate
} from './sessions-project-bucket'
import {
  filterAggregatedProjectGroups,
  resolveMainWorktreeForRepo
} from './sessions-project-resolution'
import {
  compareProjectGroups,
  compareWorktreeItems,
  computeDefaultCollapsedProjectKeys,
  formatRepoPathTail,
  resolveProjectCollapsed,
  selectPrimaryAgent,
  summarizeWorktreeRowState
} from './sessions-worktree-state'

export * from './sessions-grouping-types'
export { buildSessionsHostTargets, makeSessionsHostTargetKey }
export { filterAggregatedProjectGroups, resolveMainWorktreeForRepo }
export {
  compareProjectGroups,
  compareWorktreeItems,
  computeDefaultCollapsedProjectKeys,
  formatRepoPathTail,
  resolveProjectCollapsed,
  selectPrimaryAgent,
  summarizeWorktreeRowState
}

export function normalizeProjectName(name: string): string {
  return name.trim().toLowerCase()
}

function repoIconForProjectIdentity(
  icon: MobileHostRepoIcon | null | undefined
): Repo['repoIcon'] | undefined {
  if (!icon || icon.type !== 'image' || icon.source !== 'github') {
    return undefined
  }
  return {
    type: 'image',
    src: icon.src,
    source: 'github',
    ...(icon.label ? { label: icon.label } : {})
  }
}

function syntheticRepoPathFromRow(row: Worktree): string {
  if ('repoRoot' in row && typeof row.repoRoot === 'string' && row.repoRoot.trim()) {
    return row.repoRoot
  }
  return row.isMainWorktree ? row.path : ''
}

function collectTargetCandidates(
  target: SessionsHostTarget,
  input: BuildAggregatedProjectsInput,
  excludedIds: ReadonlySet<string> | undefined,
  groupFolderIds: ReadonlySet<string> | undefined
): RepoCandidate[] {
  const candidates: RepoCandidate[] = []
  const info = input.worktreeInfo[target.pairedHostId]
  const rawRows =
    target.executionHostId === LOCAL_EXECUTION_HOST_ID
      ? (info?.rows ?? []).filter((row) => !row.hostId?.startsWith('runtime:'))
      : (info?.relayedRows?.[target.executionHostId] ?? [])

  const rowsByRepoId = new Map<string, Worktree[]>()
  const rawCountByRepoId = new Map<string, number>()
  const botHomeCountByRepoId = new Map<string, number>()

  for (const row of rawRows) {
    if (row.isArchived === true) {
      continue
    }
    rawCountByRepoId.set(row.repoId, (rawCountByRepoId.get(row.repoId) ?? 0) + 1)
    const isBotHomeOrGroup =
      row.botHome === true ||
      excludedIds?.has(row.worktreeId) === true ||
      isGroupHomeRow(row, target.executionHostId, groupFolderIds)
    if (isBotHomeOrGroup) {
      botHomeCountByRepoId.set(row.repoId, (botHomeCountByRepoId.get(row.repoId) ?? 0) + 1)
      continue
    }
    if (row.bot !== undefined) {
      continue
    }
    const list = rowsByRepoId.get(row.repoId) ?? []
    list.push(row)
    rowsByRepoId.set(row.repoId, list)
  }

  const botHomeOnlyRepoIds = new Set<string>()
  for (const [repoId, rawCount] of rawCountByRepoId) {
    if (rawCount > 0 && botHomeCountByRepoId.get(repoId) === rawCount) {
      botHomeOnlyRepoIds.add(repoId)
    }
  }

  const catalogSnapshot = input.repoCatalogsByTarget[target.targetKey]
  const hiddenRepoIds = new Set<string>()
  const catalogRepoIds = new Set<string>()

  for (const repo of catalogSnapshot?.repos ?? []) {
    if (target.executionHostId === LOCAL_EXECUTION_HOST_ID) {
      if (repo.executionHostId?.startsWith('runtime:')) {
        continue
      }
    } else if (
      repo.connectionId ||
      (repo.executionHostId && repo.executionHostId !== target.executionHostId)
    ) {
      continue
    }
    if (repo.hiddenAt != null) {
      hiddenRepoIds.add(repo.id)
      continue
    }
    const kind: 'git' | 'folder' =
      repo.kind === 'folder' || repo.id.startsWith('folder-workspace:') ? 'folder' : 'git'
    if (kind === 'folder' && botHomeOnlyRepoIds.has(repo.id)) {
      continue
    }
    catalogRepoIds.add(repo.id)
    const identity =
      kind === 'folder'
        ? null
        : getProjectIdentityKey({
            id: repo.id,
            upstream: repo.upstream ?? undefined,
            gitRemoteIdentity: repo.gitRemoteIdentity ?? undefined,
            repoIcon: repoIconForProjectIdentity(repo.repoIcon)
          })
    const strongKey = identity && !identity.startsWith('repo:') ? identity : null
    candidates.push({
      target,
      repoId: repo.id,
      displayName: repo.displayName,
      path: repo.path ?? '',
      kind,
      ...(repo.folderUpgradeGitRootPath
        ? { folderUpgradeGitRootPath: repo.folderUpgradeGitRootPath }
        : {}),
      source: 'catalog',
      badgeColor: repo.badgeColor,
      repoIcon: repo.repoIcon,
      strongKey,
      normName: normalizeProjectName(repo.displayName),
      rows: rowsByRepoId.get(repo.id) ?? []
    })
  }

  for (const [repoId, rows] of rowsByRepoId) {
    if (catalogRepoIds.has(repoId) || hiddenRepoIds.has(repoId) || !rows[0]) {
      continue
    }
    const firstRow = rows[0]
    const isFolder =
      firstRow.workspaceKind === 'folder-workspace' || repoId.startsWith('folder-workspace:')
    const displayName = firstRow.repo || firstRow.displayName
    candidates.push({
      target,
      repoId,
      displayName,
      path: syntheticRepoPathFromRow(firstRow),
      kind: isFolder ? 'folder' : 'git',
      source: 'synthetic',
      strongKey: null,
      normName: normalizeProjectName(displayName),
      rows
    })
  }
  return candidates
}

export function buildAggregatedProjectsModel(
  input: BuildAggregatedProjectsInput
): AggregatedProjectsModel {
  const hostTargets = buildSessionsHostTargets(input)
  const { excludedWorktreeIdsByTarget, groupFolderIdsByTarget } = buildBotExclusionLookup(
    input.botRows
  )
  const candidates = hostTargets.flatMap((target) =>
    collectTargetCandidates(
      target,
      input,
      excludedWorktreeIdsByTarget.get(target.targetKey),
      groupFolderIdsByTarget.get(target.targetKey)
    )
  )

  const strongKeysByNormName = new Map<string, Set<string>>()
  for (const candidate of candidates) {
    if (candidate.kind === 'git' && candidate.strongKey && candidate.normName) {
      const set = strongKeysByNormName.get(candidate.normName) ?? new Set<string>()
      set.add(candidate.strongKey)
      strongKeysByNormName.set(candidate.normName, set)
    }
  }

  const buckets = new Map<string, RepoCandidate[]>()
  for (const candidate of candidates) {
    let mergeKey: string
    if (candidate.kind === 'folder') {
      mergeKey = `folder:${candidate.normName || candidate.repoId}`
    } else if (candidate.strongKey) {
      mergeKey = candidate.strongKey
    } else {
      const strongMatches = candidate.normName
        ? strongKeysByNormName.get(candidate.normName)
        : undefined
      mergeKey =
        strongMatches && strongMatches.size === 1
          ? ([...strongMatches][0] ?? `gitname:${candidate.normName || candidate.repoId}`)
          : `gitname:${candidate.normName || candidate.repoId}`
    }
    const list = buckets.get(mergeKey) ?? []
    list.push(candidate)
    buckets.set(mergeKey, list)
  }

  const rawGroups = [...buckets.entries()].map(([mergeKey, groupCandidates]) =>
    buildGroupFromBucket(mergeKey, groupCandidates, input.now)
  )
  const titleCounts = new Map<string, number>()
  for (const group of rawGroups) {
    const key = normalizeProjectName(group.title)
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1)
  }

  const groups = rawGroups
    .map((group) => {
      if ((titleCounts.get(normalizeProjectName(group.title)) ?? 0) <= 1) {
        return group
      }
      const disambiguator =
        group.kind === 'folder' ? 'Folder' : disambiguatorForStrongKey(group.mergeKey)
      return disambiguator ? { ...group, disambiguator } : group
    })
    .sort(compareProjectGroups)

  return { hostTargets, groups }
}
