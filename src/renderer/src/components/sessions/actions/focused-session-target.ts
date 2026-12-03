import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { getIndexedRepoMap } from '@/store/repos/repository-catalog-index'
import { getIndexedWorktreeMap } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { selectVisibleAgentOrchestration } from '@/runtime/agent-orchestration/visible-agent-orchestration'
import { getStructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-name-observation'
import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { readBots } from '@/lib/bot-catalog-snapshot'
import { getAgentStatusEpochNow } from '@/lib/agent-status/evidence/agent-status-epoch-clock'
import {
  getFocusedAgentPaneKeyForWorktree,
  type FocusedAgentRowHighlightState
} from '@/components/sidebar/workspace-card/activity/focused-agent-row-highlight'
import { selectRailPageHidesWorkspaceList } from '@/components/app-rail/app-rail-layout'
import {
  returnToTerminalView,
  type RailNavigationStore
} from '@/components/app-rail/app-rail-navigation'
import { isPaneSleepRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../../../shared/bot-types'
import {
  isTerminalLeafId,
  makePaneKey
} from '../../../../../shared/workspace-layout/stable-pane-id'
import { botOfWorkspace } from '../../activity/inbox/activity-inbox-bot-workspace'
import { buildGlobalSessions } from '../projection/build-global-sessions'
import type { GlobalSessionItem } from '../projection/global-session-types'
import { toggleSessionCompleted } from './session-completion-actions'

export type FocusedGlobalSessionState = FocusedAgentRowHighlightState &
  Pick<AppState, 'sleepingAgentSessionsByPaneKey'>

/**
 * Resolve the focused session's canonical paneKey for `worktreeId`.
 * Reuses `getFocusedAgentPaneKeyForWorktree` and falls back to open agent-session tabs,
 * sleeping sessions, and launch-agent terminals that have not reported a hook status yet.
 */
export function getFocusedGlobalSessionPaneKey(
  state: FocusedGlobalSessionState,
  worktreeId: string
): string | null {
  const trackedPaneKey = getFocusedAgentPaneKeyForWorktree(state, worktreeId)
  if (trackedPaneKey) {
    return trackedPaneKey
  }
  if (state.activeWorktreeId !== worktreeId) {
    return null
  }
  if (state.activeTabType === 'agent-session') {
    const activeTab = state.getActiveTab(worktreeId)
    return activeTab?.contentType === 'agent-session' ? chatPaneKey(activeTab.entityId) : null
  }
  if (state.activeTabType !== 'terminal' || !state.activeTabId) {
    return null
  }
  const activeTab = (state.tabsByWorktree[worktreeId] ?? []).find(
    (tab) => tab.id === state.activeTabId
  )
  if (!activeTab) {
    return null
  }
  const activeLeafId = state.terminalLayoutsByTabId[activeTab.id]?.activeLeafId
  if (!activeLeafId || !isTerminalLeafId(activeLeafId)) {
    return null
  }
  const paneKey = makePaneKey(activeTab.id, activeLeafId)
  const sleepRecord = state.sleepingAgentSessionsByPaneKey?.[paneKey]
  if (sleepRecord && isPaneSleepRecord(sleepRecord)) {
    return paneKey
  }
  if (
    activeTab.launchAgent !== undefined &&
    (activeTab.agentLaunchPane?.leafId === undefined ||
      activeTab.agentLaunchPane.leafId === activeLeafId)
  ) {
    return paneKey
  }
  return null
}

/** Resolve the full GlobalSessionItem for the currently focused session in `state`. */
export function resolveFocusedGlobalSession(
  state: AppState,
  options: {
    chatNames?: StructuredChatTabNames
    bots?: readonly Bot[]
    now?: number
  } = {}
): GlobalSessionItem | null {
  const worktreeId = state.activeWorktreeId
  if (!worktreeId) {
    return null
  }
  const paneKey = getFocusedGlobalSessionPaneKey(state, worktreeId)
  if (!paneKey) {
    return null
  }
  const bots = options.bots ?? readBots()
  const worktreesByRepo = selectWorktreesByRepo(state)
  void selectFolderWorkspaces(state)
  void selectDetectedWorktreesByRepo(state)
  const { allSessions } = buildGlobalSessions({
    agentStatusByPaneKey: state.agentStatusByPaneKey,
    runtimeAgentOrchestrationByPaneKey: selectVisibleAgentOrchestration(state),
    migrationUnsupportedByPtyId: state.migrationUnsupportedByPtyId,
    tabsByWorktree: state.tabsByWorktree,
    terminalLayoutsByTabId: state.terminalLayoutsByTabId,
    ptyIdsByTabId: state.ptyIdsByTabId,
    unifiedTabsByWorktree: state.unifiedTabsByWorktree,
    structuredChatSleptAtByPaneKey: state.structuredChatSleptAtByPaneKey,
    sleepingAgentSessionsByPaneKey: state.sleepingAgentSessionsByPaneKey,
    chatNames: options.chatNames ?? getStructuredChatTabNames(),
    repos: state.repos,
    repoMap: getIndexedRepoMap(state.repos),
    worktreeMap: getIndexedWorktreeMap(worktreesByRepo),
    resolveWorktree: state.getKnownWorktreeById,
    resolveBotForWorkspace:
      bots.length > 0 ? (worktree) => botOfWorkspace(state, bots, worktree) : undefined,
    acknowledgedAgentsByPaneKey: state.acknowledgedAgentsByPaneKey,
    manuallyUnreadTurnsByPaneKey: state.manuallyUnreadTurnsByPaneKey,
    sessionCompletedAtByPaneKey: state.sessionCompletedAtByPaneKey,
    lastSessionUserActivityAtByPaneKey: state.lastSessionUserActivityAtByPaneKey,
    hostLastMessageAtByPaneKey: state.structuredChatLastMessageAtByPaneKey,
    generatedTitlesEnabled: state.settings?.tabAutoGenerateTitle === true,
    showChildAgents: true,
    showBotSessions: true,
    selectedPaneKey: paneKey,
    now: options.now ?? getAgentStatusEpochNow(state.agentStatusEpoch)
  })
  return allSessions.find((session) => session.paneKey === paneKey) ?? null
}

/** Toggle completion state for the currently focused session; returns false if no session is focused. */
export function toggleFocusedGlobalSessionCompleted(now: number = Date.now()): boolean {
  const session = resolveFocusedGlobalSession(useAppStore.getState(), { now })
  if (!session) {
    return false
  }
  return toggleSessionCompleted(session, now)
}

/** Toggle between Sessions and Workspaces in the left sidebar, expanding the sidebar if collapsed. */
export function toggleSidebarSessionsBody(store: RailNavigationStore = useAppStore): void {
  const state = store.getState()
  if (selectRailPageHidesWorkspaceList(state)) {
    returnToTerminalView(store)
    store.getState().setSidebarBody('sessions')
    if (!store.getState().sidebarOpen) {
      store.getState().setSidebarOpen(true)
    }
    return
  }
  const showingSessions = state.sidebarOpen && (state.sidebarBody ?? 'workspaces') === 'sessions'
  store.getState().setSidebarBody(showingSessions ? 'workspaces' : 'sessions')
  if (!store.getState().sidebarOpen) {
    store.getState().setSidebarOpen(true)
  }
}
