import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type {
  AgentPickerDraft,
  AgentPickerEntry,
  AgentPickerSurface
} from '../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import { buildExecutionHostRegistry } from '../../../../../shared/execution-host/execution-host-registry'
import type { ExecutionHostRegistryEntry } from '../../../../../shared/execution-host/execution-host-registry-entry'
import { getHostDisplayLabelOverrides } from '../../../../../shared/execution-host/host-setting-overrides'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { DetectedWorktreeListResult, Worktree } from '../../../../../shared/worktree/types'
import { focusTerminalTabSurface } from '@/components/terminal-pane/input/focus/focus-terminal-tab-surface'
import { resolveQuickSessionRememberedProjectId } from '@/hooks/composer-state/submission/quick-session-default-project'
import { submitQuickSession } from '@/hooks/composer-state/submission/quick-session-submit'
import {
  resolveEffectiveUseWorktree,
  resolveQuickSessionTarget
} from '@/hooks/composer-state/submission/quick-session-target-resolution'
import { useMountedRef } from '@/hooks/useMountedRef'
import type { AgentLaunchChoice } from '@/lib/agent-session/launch/routing/agent-menu-selection'
import type { WorkspaceCreateErrorDisplay } from '@/lib/workspace/creation/workspace-create-error-format'
import { useAppStore } from '@/store/index'
import { useRuntimeStatusByEnvironmentId } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import type { ComposerModalData } from './composer-modal-data'
import type { QuickSessionCardModeProps } from './NewSessionWorktreeToggleSection'
import type { NewWorkspaceComposerCardProps } from './new-workspace-composer-card-props'

const EMPTY_WORKTREES_BY_REPO: Readonly<Record<string, Worktree[]>> = Object.freeze({})
const EMPTY_DETECTED_BY_REPO: Readonly<Record<string, DetectedWorktreeListResult>> = Object.freeze(
  {}
)
const EMPTY_FOLDER_WORKSPACES: readonly FolderWorkspace[] = Object.freeze([])
const EMPTY_PROJECT_GROUPS: readonly ProjectGroup[] = Object.freeze([])
const EMPTY_HOSTS: readonly ExecutionHostRegistryEntry[] = Object.freeze([])
const EMPTY_WSL_STATUSES: Readonly<Record<string, { state?: string; distro?: string }>> =
  Object.freeze({})
const SPINNER_DELAY_MS = 200

async function runWithFinally(work: () => Promise<void>, onFinally: () => void): Promise<void> {
  try {
    await work()
  } finally {
    onFinally()
  }
}

export function useQuickSessionComposer(args: {
  modalData: ComposerModalData
  cardProps: Pick<
    NewWorkspaceComposerCardProps,
    | 'projectOptions'
    | 'selectedProjectId'
    | 'selectedRepo'
    | 'repoId'
    | 'selectedRepoExecutionHostId'
    | 'selectedEphemeralVmRecipeId'
    | 'selectedRepoRequiresConnection'
    | 'selectedRepoConnectionId'
    | 'creating'
  >
  formDisabled: boolean
  launchReady: boolean
  quickAgent: TuiAgent | null
  quickAgentSurface?: AgentPickerSurface
  launchChoice?: AgentLaunchChoice
  pickerDraft?: AgentPickerDraft
  pickerEntry?: AgentPickerEntry
  isSubmissionCancelled: () => boolean
  onClose: () => void
  submitFolderTarget: () => Promise<void>
}) {
  const isSessionMode = args.modalData.mode === 'session'
  const [useWorktreeChoice, setUseWorktreeChoice] = useState<boolean>(
    args.modalData.initialUseWorktree ?? false
  )
  const [submitting, setSubmitting] = useState(false)
  const [showSpinner, setShowSpinner] = useState(false)
  const [scopedError, setScopedError] = useState<{
    scopeKey: string
    error: WorkspaceCreateErrorDisplay
  } | null>(null)
  const mountedRef = useMountedRef()
  const spinnerTimerRef = useRef<number | null>(null)

  const clearSpinnerTimer = useCallback(() => {
    if (spinnerTimerRef.current !== null) {
      window.clearTimeout(spinnerTimerRef.current)
      spinnerTimerRef.current = null
    }
  }, [])
  useEffect(() => clearSpinnerTimer, [clearSpinnerTimer])

  const storeSnapshot = useAppStore(
    useShallow((s) =>
      isSessionMode
        ? {
            repos: s.repos,
            settings: s.settings,
            sshTargetLabels: s.sshTargetLabels,
            sshConnectionStates: s.sshConnectionStates,
            runtimeEnvironments: s.runtimeEnvironments,
            repoWorktrees: selectWorktreesByRepo(s),
            detectedRepoWorktrees: selectDetectedWorktreesByRepo(s),
            folders: selectFolderWorkspaces(s),
            projectGroups: s.projectGroups,
            wslHostStatuses: s.wslHostStatuses
          }
        : null
    )
  )
  const runtimeStatusByEnvironmentId = useRuntimeStatusByEnvironmentId()

  const hostOptions = useMemo(
    () =>
      storeSnapshot
        ? buildExecutionHostRegistry({
            repos: storeSnapshot.repos,
            settings: storeSnapshot.settings,
            hostSource: 'configured-only',
            sshTargetLabels: storeSnapshot.sshTargetLabels,
            sshConnectionStates: storeSnapshot.sshConnectionStates,
            runtimeEnvironments: storeSnapshot.runtimeEnvironments,
            runtimeStatusByEnvironmentId,
            hostLabelOverrides: getHostDisplayLabelOverrides(storeSnapshot.settings)
          })
        : EMPTY_HOSTS,
    [runtimeStatusByEnvironmentId, storeSnapshot]
  )

  const selectedProjectOption = args.cardProps.projectOptions?.find(
    (option) => option.id === args.cardProps.selectedProjectId
  )
  const isProjectGroupTarget = selectedProjectOption?.kind === 'project-group'
  const selectedProjectGroup =
    isProjectGroupTarget && storeSnapshot
      ? (storeSnapshot.projectGroups.find(
          (group) => group.id === selectedProjectOption.projectGroupId
        ) ?? null)
      : null

  const target = useMemo(
    () =>
      resolveQuickSessionTarget({
        isProjectGroupTarget,
        selectedProjectGroup,
        selectedRepo: args.cardProps.selectedRepo,
        executionHostId: args.cardProps.selectedRepoExecutionHostId ?? null,
        selectedEphemeralVmRecipeId: args.cardProps.selectedEphemeralVmRecipeId ?? null,
        selectedRepoRequiresConnection: args.cardProps.selectedRepoRequiresConnection,
        selectedRepoConnectionId: args.cardProps.selectedRepoConnectionId,
        hostOptions,
        wslHostStatuses: storeSnapshot?.wslHostStatuses ?? EMPTY_WSL_STATUSES,
        worktreesByRepo: storeSnapshot?.repoWorktrees ?? EMPTY_WORKTREES_BY_REPO,
        detectedWorktreesByRepo: storeSnapshot?.detectedRepoWorktrees ?? EMPTY_DETECTED_BY_REPO,
        folderWorkspaces: storeSnapshot?.folders ?? EMPTY_FOLDER_WORKSPACES,
        projectGroups: storeSnapshot?.projectGroups ?? EMPTY_PROJECT_GROUPS
      }),
    [
      args.cardProps.selectedEphemeralVmRecipeId,
      args.cardProps.selectedRepo,
      args.cardProps.selectedRepoConnectionId,
      args.cardProps.selectedRepoExecutionHostId,
      args.cardProps.selectedRepoRequiresConnection,
      hostOptions,
      isProjectGroupTarget,
      selectedProjectGroup,
      storeSnapshot
    ]
  )

  const effectiveUseWorktree = isSessionMode
    ? resolveEffectiveUseWorktree(target.worktreePolicy, useWorktreeChoice)
    : true

  const scopeKey = `${args.cardProps.selectedProjectId ?? ''}|${args.cardProps.selectedRepoExecutionHostId ?? ''}|${args.quickAgent ?? 'blank'}|${effectiveUseWorktree ? '1' : '0'}`
  const sessionCreateError = scopedError?.scopeKey === scopeKey ? scopedError.error : null

  const rememberedProjectId = resolveQuickSessionRememberedProjectId({
    isProjectGroupTarget,
    projectGroupId: selectedProjectGroup?.id ?? null,
    repoId: args.cardProps.repoId
  })
  const rememberSessionProject = useCallback(() => {
    if (isSessionMode && rememberedProjectId) {
      useAppStore.getState().setLastQuickSessionProjectId(rememberedProjectId)
    }
  }, [isSessionMode, rememberedProjectId])

  const directSessionDisabled =
    submitting ||
    args.cardProps.creating ||
    !args.launchReady ||
    target.kind === 'no-project' ||
    target.hostOffline !== null ||
    (target.kind === 'project-group-create-folder' && args.formDisabled)
  const sessionCreateDisabled = isSessionMode
    ? effectiveUseWorktree
      ? args.formDisabled || !args.launchReady || submitting || target.hostOffline !== null
      : directSessionDisabled
    : args.formDisabled || !args.launchReady

  const submitDirectSession = useCallback(async (): Promise<void> => {
    if (directSessionDisabled) {
      return
    }
    setScopedError(null)
    setSubmitting(true)
    clearSpinnerTimer()
    spinnerTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setShowSpinner(true)
      }
    }, SPINNER_DELAY_MS)
    await runWithFinally(
      async () => {
        const outcome = await submitQuickSession({
          target,
          quickAgent: args.quickAgent,
          quickAgentSurface: args.quickAgentSurface,
          launchChoice: args.launchChoice,
          pickerDraft: args.pickerDraft,
          pickerEntry: args.pickerEntry,
          isSubmissionCancelled: args.isSubmissionCancelled,
          submitFolderTarget: args.submitFolderTarget
        })
        if (args.isSubmissionCancelled() || outcome.status === 'cancelled') {
          return
        }
        if (outcome.status === 'failed') {
          if (mountedRef.current) {
            setScopedError({ scopeKey, error: outcome.error })
          }
          return
        }
        if (outcome.status === 'launched') {
          args.onClose()
          if (outcome.focusTerminalTabId) {
            const tabId = outcome.focusTerminalTabId
            requestAnimationFrame(() => focusTerminalTabSurface(tabId))
          }
        }
      },
      () => {
        clearSpinnerTimer()
        if (mountedRef.current) {
          setSubmitting(false)
          setShowSpinner(false)
        }
      }
    )
  }, [args, clearSpinnerTimer, directSessionDisabled, mountedRef, scopeKey, target])

  const sessionCardMode: QuickSessionCardModeProps | undefined = isSessionMode
    ? {
        target,
        useWorktree: effectiveUseWorktree,
        onUseWorktreeChange: setUseWorktreeChoice
      }
    : undefined

  return {
    isSessionMode,
    effectiveUseWorktree,
    sessionCardMode,
    sessionCreateDisabled,
    sessionCreating: args.cardProps.creating || showSpinner,
    sessionCreateError,
    rememberSessionProject,
    submitDirectSession
  }
}
