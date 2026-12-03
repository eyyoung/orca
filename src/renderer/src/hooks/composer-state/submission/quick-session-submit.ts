import {
  agentPickerFreshLaunchInputs,
  type AgentPickerDraft,
  type AgentPickerEntry,
  type AgentPickerSurface
} from '../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { captureNativeChatComposerFocusIntent } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { createNewTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-create'
import { translate } from '@/i18n/i18n'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import type { AgentTabLaunchOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-host-agents'
import type { LaunchAgentInNewTabArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'
import type { AgentLaunchChoice } from '@/lib/agent-session/launch/routing/agent-menu-selection'
import { activateAndRevealWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import type {
  WorkspaceActivationOutcome,
  WorkspaceRevealOptions
} from '@/lib/workspace/activation/worktree-activation-outcome'
import type { WorkspaceCreateErrorDisplay } from '@/lib/workspace/creation/workspace-create-error-format'
import { useAppStore } from '@/store/index'
import {
  recordLaunchedQuickSessionActivity,
  resolveQuickSessionLaunchWorkspace,
  type QuickSessionCheckoutStoreSlice
} from './quick-session-checkout-fetch'
import { resolveQuickSessionRememberedProjectId } from './quick-session-default-project'
import {
  createQuickSessionError,
  quickSessionActivationRefusalError,
  quickSessionOfflineHostError
} from './quick-session-submit-errors'
import type { QuickSessionTargetResolution } from './quick-session-target-resolution'

export const QUICK_SESSION_ACTIVATION_OPTIONS = {
  providesInitialSurface: true as const,
  revealInSidebar: false as const,
  clearSidebarFilters: false as const,
  showWorkspaceList: false as const
}

export type QuickSessionSubmitInput = {
  target: QuickSessionTargetResolution
  quickAgent: TuiAgent | null
  quickAgentSurface?: AgentPickerSurface
  launchChoice?: AgentLaunchChoice
  pickerDraft?: AgentPickerDraft
  pickerEntry?: AgentPickerEntry
  isSubmissionCancelled?: () => boolean
  submitFolderTarget?: () => Promise<void>
}

export type QuickSessionSubmitOutcome =
  | { status: 'launched'; workspaceId: string; focusTerminalTabId: string | null }
  | { status: 'delegated-folder-create' }
  | { status: 'cancelled' }
  | { status: 'failed'; error: WorkspaceCreateErrorDisplay }

export type QuickSessionSubmitDeps = {
  getState: () => QuickSessionCheckoutStoreSlice
  fetchWorktrees: (
    repoId: string,
    opts?: { requireAuthoritative?: boolean; executionHostId?: ExecutionHostId }
  ) => Promise<boolean>
  activateWorkspace: (
    workspaceId: string,
    opts?: WorkspaceRevealOptions
  ) => WorkspaceActivationOutcome
  launchAgentInNewTab: (
    args: LaunchAgentInNewTabArgs,
    notifyFailure?: boolean
  ) => AgentTabLaunchOutcome
  createBlankTerminalTab: (workspaceId: string) => Promise<boolean>
  captureFocusIntent: typeof captureNativeChatComposerFocusIntent
  setLastQuickSessionProjectId: (projectId: string | null) => void
  noteSessionUserActivity: (paneKey: string, at?: number) => void
}

function defaultQuickSessionSubmitDeps(): QuickSessionSubmitDeps {
  return {
    getState: () => useAppStore.getState(),
    fetchWorktrees: (repoId, opts) => useAppStore.getState().fetchWorktrees(repoId, opts),
    activateWorkspace: activateAndRevealWorkspaceWithOutcome,
    launchAgentInNewTab: launchAgentInNewTabWithOutcome,
    createBlankTerminalTab: (workspaceId) =>
      new Promise<boolean>((resolve) => {
        createNewTerminalTab(workspaceId, undefined, { onSettled: resolve })
      }),
    captureFocusIntent: captureNativeChatComposerFocusIntent,
    setLastQuickSessionProjectId: (projectId) =>
      useAppStore.getState().setLastQuickSessionProjectId(projectId),
    noteSessionUserActivity: (paneKey, at) =>
      useAppStore.getState().noteSessionUserActivity(paneKey, at)
  }
}

export async function submitQuickSession(
  input: QuickSessionSubmitInput,
  deps: QuickSessionSubmitDeps = defaultQuickSessionSubmitDeps()
): Promise<QuickSessionSubmitOutcome> {
  const isCancelled = input.isSubmissionCancelled ?? (() => false)
  const { target } = input
  if (target.kind === 'no-project') {
    return {
      status: 'failed',
      error: createQuickSessionError(
        translate(
          'components.sessions.composer.selectProjectError',
          'Choose a project before starting a session.'
        )
      )
    }
  }
  if (target.hostOffline) {
    return { status: 'failed', error: quickSessionOfflineHostError(target.hostOffline) }
  }
  if (target.kind === 'project-group-create-folder') {
    if (!input.submitFolderTarget) {
      return {
        status: 'failed',
        error: createQuickSessionError(
          translate(
            'components.sessions.composer.folderCreateUnavailableError',
            'Could not create a folder workspace for this project group.'
          )
        )
      }
    }
    await input.submitFolderTarget()
    return { status: 'delegated-folder-create' }
  }

  const resolved = await resolveQuickSessionLaunchWorkspace({
    target,
    getState: deps.getState,
    fetchWorktrees: deps.fetchWorktrees,
    isCancelled
  })
  if (resolved.status !== 'ready') {
    return resolved
  }
  const { workspaceId, executionHostId } = resolved
  const rememberedProjectId = resolveQuickSessionRememberedProjectId(
    target.kind === 'project-group-existing-folder'
      ? { isProjectGroupTarget: true, projectGroupId: target.projectGroup.id }
      : { isProjectGroupTarget: false, repoId: target.repo.id }
  )

  if (input.quickAgent === null) {
    const activation = deps.activateWorkspace(workspaceId, {
      executionHostId,
      ...QUICK_SESSION_ACTIVATION_OPTIONS
    })
    if ('refused' in activation) {
      return { status: 'failed', error: quickSessionActivationRefusalError(activation) }
    }
    const started = await deps.createBlankTerminalTab(workspaceId)
    if (isCancelled()) {
      return { status: 'cancelled' }
    }
    if (!started) {
      return {
        status: 'failed',
        error: createQuickSessionError(
          translate(
            'components.sessions.composer.blankTerminalFailedError',
            'Could not open a terminal tab in this project.'
          )
        )
      }
    }
    if (rememberedProjectId) {
      deps.setLastQuickSessionProjectId(rememberedProjectId)
    }
    const latest = deps.getState()
    const focusTerminalTabId =
      latest.activeTabId &&
      (latest.tabsByWorktree[workspaceId] ?? []).some((tab) => tab.id === latest.activeTabId)
        ? latest.activeTabId
        : null
    return { status: 'launched', workspaceId, focusTerminalTabId }
  }

  const state = deps.getState()
  const groupId =
    state.activeGroupIdByWorktree[workspaceId] ?? state.groupsByWorktree[workspaceId]?.[0]?.id
  const requestedSurface: AgentPickerSurface | undefined =
    input.quickAgentSurface ??
    (input.launchChoice
      ? input.launchChoice.route === 'structured-native-chat'
        ? 'chat'
        : 'terminal'
      : undefined)
  const selectedExecutionHostId = input.launchChoice?.executionHostId ?? executionHostId
  const pickerInputs = input.pickerDraft
    ? agentPickerFreshLaunchInputs(
        input.pickerDraft,
        {
          surface: requestedSurface ?? input.pickerDraft.surface,
          executionHostId: selectedExecutionHostId
        },
        input.pickerEntry
      )
    : {}

  const activationHolder: { value: WorkspaceActivationOutcome | null } = { value: null }
  const launchOutcome = deps.launchAgentInNewTab({
    requestId: createNonSecureContextUuid(),
    focusIntent: deps.captureFocusIntent(),
    agent: input.quickAgent,
    worktreeId: workspaceId,
    workspaceExecutionHostId: executionHostId,
    ...(groupId ? { groupId } : {}),
    ...(requestedSurface ? { requestedSurface } : {}),
    selectedExecutionHostId,
    ...pickerInputs,
    launchSource: 'global_sessions_composer',
    beforeSurfaceOpen: () => {
      if (isCancelled()) {
        return false
      }
      activationHolder.value = deps.activateWorkspace(workspaceId, {
        executionHostId,
        ...QUICK_SESSION_ACTIVATION_OPTIONS
      })
      return !('refused' in activationHolder.value)
    }
  })

  if (activationHolder.value && 'refused' in activationHolder.value) {
    return { status: 'failed', error: quickSessionActivationRefusalError(activationHolder.value) }
  }
  if (!launchOutcome || 'refused' in launchOutcome) {
    const recovery =
      launchOutcome && 'refused' in launchOutcome ? launchOutcome.recovery : undefined
    return {
      status: 'failed',
      error: createQuickSessionError(
        recovery ??
          translate(
            'components.sessions.composer.agentLaunchFailedError',
            'Could not launch the selected agent. Check your agent setup and try again.'
          )
      )
    }
  }
  if (rememberedProjectId) {
    deps.setLastQuickSessionProjectId(rememberedProjectId)
  }
  recordLaunchedQuickSessionActivity({
    getState: deps.getState,
    noteSessionUserActivity: deps.noteSessionUserActivity,
    workspaceId,
    outcome: launchOutcome
  })
  return {
    status: 'launched',
    workspaceId,
    focusTerminalTabId:
      launchOutcome.surface.kind === 'local-terminal' ? launchOutcome.surface.tabId : null
  }
}
