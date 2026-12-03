import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { ExecutionHostRegistryEntry } from '../../../../../shared/execution-host/execution-host-registry-entry'
import { normalizeRuntimePathForComparison } from '../../../../../shared/file-access/cross-platform-path'
import { getFolderWorkspaceHostId } from '../../../../../shared/folder-workspaces/folder-workspace-host-id'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import { isFolderRepo } from '../../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { getRepoMainWorktreeId } from '../../../../../shared/worktree/id'
import { isWorktreeRetiredByRemoval } from '../../../../../shared/worktree/removal/removal-visibility'
import type { DetectedWorktreeListResult, Worktree } from '../../../../../shared/worktree/types'
import {
  getProjectDefaultCheckout,
  getProjectWorktreesForHost
} from '@/lib/workspace/catalog/project-default-checkout'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import {
  resolveQuickSessionHostOffline,
  type QuickSessionHostOfflineInfo,
  type WslHostStatusSummary
} from './quick-session-host-readiness'

export type { QuickSessionHostOfflineInfo, WslHostStatusSummary }
export { resolveQuickSessionHostOffline }

export type QuickSessionWorktreePolicy =
  | { mode: 'optional' }
  | { mode: 'forced-on'; reason: 'bare-repo' | 'ephemeral-vm' }
  | {
      mode: 'disabled-off'
      reason: 'folder-repo' | 'project-group-existing-folder' | 'project-group-creates-folder'
    }

type QuickSessionTargetBase = {
  executionHostId: ExecutionHostId
  worktreePolicy: QuickSessionWorktreePolicy
  hostOffline: QuickSessionHostOfflineInfo | null
}

export type QuickSessionTargetResolution =
  | { kind: 'no-project'; worktreePolicy: QuickSessionWorktreePolicy; hostOffline: null }
  | (QuickSessionTargetBase & {
      kind: 'git-default-checkout'
      repo: Repo
      worktree: Worktree | null
      needsFetch: boolean
      branchLabel: string | null
      targetPath: string
    })
  | (QuickSessionTargetBase & {
      kind: 'folder-repo'
      repo: Repo
      worktree: Worktree | null
      needsFetch: boolean
      targetPath: string
    })
  | (QuickSessionTargetBase & {
      kind: 'project-group-existing-folder'
      projectGroup: ProjectGroup
      folderWorkspace: FolderWorkspace
      workspaceId: string
      targetPath: string
    })
  | (QuickSessionTargetBase & {
      kind: 'project-group-create-folder'
      projectGroup: ProjectGroup
      targetPath: string | null
    })

export function resolveEffectiveUseWorktree(
  policy: QuickSessionWorktreePolicy,
  userChoice: boolean
): boolean {
  if (policy.mode === 'forced-on') {
    return true
  }
  if (policy.mode === 'disabled-off') {
    return false
  }
  return userChoice
}

export function formatCheckoutBranchLabel(branch: string | null | undefined): string | null {
  if (!branch) {
    return null
  }
  const stripped = branch.replace(/^refs\/heads\//, '').trim()
  return stripped.length > 0 ? stripped : null
}

export function findProjectGroupRootFolderWorkspace(
  projectGroup: ProjectGroup,
  folderWorkspaces: readonly FolderWorkspace[],
  projectGroups: readonly ProjectGroup[]
): FolderWorkspace | null {
  if (!projectGroup.parentPath) {
    return null
  }
  const groupHostId = getRepoExecutionHostId(projectGroup)
  const expectedPath = normalizeRuntimePathForComparison(projectGroup.parentPath)
  for (const workspace of folderWorkspaces) {
    if (
      workspace.isArchived ||
      workspace.projectGroupId !== projectGroup.id ||
      getFolderWorkspaceHostId(workspace, projectGroups) !== groupHostId
    ) {
      continue
    }
    if (normalizeRuntimePathForComparison(workspace.folderPath) === expectedPath) {
      return workspace
    }
  }
  return null
}

function resolveFolderRepoMainWorktree(repo: Repo, rows: readonly Worktree[]): Worktree | null {
  const expectedRootId = getRepoMainWorktreeId(repo)
  const expectedPath = normalizeRuntimePathForComparison(repo.path)
  return (
    rows.find((wt) => wt.isMainWorktree && !wt.isBare) ??
    rows.find((wt) => wt.id === expectedRootId && !wt.isBare) ??
    rows.find((wt) => !wt.isBare && normalizeRuntimePathForComparison(wt.path) === expectedPath) ??
    null
  )
}

export function resolveQuickSessionTarget(input: {
  isProjectGroupTarget: boolean
  selectedProjectGroup: ProjectGroup | null
  selectedRepo: Repo | null | undefined
  executionHostId: ExecutionHostId | null
  selectedEphemeralVmRecipeId?: string | null
  selectedRepoRequiresConnection?: boolean
  selectedRepoConnectionId?: string | null
  hostOptions?: readonly ExecutionHostRegistryEntry[]
  wslHostStatuses?: Readonly<Record<string, WslHostStatusSummary | undefined>>
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>
  detectedWorktreesByRepo?: Readonly<Record<string, DetectedWorktreeListResult | undefined>>
  folderWorkspaces?: readonly FolderWorkspace[]
  projectGroups?: readonly ProjectGroup[]
}): QuickSessionTargetResolution {
  if (input.isProjectGroupTarget && input.selectedProjectGroup) {
    const group = input.selectedProjectGroup
    const executionHostId = getRepoExecutionHostId(group)
    const hostOffline = resolveQuickSessionHostOffline({
      executionHostId,
      selectedRepoRequiresConnection: input.selectedRepoRequiresConnection === true,
      selectedRepoConnectionId: input.selectedRepoConnectionId ?? group.connectionId ?? null,
      hostOptions: input.hostOptions,
      wslHostStatuses: input.wslHostStatuses
    })
    const rootFolder = findProjectGroupRootFolderWorkspace(
      group,
      selectFolderWorkspaces(input) ?? [],
      input.projectGroups ?? [group]
    )
    return rootFolder
      ? {
          kind: 'project-group-existing-folder',
          projectGroup: group,
          folderWorkspace: rootFolder,
          workspaceId: folderWorkspaceKey(rootFolder.id),
          executionHostId,
          targetPath: rootFolder.folderPath,
          worktreePolicy: { mode: 'disabled-off', reason: 'project-group-existing-folder' },
          hostOffline
        }
      : {
          kind: 'project-group-create-folder',
          projectGroup: group,
          executionHostId,
          targetPath: group.parentPath,
          worktreePolicy: { mode: 'disabled-off', reason: 'project-group-creates-folder' },
          hostOffline
        }
  }

  const repo = input.selectedRepo
  if (!repo) {
    return { kind: 'no-project', worktreePolicy: { mode: 'optional' }, hostOffline: null }
  }
  const executionHostId = input.executionHostId ?? getRepoExecutionHostId(repo)
  const detected = selectDetectedWorktreesByRepo(input)?.[repo.id]
  const hostOffline = resolveQuickSessionHostOffline({
    executionHostId,
    selectedRepoRequiresConnection: input.selectedRepoRequiresConnection === true,
    selectedRepoConnectionId: input.selectedRepoConnectionId ?? repo.connectionId ?? null,
    hostOptions: input.hostOptions,
    wslHostStatuses: input.wslHostStatuses,
    detectedWorktreeList: detected
  })
  const hostWorktrees = getProjectWorktreesForHost(
    selectWorktreesByRepo(input)[repo.id] ?? [],
    executionHostId
  ).filter((worktree) => !isWorktreeRetiredByRemoval(worktree))
  const detectedHostWorktrees = detected
    ? getProjectWorktreesForHost(detected.worktrees, executionHostId).filter(
        (worktree) => !isWorktreeRetiredByRemoval(worktree)
      )
    : []

  if (isFolderRepo(repo)) {
    const loadedMain = resolveFolderRepoMainWorktree(repo, hostWorktrees)
    const worktree = loadedMain ?? resolveFolderRepoMainWorktree(repo, detectedHostWorktrees)
    return {
      kind: 'folder-repo',
      repo,
      executionHostId,
      worktree,
      needsFetch: loadedMain === null,
      targetPath: worktree?.path || repo.path,
      worktreePolicy: { mode: 'disabled-off', reason: 'folder-repo' },
      hostOffline
    }
  }

  if (input.selectedEphemeralVmRecipeId) {
    return {
      kind: 'git-default-checkout',
      repo,
      executionHostId,
      worktree: null,
      needsFetch: false,
      branchLabel: null,
      targetPath: repo.path,
      worktreePolicy: { mode: 'forced-on', reason: 'ephemeral-vm' },
      hostOffline
    }
  }

  const loadedMain = getProjectDefaultCheckout(hostWorktrees)
  if (loadedMain && !loadedMain.isBare) {
    return {
      kind: 'git-default-checkout',
      repo,
      executionHostId,
      worktree: loadedMain,
      needsFetch: false,
      branchLabel: formatCheckoutBranchLabel(loadedMain.branch),
      targetPath: loadedMain.path || repo.path,
      worktreePolicy: { mode: 'optional' },
      hostOffline
    }
  }
  const detectedMain = getProjectDefaultCheckout(detectedHostWorktrees)
  const hasBareSignal =
    loadedMain?.isBare === true ||
    detectedMain?.isBare === true ||
    hostWorktrees.some((wt) => wt.isBare) ||
    detectedHostWorktrees.some((wt) => wt.isBare)
  const authoritativeMissingNonBareMain =
    detected?.authoritative === true &&
    !(detectedMain && !detectedMain.isBare) &&
    (detectedHostWorktrees.length > 0 || detected.worktrees.length === 0)
  if (hasBareSignal || authoritativeMissingNonBareMain) {
    return {
      kind: 'git-default-checkout',
      repo,
      executionHostId,
      worktree: null,
      needsFetch: false,
      branchLabel: null,
      targetPath: repo.path,
      worktreePolicy: { mode: 'forced-on', reason: 'bare-repo' },
      hostOffline
    }
  }
  const worktree = detectedMain && !detectedMain.isBare ? detectedMain : null
  return {
    kind: 'git-default-checkout',
    repo,
    executionHostId,
    worktree,
    needsFetch: true,
    branchLabel: formatCheckoutBranchLabel(worktree?.branch),
    targetPath: worktree?.path || repo.path,
    worktreePolicy: { mode: 'optional' },
    hostOffline
  }
}

export function getQuickSessionTargetWorkspaceId(
  target: QuickSessionTargetResolution
): string | null {
  switch (target.kind) {
    case 'project-group-existing-folder':
      return target.workspaceId
    case 'git-default-checkout':
    case 'folder-repo':
      return target.worktree?.id ?? null
    case 'no-project':
    case 'project-group-create-folder':
      return null
  }
}
