import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { activateStructuredAgentSessionTab } from '@/lib/agent-session/structured-agent-session-tab-activation'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { jumpToWorktreeFromSidebar } from '@/lib/workspace/activation/worktree-jump-navigation'
import { activateTabAndFocusPane } from '@/lib/workspace/tabs/activate-tab-and-focus-pane'
import { createWorkspaceTabCloseCommands } from '@/lib/workspace/tabs/close/workspace-tab-close-commands'
import { closeTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-actions'
import { revealFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/floating-workspace-panel-reveal'
import { isBotChatTab } from '@/components/bots/bot-workspace'
import { canShowRightSidebarForView } from '@/components/right-sidebar/visibility/right-sidebar-visibility'
import { returnToTerminalView } from '@/components/app-rail/app-rail-navigation'
import type { ComposerModalData } from '@/components/new-workspace/composer/composer-modal-data'
import {
  getSettingsFocusedExecutionHostId,
  getWorktreeExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import { parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import type { GlobalSessionItem } from '../projection/global-session-types'

type SessionWorkspaceCatalog = Pick<
  AppState,
  'worktreesByRepo' | 'detectedWorktreesByRepo' | 'folderWorkspaces' | 'floatingWorkspacePath'
> & { defaultHostId: ExecutionHostId }

function resolveSessionHostId(
  session: Pick<GlobalSessionItem, 'worktree' | 'repo' | 'executionHostId'>,
  defaultHostId: ExecutionHostId
): ExecutionHostId {
  return (
    session.executionHostId ??
    getWorktreeExecutionHostId(session.worktree, session.repo ?? undefined, defaultHostId)
  )
}

function readSessionWorkspaceCatalog(): SessionWorkspaceCatalog {
  const state = useAppStore.getState()
  return {
    worktreesByRepo: selectWorktreesByRepo(state),
    detectedWorktreesByRepo: selectDetectedWorktreesByRepo(state),
    folderWorkspaces: selectFolderWorkspaces(state),
    floatingWorkspacePath: state.floatingWorkspacePath,
    defaultHostId: getSettingsFocusedExecutionHostId(state.settings)
  }
}

export function hasGlobalSessionWorkspace(
  session: Pick<GlobalSessionItem, 'worktree' | 'repo' | 'executionHostId'>,
  catalog: SessionWorkspaceCatalog = readSessionWorkspaceCatalog()
): boolean {
  return Boolean(
    findKnownWorktreeById(
      catalog,
      session.worktree.id,
      resolveSessionHostId(session, catalog.defaultHostId)
    )
  )
}

/** Activate and focus a global session without leaving the Sessions sidebar view or clearing workspace filters. */
export function openGlobalSession(session: GlobalSessionItem): void {
  const isFloatingTerminal = session.worktree.id === FLOATING_TERMINAL_WORKTREE_ID
  const executionHostId = resolveSessionHostId(
    session,
    getSettingsFocusedExecutionHostId(useAppStore.getState().settings)
  )
  if (
    !isFloatingTerminal &&
    activateAndRevealWorkspace(session.worktree.id, {
      executionHostId,
      revealInSidebar: false,
      clearSidebarFilters: false
    }) === false
  ) {
    return
  }
  if (
    session.kind === 'agent-session' &&
    activateStructuredAgentSessionTab({
      worktreeId: session.worktree.id,
      tabId: session.tabId,
      flashPane: true
    })
  ) {
    if (isFloatingTerminal) {
      revealFloatingWorkspacePanel(useAppStore.getState())
    }
    return
  }
  const activated = useAppStore.getState()
  const liveTabs = activated.tabsByWorktree[session.worktree.id] ?? []
  if (!liveTabs.some((tab) => tab.id === session.tabId)) {
    return
  }
  if (isFloatingTerminal) {
    revealFloatingWorkspacePanel(activated)
  }
  activated.setActiveTabType('terminal', session.worktree.id)
  const parsed = parsePaneKey(session.paneKey)
  activateTabAndFocusPane(
    session.tabId,
    parsed && parsed.tabId === session.tabId ? parsed.leafId : session.leafId,
    { flashFocusedPane: true, scrollToBottomIfOutputSinceLastView: true }
  )
}

/** Switch to Workspaces view and reveal the session's workspace. */
export function jumpToGlobalSessionWorkspace(session: GlobalSessionItem): void {
  const catalog = readSessionWorkspaceCatalog()
  if (!hasGlobalSessionWorkspace(session, catalog)) {
    return
  }
  useAppStore.getState().acknowledgeAgents([session.paneKey], undefined, 'explicit')
  jumpToWorktreeFromSidebar(session.worktree.id, {
    executionHostId: resolveSessionHostId(session, catalog.defaultHostId)
  })
}

export function markGlobalSessionsRead(
  sessions: readonly Pick<GlobalSessionItem, 'paneKey'>[]
): void {
  const paneKeys = sessions.map((session) => session.paneKey).filter(Boolean)
  if (paneKeys.length > 0) {
    useAppStore.getState().acknowledgeAgents(paneKeys, undefined, 'explicit')
  }
}

export function markGlobalSessionsUnread(
  sessions: readonly Pick<GlobalSessionItem, 'paneKey'>[]
): void {
  const paneKeys = sessions.map((session) => session.paneKey).filter(Boolean)
  if (paneKeys.length > 0) {
    useAppStore.getState().unacknowledgeAgents(paneKeys)
  }
}

export function canCloseGlobalSessionTab(
  session: Pick<GlobalSessionItem, 'kind' | 'worktreeId' | 'tabId' | 'sessionId'>,
  state: Pick<AppState, 'unifiedTabsByWorktree' | 'tabsByWorktree'> = useAppStore.getState()
): boolean {
  if (session.kind === 'agent-session') {
    const tab = (state.unifiedTabsByWorktree[session.worktreeId] ?? []).find(
      (candidate) =>
        candidate.id === session.tabId ||
        (session.sessionId !== null &&
          candidate.contentType === 'agent-session' &&
          candidate.entityId === session.sessionId)
    )
    if (!tab) {
      return false
    }
    return !isBotChatTab(tab, useAppStore.getState())
  }
  return (state.tabsByWorktree[session.worktreeId] ?? []).some((tab) => tab.id === session.tabId)
}

export function closeGlobalSessionTab(
  session: Pick<GlobalSessionItem, 'kind' | 'worktreeId' | 'tabId' | 'sessionId'>
): void {
  const state = useAppStore.getState()
  if (session.kind === 'agent-session') {
    const groupTabs = state.unifiedTabsByWorktree[session.worktreeId] ?? []
    const target = groupTabs.find(
      (candidate) =>
        candidate.id === session.tabId ||
        (session.sessionId !== null &&
          candidate.contentType === 'agent-session' &&
          candidate.entityId === session.sessionId)
    )
    if (!target) {
      return
    }
    createWorkspaceTabCloseCommands({
      worktreeId: session.worktreeId,
      groupTabs
    }).closeItem(target.id)
    return
  }
  closeTerminalTab(session.tabId, { reason: 'user' })
}

/** Open the cross-project AI Vault history panel in the right sidebar. */
export function openGlobalSessionHistory(): void {
  const state = useAppStore.getState()
  if (!canShowRightSidebarForView(state.activeView)) {
    returnToTerminalView(useAppStore)
  }
  useAppStore.getState().showAiVaultSearch()
}

/** Entry point for creating a new session from the Sessions panel; Phase 3 wires mode='session' inside NewWorkspaceComposerModal. */
export function openNewSessionComposer(): void {
  const modalData: ComposerModalData = {
    mode: 'session',
    initialUseWorktree: false,
    telemetrySource: 'sidebar'
  }
  useAppStore.getState().openModal('new-workspace-composer', modalData)
}
