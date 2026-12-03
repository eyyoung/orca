import {
  buildComposerRecoverySnapshot,
  hasComposerModalUnsavedDraft,
  type ComposerModalData
} from './composer-modal-data'
import { toast } from 'sonner'
import {
  formatWorkspaceCreateError,
  getWorkspaceCreateErrorToastMessage
} from '@/lib/workspace/creation/workspace-create-error-format'
import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  useManageHostsSettingsAction,
  useManageProjectsSettingsAction
} from '@/components/new-workspace/type-ahead/manage-settings-navigation'
import { useAppStore } from '@/store/index'
import {
  AgentSettingsDialog,
  DirectWorkItemSetupDialog,
  HostedAddRepoDialog
} from './composer-lazy-dialogs'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import NewWorkspaceComposerCard from '@/components/new-workspace/composer/NewWorkspaceComposerCard'
import { restoreAgentSettingsInvoker } from '@/components/agent/restore-agent-settings-invoker'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'
import { useComposerHostedAddProject } from '../project-selection/use-composer-hosted-add-project'
import { useComposerState } from '@/hooks/useComposerState'
import { quickWorkspacePickerInputs } from '@/lib/workspace/creation/quick-workspace-agent-selection'
import { shouldAllowComposerEnterSubmitTarget } from '@/lib/workspace/creation/new-workspace-enter-guard'
import { isScreenSubmitShortcut } from '@/lib/keyboard/screen-submit-shortcut'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { getWorkspaceComposerInitialFocusTarget } from '@/lib/workspace/creation/workspace-composer-initial-focus'
import '@/components/sidebar/workspace-creation/folder/folder-workspace-source-repos'
import { getFolderWorkspacePrimaryActionLabel } from '@/components/sidebar/workspace-creation/folder/folder-workspace-source-selection'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import {
  getQuickSessionInitialFocusTarget,
  resolveQuickSessionInitialTargets,
  shouldAllowQuickSessionPlainEnter
} from './quick-session-composer-bootstrap'
import { useComposerModalAgentSelection } from './use-composer-modal-agent-selection'
import { useQuickSessionComposer } from './use-quick-session-composer'

export default function NewWorkspaceComposerModal(): React.JSX.Element | null {
  const visible = useAppStore((s) => s.activeModal === 'new-workspace-composer')
  const modalData = useAppStore((s) => s.modalData as ComposerModalData | undefined)
  const closeModal = useAppStore((s) => s.closeModal)

  if (!visible) {
    return null
  }

  if (modalData?.directSetup) {
    return (
      <Suspense fallback={null}>
        <DirectWorkItemSetupDialog key={modalData.directSetup.id} request={modalData.directSetup} />
      </Suspense>
    )
  }

  return <ComposerModalBody modalData={modalData ?? {}} onClose={closeModal} />
}

function ComposerModalBody({
  modalData,
  onClose
}: {
  modalData: ComposerModalData
  onClose: () => void
}): React.JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null)
  const submitCancelledRef = useRef(false)
  const handleDismiss = useCallback(() => {
    submitCancelledRef.current = true
    onClose()
  }, [onClose])
  const isSubmissionCancelled = useCallback(() => submitCancelledRef.current, [])

  return (
    <Dialog open onOpenChange={(open) => !open && handleDismiss()}>
      <DialogContent
        ref={dialogRef}
        className="flex max-h-[calc(100vh-2rem)] flex-col overflow-hidden sm:max-w-lg"
        onEscapeKeyDown={(event) => {
          if (dialogRef.current?.querySelector('[data-sparse-preset-editor]')) {
            event.preventDefault()
          }
        }}
        onOpenAutoFocus={(event) => {
          // Override Radix’s first-tabbable close button with the primary composer control.
          event.preventDefault()
          const content = event.currentTarget as HTMLElement
          const focusTarget =
            modalData.mode === 'session'
              ? getQuickSessionInitialFocusTarget(content)
              : getWorkspaceComposerInitialFocusTarget(content)
          focusTarget?.focus({ preventScroll: true })
        }}
      >
        <QuickTabBody
          modalData={modalData}
          onClose={onClose}
          isSubmissionCancelled={isSubmissionCancelled}
          active
        />
      </DialogContent>
    </Dialog>
  )
}

function QuickTabBody({
  modalData,
  onClose,
  isSubmissionCancelled,
  active
}: {
  modalData: ComposerModalData
  onClose: () => void
  isSubmissionCancelled: () => boolean
  active: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((s) => s.settings)
  const [initialTargets] = useState(() => resolveQuickSessionInitialTargets(modalData))
  const rememberSessionProjectRef = useRef<() => void>(() => {})
  const handleCreated = useCallback(() => {
    rememberSessionProjectRef.current()
    onClose()
  }, [onClose])
  const {
    cardProps,
    composerRef,
    onComposerNodeChange,
    nameInputRef,
    submitQuick,
    createDisabled: formDisabled,
    selectAddedProjectRepo,
    selectAddedProjectGroup
  } = useComposerState({
    initialName: modalData.prefilledName ?? '',
    // Quick create ignores legacy prompt-prefill payloads.
    initialPrompt: '',
    initialNote: modalData.recovery?.note,
    initialLinkedWorkItem: modalData.linkedWorkItem ?? null,
    initialGitHubWorkItem: modalData.initialGitHubWorkItem ?? null,
    initialTaskSourceContext: modalData.taskSourceContext ?? null,
    initialWorkspaceTarget: initialTargets.initialWorkspaceTarget ?? null,
    initialRepoId: initialTargets.initialRepoId,
    initialEphemeralVmRecipeId: modalData.initialEphemeralVmRecipeId,
    initialProjectGroupId: initialTargets.initialProjectGroupId,
    initialWorkspaceStatus: modalData.initialWorkspaceStatus,
    initialParentWorktreeId: modalData.initialParentWorktreeId,
    ...(modalData.initialBaseBranch ? { initialBaseBranch: modalData.initialBaseBranch } : {}),
    persistDraft: false,
    onCreated: handleCreated,
    isSubmissionCancelled,
    ...(modalData.telemetrySource ? { telemetrySource: modalData.telemetrySource } : {}),
    enableIssueAutomation: modalData.enableIssueAutomation === true
  })
  // Layer agent settings over the composer so edits retain the typed workspace/repo selection.
  const [agentSettingsOpen, setAgentSettingsOpen] = useState(false)
  const agentSettingsMounted = useLatchedOpen(agentSettingsOpen)
  const agentSettingsInvoker = useRef<HTMLButtonElement | null>(null)
  const {
    observation,
    quickAgent,
    chipAgentIds,
    quickAgentPick,
    pickerDraft,
    quickAgentSurface,
    launchSelection,
    handleQuickAgentChange
  } = useComposerModalAgentSelection({ modalData, cardProps, settings, active })

  const submitWorktreeCreate = useCallback(async (): Promise<void> => {
    await submitQuick(quickAgent, {
      // Blank Terminal is the setup-only create: no agent, and no extra shell beside setup.
      setupOnly: quickAgent === null,
      launchChoice: launchSelection.choice,
      onLegacyPreparationFailure: (error) => {
        if (isSubmissionCancelled()) {
          return
        }
        const snapshot = buildComposerRecoverySnapshot({
          modalData,
          cardProps,
          quickAgent,
          quickAgentPick
        })
        toast.error(getWorkspaceCreateErrorToastMessage(formatWorkspaceCreateError(error)), {
          action: {
            label: translate('auto.lib.composerCreateHandoff.reopen', 'Reopen'),
            onClick: () => {
              if (!isSubmissionCancelled() && useAppStore.getState().activeModal === 'none') {
                useAppStore.getState().openModal('new-workspace-composer', snapshot)
              }
            }
          }
        })
      },
      ...quickWorkspacePickerInputs(
        pickerDraft,
        quickAgentPick.entry,
        launchSelection.choice?.executionHostId
      )
    })
  }, [
    quickAgent,
    launchSelection.choice,
    submitQuick,
    pickerDraft,
    quickAgentPick,
    isSubmissionCancelled,
    modalData,
    cardProps
  ])

  const quickSession = useQuickSessionComposer({
    modalData,
    cardProps,
    formDisabled,
    launchReady: launchSelection.ready,
    quickAgent,
    quickAgentSurface,
    launchChoice: launchSelection.choice,
    pickerDraft,
    pickerEntry: quickAgentPick.entry,
    isSubmissionCancelled,
    onClose,
    submitFolderTarget: submitWorktreeCreate
  })
  useEffect(() => {
    rememberSessionProjectRef.current = quickSession.rememberSessionProject
  }, [quickSession.rememberSessionProject])
  const createDisabled = quickSession.sessionCreateDisabled

  const handleCreate = useCallback(async (): Promise<void> => {
    if (createDisabled) {
      return
    }
    if (quickSession.isSessionMode && !quickSession.effectiveUseWorktree) {
      await quickSession.submitDirectSession()
      return
    }
    await submitWorktreeCreate()
  }, [createDisabled, quickSession, submitWorktreeCreate])
  const {
    addProjectOpen,
    addProjectMounted,
    nestedDialogCount,
    addProjectController,
    handleNestedDialogOpenChange,
    handleOpenAddProject,
    handleOpenAddProjectEntryRequest
  } = useComposerHostedAddProject({
    nameInputRef,
    selectAddedProjectRepo,
    selectAddedProjectGroup
  })
  const selectedProjectOption = cardProps.projectOptions.find(
    (option) => option.id === cardProps.selectedProjectId
  )
  const isFolderWorkspaceTarget = selectedProjectOption?.kind === 'project-group'
  const sessionPrimaryLabel = quickSession.effectiveUseWorktree
    ? t('components.sessions.composer.createWorktreeAndStart', 'Create worktree & start')
    : t('components.sessions.composer.startSession', 'Start session')
  const primaryActionLabel = quickSession.isSessionMode
    ? sessionPrimaryLabel
    : isFolderWorkspaceTarget
      ? getFolderWorkspacePrimaryActionLabel(t)
      : cardProps.selectedRepoIsGit
        ? t('auto.components.NewWorkspaceComposerModal.createWorktree', 'Create worktree')
        : t('auto.components.NewWorkspaceComposerModal.createWorkspace', 'Create workspace')
  const dialogTitle = quickSession.isSessionMode
    ? t('components.sessions.header.newSession', 'New session')
    : isFolderWorkspaceTarget
      ? t('auto.components.sidebar.FolderWorkspaceComposerDialog.title', 'Create Folder Workspace')
      : primaryActionLabel
  const compactSessionMode = quickSession.isSessionMode && !quickSession.effectiveUseWorktree

  // Let Radix own Escape for the topmost layer. This dialog auto-focuses input, so page-style blur-first handling swallowed its first Escape.
  const nestedDialogOpen = agentSettingsOpen || addProjectOpen || nestedDialogCount > 0
  useEffect(() => {
    if (!active || nestedDialogOpen) {
      // Nested dialogs own input; never submit the underlying composer through this capture handler.
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target
      const matchesSubmit = isScreenSubmitShortcut(event)
        ? target instanceof HTMLElement &&
          shouldAllowComposerEnterSubmitTarget(target, composerRef.current)
        : compactSessionMode &&
          shouldAllowQuickSessionPlainEnter(event, target, composerRef.current)
      if (!matchesSubmit) {
        return
      }
      if (createDisabled || composerRef.current?.hasAttribute('data-sparse-preset-editing')) {
        return
      }
      event.preventDefault()
      void handleCreate()
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [active, compactSessionMode, composerRef, createDisabled, handleCreate, nestedDialogOpen])

  const hasUnsavedDraft = hasComposerModalUnsavedDraft(cardProps, modalData, pickerDraft)
  const handleManageProjects = useManageProjectsSettingsAction(hasUnsavedDraft)
  const handleManageHosts = useManageHostsSettingsAction(hasUnsavedDraft)

  return (
    <>
      <DialogHeader className="gap-1">
        <DialogTitle>{dialogTitle}</DialogTitle>
        <DialogDescription className="sr-only">
          {quickSession.isSessionMode
            ? t(
                'components.sessions.composer.description',
                'Choose a project and agent to start a new session.'
              )
            : t(
                'components.newWorkspace.createDescription',
                'Choose the project and workspace name. Select an agent if you want to start one.'
              )}
        </DialogDescription>
      </DialogHeader>
      <NewWorkspaceComposerCard
        contextualTourSource={modalData.contextualTourSource}
        // Keep focus rings and the Advanced hover highlight inside the scroll padding.
        containerClassName="px-2"
        contentClassName="-mx-2 flex-1 overflow-y-auto px-2 pb-1 scrollbar-sleek"
        composerRef={composerRef}
        onComposerNodeChange={onComposerNodeChange}
        nameInputRef={nameInputRef}
        quickAgent={quickAgent}
        agentPickerDraft={pickerDraft}
        agentSetupDisabled={
          observation.model.state !== 'settled' ||
          observation.model.pickerContext?.executionHostId !== 'local'
        }
        onQuickAgentChange={handleQuickAgentChange}
        {...cardProps}
        showCreateMultiple={
          quickSession.isSessionMode
            ? quickSession.effectiveUseWorktree && cardProps.showCreateMultiple
            : cardProps.showCreateMultiple
        }
        creating={quickSession.sessionCreating}
        createError={quickSession.sessionCreateError ?? cardProps.createError}
        // Chips list offered agents, keeping a pick whose chat is still being learned.
        detectedAgentIds={chipAgentIds}
        createDisabled={createDisabled}
        agentSurfaceRows={
          cardProps.agentRows
            ? {
                model: observation.model,
                selection: launchSelection,
                surface: quickAgentSurface,
                contextKey: observation.contextKey,
                onPick: handleQuickAgentChange
              }
            : undefined
        }
        primaryActionLabel={primaryActionLabel}
        primaryButtonText={quickSession.isSessionMode ? sessionPrimaryLabel : undefined}
        sessionMode={quickSession.sessionCardMode}
        onOpenAgentSettings={(invoker) => {
          agentSettingsInvoker.current = invoker
          setAgentSettingsOpen(true)
        }}
        onCreate={() => void handleCreate()}
        onAddProjectOverride={handleOpenAddProject}
        onAddProjectEntryRequest={handleOpenAddProjectEntryRequest}
        onNestedDialogOpenChange={handleNestedDialogOpenChange}
        onManageProjects={handleManageProjects}
        onManageHosts={handleManageHosts}
      />
      {agentSettingsMounted ? (
        <Suspense fallback={null}>
          <AgentSettingsDialog
            open={agentSettingsOpen}
            onOpenChange={setAgentSettingsOpen}
            onCloseAutoFocus={(event) => {
              const invoker = agentSettingsInvoker.current
              agentSettingsInvoker.current = null
              restoreAgentSettingsInvoker(event, invoker)
            }}
          />
        </Suspense>
      ) : null}
      {addProjectMounted ? (
        <Suspense fallback={null}>
          <HostedAddRepoDialog hosted={addProjectController} />
        </Suspense>
      ) : null}
    </>
  )
}
