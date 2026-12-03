import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { collectLeafIds } from '../../../../../shared/workspace-layout/terminal-topology/terminal-pane-layout-tree'
import { resolveLaunchAgentLeafId } from '@/components/sessions/projection/global-session-scoring'
import { translate } from '@/i18n/i18n'
import type { AgentTabLaunchOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-host-agents'
import type { WorkspaceCreateErrorDisplay } from '@/lib/workspace/creation/workspace-create-error-format'
import type { AppState } from '@/store/types'
import {
  selectDetectedWorktreesByRepo,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { createQuickSessionError, quickSessionBareRepoError } from './quick-session-submit-errors'
import {
  resolveQuickSessionTarget,
  type QuickSessionTargetResolution
} from './quick-session-target-resolution'

export type QuickSessionCheckoutStoreSlice = Pick<
  AppState,
  | 'worktreesByRepo'
  | 'detectedWorktreesByRepo'
  | 'activeGroupIdByWorktree'
  | 'groupsByWorktree'
  | 'unifiedTabsByWorktree'
  | 'tabsByWorktree'
  | 'terminalLayoutsByTabId'
  | 'activeTabId'
>

export async function resolveQuickSessionLaunchWorkspace(args: {
  target: Exclude<
    QuickSessionTargetResolution,
    { kind: 'no-project' } | { kind: 'project-group-create-folder' }
  >
  getState: () => QuickSessionCheckoutStoreSlice
  fetchWorktrees: (
    repoId: string,
    opts?: { requireAuthoritative?: boolean; executionHostId?: ExecutionHostId }
  ) => Promise<boolean>
  isCancelled: () => boolean
}): Promise<
  | { status: 'ready'; workspaceId: string; executionHostId: ExecutionHostId }
  | { status: 'cancelled' }
  | { status: 'failed'; error: WorkspaceCreateErrorDisplay }
> {
  const { target, getState, fetchWorktrees, isCancelled } = args
  if (target.kind === 'project-group-existing-folder') {
    return {
      status: 'ready',
      workspaceId: target.workspaceId,
      executionHostId: target.executionHostId
    }
  }
  if (target.worktreePolicy.mode === 'forced-on') {
    return { status: 'failed', error: quickSessionBareRepoError() }
  }
  if (target.worktree && !target.needsFetch) {
    return {
      status: 'ready',
      workspaceId: target.worktree.id,
      executionHostId: target.executionHostId
    }
  }
  const fetched = await fetchWorktrees(target.repo.id, {
    requireAuthoritative: true,
    executionHostId: target.executionHostId
  })
  if (isCancelled()) {
    return { status: 'cancelled' }
  }
  const freshState = getState()
  const refreshed = resolveQuickSessionTarget({
    isProjectGroupTarget: false,
    selectedProjectGroup: null,
    selectedRepo: target.repo,
    executionHostId: target.executionHostId,
    worktreesByRepo: selectWorktreesByRepo(freshState),
    detectedWorktreesByRepo: selectDetectedWorktreesByRepo(freshState)
  })
  if (refreshed.kind === 'git-default-checkout' && refreshed.worktreePolicy.mode === 'forced-on') {
    return { status: 'failed', error: quickSessionBareRepoError() }
  }
  if (
    (refreshed.kind === 'git-default-checkout' || refreshed.kind === 'folder-repo') &&
    refreshed.worktree
  ) {
    return {
      status: 'ready',
      workspaceId: refreshed.worktree.id,
      executionHostId: refreshed.executionHostId
    }
  }
  if (target.worktree && fetched) {
    return {
      status: 'ready',
      workspaceId: target.worktree.id,
      executionHostId: target.executionHostId
    }
  }
  return {
    status: 'failed',
    error: createQuickSessionError(
      translate(
        'components.sessions.composer.checkoutNotFoundError',
        'Could not locate the main checkout for this project. Enable Use worktree or retry.'
      )
    )
  }
}

export function recordLaunchedQuickSessionActivity(args: {
  getState: () => QuickSessionCheckoutStoreSlice
  noteSessionUserActivity: (paneKey: string, at?: number) => void
  workspaceId: string
  outcome: Exclude<AgentTabLaunchOutcome, null | { refused: unknown }>
}): void {
  const { getState, noteSessionUserActivity, workspaceId, outcome } = args
  const state = getState()
  if (outcome.surface.kind === 'local-chat') {
    const surfaceTabId = outcome.surface.tabId
    const tab = (state.unifiedTabsByWorktree[workspaceId] ?? []).find(
      (candidate) => candidate.id === surfaceTabId
    )
    if (tab?.contentType === 'agent-session') {
      noteSessionUserActivity(chatPaneKey(tab.entityId))
    }
  } else if (outcome.surface.kind === 'local-terminal') {
    const surfaceTabId = outcome.surface.tabId
    const tab = (state.tabsByWorktree[workspaceId] ?? []).find(
      (candidate) => candidate.id === surfaceTabId
    )
    const layout = state.terminalLayoutsByTabId[surfaceTabId]
    const leafIds = layout?.root ? collectLeafIds(layout.root) : []
    const leafId = tab
      ? (resolveLaunchAgentLeafId(tab, layout, leafIds) ?? layout?.activeLeafId ?? null)
      : (layout?.activeLeafId ?? null)
    if (leafId) {
      noteSessionUserActivity(makePaneKey(surfaceTabId, leafId))
    }
  }
  if (outcome.structuredSettlement) {
    void outcome.structuredSettlement
      .then((settlement) => {
        if (
          (settlement.kind === 'structured' || settlement.kind === 'visibility-unknown') &&
          settlement.sessionId
        ) {
          noteSessionUserActivity(chatPaneKey(settlement.sessionId))
        }
      })
      .catch(() => {})
  }
}
