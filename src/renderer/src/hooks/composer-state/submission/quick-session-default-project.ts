import {
  getRepoExecutionHostId,
  type ExecutionHostId,
  type ExecutionHostScope
} from '../../../../../shared/execution-host/execution-host'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { Project, ProjectHostSetup } from '../../../../../shared/project/project-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  findActionableFolderProjectGroup,
  NEW_WORKSPACE_PROJECT_GROUP_OPTION_PREFIX
} from '@/lib/workspace/creation/new-workspace-project-options'
import {
  getRepoWorkspaceCreationTargetHint,
  resolveWorkspaceCreationTarget,
  type WorkspaceCreationTargetHint
} from '@/lib/workspace/creation/project-host-workspace-target'

export type QuickSessionActiveSessionTarget =
  | { kind: 'repo'; repoId: string; executionHostId?: ExecutionHostId | null }
  | { kind: 'project-group'; projectGroupId: string }

export type QuickSessionDefaultProjectTarget = {
  initialRepoId?: string
  initialWorkspaceTarget?: WorkspaceCreationTargetHint | null
  initialProjectGroupId?: string
}

export function resolveQuickSessionDefaultProjectTarget(input: {
  initialRepoId?: string
  initialWorkspaceTarget?: WorkspaceCreationTargetHint | null
  initialProjectGroupId?: string
  activeSessionTarget?: QuickSessionActiveSessionTarget | null
  lastQuickSessionProjectId?: string | null
  recentProjectIds?: readonly string[]
  eligibleRepos: readonly Repo[]
  projects: readonly Project[]
  projectHostSetups: readonly ProjectHostSetup[]
  projectGroups: readonly ProjectGroup[]
  actionableHostIds?: ReadonlySet<ExecutionHostId>
  focusedHostScope?: ExecutionHostScope | null
}): QuickSessionDefaultProjectTarget {
  if (input.initialWorkspaceTarget || input.initialRepoId || input.initialProjectGroupId) {
    return {
      ...(input.initialRepoId ? { initialRepoId: input.initialRepoId } : {}),
      ...(input.initialWorkspaceTarget
        ? { initialWorkspaceTarget: input.initialWorkspaceTarget }
        : {}),
      ...(input.initialProjectGroupId ? { initialProjectGroupId: input.initialProjectGroupId } : {})
    }
  }

  const resolveProjectGroup = (groupId: string): QuickSessionDefaultProjectTarget | null => {
    const group = input.actionableHostIds
      ? findActionableFolderProjectGroup({
          projectGroups: input.projectGroups,
          groupId,
          actionableHostIds: input.actionableHostIds
        })
      : (input.projectGroups.find(
          (candidate) => candidate.id === groupId && Boolean(candidate.parentPath?.trim())
        ) ?? null)
    return group ? { initialProjectGroupId: group.id } : null
  }

  const toReadyTarget = (
    target: Extract<
      ReturnType<typeof resolveWorkspaceCreationTarget>,
      { status: 'ready' }
    >['target']
  ): QuickSessionDefaultProjectTarget => ({
    initialRepoId: target.repoId,
    initialWorkspaceTarget: {
      projectId: target.projectId,
      hostId: target.hostId,
      projectHostSetupId: target.projectHostSetupId
    }
  })

  const resolveRepo = (
    repoId: string,
    preferredHostId: ExecutionHostId | null
  ): QuickSessionDefaultProjectTarget | null => {
    const matchingRepos = input.eligibleRepos.filter((repo) => repo.id === repoId)
    if (matchingRepos.length === 0) {
      return null
    }
    const preferredRepo = preferredHostId
      ? matchingRepos.find((repo) => getRepoExecutionHostId(repo) === preferredHostId)
      : null
    if (preferredRepo) {
      const hint = getRepoWorkspaceCreationTargetHint(preferredRepo, input.projectHostSetups)
      const resolved = resolveWorkspaceCreationTarget({
        eligibleRepos: input.eligibleRepos,
        projects: input.projects,
        projectHostSetups: input.projectHostSetups,
        projectId: hint.projectId,
        hostId: hint.hostId,
        projectHostSetupId: hint.projectHostSetupId,
        projectHostSetupHostId: hint.hostId,
        focusedHostScope: input.focusedHostScope,
        actionableHostIds: input.actionableHostIds
      })
      if (resolved.status === 'ready' && resolved.target.repoId === repoId) {
        return toReadyTarget(resolved.target)
      }
    }
    const resolved = resolveWorkspaceCreationTarget({
      eligibleRepos: input.eligibleRepos,
      projects: input.projects,
      projectHostSetups: input.projectHostSetups,
      initialRepoId: repoId,
      focusedHostScope: input.focusedHostScope,
      actionableHostIds: input.actionableHostIds
    })
    return resolved.status === 'ready' && resolved.target.repoId === repoId
      ? toReadyTarget(resolved.target)
      : null
  }

  const resolveIdentifier = (
    rawId: string | null | undefined
  ): QuickSessionDefaultProjectTarget | null => {
    const id = rawId?.trim()
    if (!id) {
      return null
    }
    if (id.startsWith(NEW_WORKSPACE_PROJECT_GROUP_OPTION_PREFIX)) {
      return resolveProjectGroup(id.slice(NEW_WORKSPACE_PROJECT_GROUP_OPTION_PREFIX.length))
    }
    const repoMatch = resolveRepo(id, null)
    if (repoMatch) {
      return repoMatch
    }
    const projectResolved = resolveWorkspaceCreationTarget({
      eligibleRepos: input.eligibleRepos,
      projects: input.projects,
      projectHostSetups: input.projectHostSetups,
      projectId: id,
      focusedHostScope: input.focusedHostScope,
      actionableHostIds: input.actionableHostIds
    })
    return projectResolved.status === 'ready' && projectResolved.target.projectId === id
      ? toReadyTarget(projectResolved.target)
      : null
  }

  if (input.activeSessionTarget) {
    const activeMatch =
      input.activeSessionTarget.kind === 'project-group'
        ? resolveProjectGroup(input.activeSessionTarget.projectGroupId)
        : resolveRepo(
            input.activeSessionTarget.repoId,
            input.activeSessionTarget.executionHostId ?? null
          )
    if (activeMatch) {
      return activeMatch
    }
  }

  const rememberedMatch = resolveIdentifier(input.lastQuickSessionProjectId)
  if (rememberedMatch) {
    return rememberedMatch
  }

  for (const recentId of input.recentProjectIds ?? []) {
    const recentMatch = resolveIdentifier(recentId)
    if (recentMatch) {
      return recentMatch
    }
  }

  return {}
}

export function resolveQuickSessionRememberedProjectId(input: {
  isProjectGroupTarget: boolean
  projectGroupId?: string | null
  repoId?: string | null
}): string | null {
  if (input.isProjectGroupTarget && input.projectGroupId?.trim()) {
    return `${NEW_WORKSPACE_PROJECT_GROUP_OPTION_PREFIX}${input.projectGroupId.trim()}`
  }
  return input.repoId?.trim() ? input.repoId.trim() : null
}
