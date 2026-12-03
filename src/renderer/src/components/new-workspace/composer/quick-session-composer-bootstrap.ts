import { buildExecutionHostRegistry } from '../../../../../shared/execution-host/execution-host-registry'
import { getHostDisplayLabelOverrides } from '../../../../../shared/execution-host/host-setting-overrides'
import { getNewWorkspaceDialogEligibleRepos } from '../../../../../shared/new-workspace/new-workspace-dialog-repo'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import { parseWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { botOfWorkspace } from '@/components/activity/inbox/activity-inbox-bot-workspace'
import { orderProjectIdsByRecency } from '@/components/new-workspace/project-selection/use-recent-project-ids'
import { getFocusedGlobalSessionPaneKey } from '@/components/sessions/actions/focused-session-target'
import {
  resolveQuickSessionDefaultProjectTarget,
  type QuickSessionActiveSessionTarget,
  type QuickSessionDefaultProjectTarget
} from '@/hooks/composer-state/submission/quick-session-default-project'
import { readBots } from '@/lib/bot-catalog-snapshot'
import { shouldAllowComposerEnterSubmitTarget } from '@/lib/workspace/creation/new-workspace-enter-guard'
import { useAppStore } from '@/store/index'
import {
  readRuntimeStatuses,
  type RuntimeStatuses
} from '@/store/slices/runtime-status/views/runtime-status-owner'
import { getIndexedAllWorktrees } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { ComposerModalData } from './composer-modal-data'

function readActiveSessionProjectTarget(
  state: ReturnType<typeof useAppStore.getState>
): QuickSessionActiveSessionTarget | null {
  if (state.activeView !== 'terminal' || !state.activeWorktreeId) {
    return null
  }
  const worktreeId = state.activeWorktreeId
  if (worktreeId === FLOATING_TERMINAL_WORKTREE_ID) {
    return null
  }
  if (!getFocusedGlobalSessionPaneKey(state, worktreeId)) {
    return null
  }
  const executionHostId = state.activeWorkspaceExecutionHostId ?? undefined
  const worktree = state.getKnownWorktreeById(worktreeId, executionHostId)
  if (!worktree) {
    return null
  }
  const bots = readBots()
  if (bots.length > 0 && botOfWorkspace(state, bots, worktree) !== null) {
    return null
  }
  const scope = parseWorkspaceKey(worktreeId)
  if (scope?.type === 'folder') {
    const folder = selectFolderWorkspaces(state).find(
      (candidate) => candidate.id === scope.folderWorkspaceId
    )
    return folder ? { kind: 'project-group', projectGroupId: folder.projectGroupId } : null
  }
  return worktree.repoId
    ? { kind: 'repo', repoId: worktree.repoId, executionHostId: executionHostId ?? worktree.hostId }
    : null
}

/** Resolve initial project defaults once when opening the composer; untouched for `mode !== 'session'`. */
export function resolveQuickSessionInitialTargets(
  modalData: ComposerModalData
): QuickSessionDefaultProjectTarget {
  if (modalData.mode !== 'session') {
    return {
      ...(modalData.initialRepoId ? { initialRepoId: modalData.initialRepoId } : {}),
      ...(modalData.initialWorkspaceTarget !== undefined
        ? { initialWorkspaceTarget: modalData.initialWorkspaceTarget }
        : {}),
      ...(modalData.initialProjectGroupId
        ? { initialProjectGroupId: modalData.initialProjectGroupId }
        : {})
    }
  }
  const state = useAppStore.getState()
  const eligibleRepos = getNewWorkspaceDialogEligibleRepos(state.repos)
  const runtimeStatuses: RuntimeStatuses = readRuntimeStatuses()
  const hostOptions = buildExecutionHostRegistry({
    repos: state.repos,
    settings: state.settings,
    hostSource: 'configured-only',
    sshTargetLabels: state.sshTargetLabels,
    sshConnectionStates: state.sshConnectionStates,
    runtimeEnvironments: state.runtimeEnvironments,
    runtimeStatusByEnvironmentId: runtimeStatuses,
    hostLabelOverrides: getHostDisplayLabelOverrides(state.settings)
  })
  const recentProjectIds = orderProjectIdsByRecency(
    getIndexedAllWorktrees(selectWorktreesByRepo(state))
  )
  return resolveQuickSessionDefaultProjectTarget({
    initialRepoId: modalData.initialRepoId,
    initialWorkspaceTarget: modalData.initialWorkspaceTarget,
    initialProjectGroupId: modalData.initialProjectGroupId,
    activeSessionTarget: readActiveSessionProjectTarget(state),
    lastQuickSessionProjectId: state.lastQuickSessionProjectId,
    recentProjectIds,
    eligibleRepos,
    projects: state.projects,
    projectHostSetups: state.projectHostSetups,
    projectGroups: state.projectGroups,
    actionableHostIds: new Set(hostOptions.map((host) => host.id)),
    focusedHostScope: state.workspaceHostScope
  })
}

export function getQuickSessionInitialFocusTarget(root: ParentNode): HTMLElement | null {
  const isActionable = (element: HTMLElement | null): element is HTMLElement =>
    element !== null &&
    !element.hasAttribute('disabled') &&
    element.getAttribute('aria-disabled') !== 'true' &&
    element.closest('[inert]') === null

  const candidates = [
    root.querySelector<HTMLElement>('[data-workspace-name-input="true"]'),
    root.querySelector<HTMLElement>('[data-agent-launch-picker-trigger="true"]'),
    root.querySelector<HTMLElement>('[data-composer-primary-submit="true"]')
  ]
  for (const candidate of candidates) {
    if (isActionable(candidate)) {
      return candidate
    }
  }
  return root instanceof HTMLElement ? root : null
}

export function shouldAllowQuickSessionPlainEnter(
  event: Pick<
    KeyboardEvent,
    | 'key'
    | 'altKey'
    | 'ctrlKey'
    | 'metaKey'
    | 'shiftKey'
    | 'repeat'
    | 'defaultPrevented'
    | 'isComposing'
  >,
  target: EventTarget | null,
  composer: HTMLElement | null
): boolean {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.key !== 'Enter' ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return false
  }
  if (!(target instanceof HTMLElement) || !shouldAllowComposerEnterSubmitTarget(target, composer)) {
    return false
  }
  return !target.closest(
    'button, a, [role="switch"], [role="menuitem"], [role="option"], [aria-expanded="true"]'
  )
}
