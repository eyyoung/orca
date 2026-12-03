import { findIndexedRepoOwnerForHost } from '@/lib/workspace/ownership/repo-owner-index'
import {
  getActivityThreadTaskTitle,
  getActivityThreadWorkspaceTitle
} from '@/lib/workspace/activity/activity-thread-display'
import {
  projectedStructuredChatTabSavedName,
  type StructuredChatTabNames
} from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { readWebChatMark } from '@/store/slices/agent-status/structured-sessions/chat-read-mark-aliases'
import { getRemoteRuntimePtyEnvironmentId } from '@/runtime/hosted-terminals/identity/remote-runtime-pty-owner'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { agentVerdictDisplayMark } from '../../../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import type { AgentListStatus } from '../../../../../shared/agent-status/presentation/agent-list-status'
import {
  getConnectionExecutionHostId,
  toRuntimeExecutionHostId,
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { parseAppSshPtyId } from '../../../../../shared/remote-runtime/ssh/ssh-pty-id'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { isTerminalLeafId } from '../../../../../shared/workspace-layout/stable-pane-id'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { ActivityTabHostIndex } from '../../activity/events/activity-event-builder-context'
import {
  activityLiveAgentState,
  isHistoricalActivityState
} from '../../activity/events/activity-event-state'
import { standaloneActivityWorktree } from '../../activity/events/activity-standalone-worktree'
import type { ActivityLiveAgentState } from '../../activity/threads/activity-thread-types'
import type {
  BuildGlobalSessionsArgs,
  GlobalSessionItem,
  GlobalSessionTimestampInputs
} from './global-session-types'

/** Sort timestamp (desc); intentionally excludes tab.lastFocusedAt and reconnect-restamped entry.updatedAt. */
export function computeSessionSortAt(s: GlobalSessionTimestampInputs): number {
  const statusAt = s.entry
    ? Math.max(
        s.entry.turnEndedAt ?? 0,
        s.entry.stateStartedAt ?? 0,
        s.entry.turnStartedAt ?? 0,
        s.entry.sessionBoundary ? 0 : (s.entry.evidenceObservedAt ?? 0)
      )
    : 0
  return Math.max(s.localLastSentAt ?? 0, s.hostLastMessageAt ?? 0, statusAt, s.tab.createdAt ?? 0)
}

/** Real conversation/status edge that warrants moving a completed session back to active. */
export function computeReopenActivityAt(s: GlobalSessionTimestampInputs): number {
  let agentEdgeAt = 0
  const e = s.entry
  if (e && !e.restoredUnconfirmed) {
    if (e.state === 'blocked' || e.state === 'waiting') {
      agentEdgeAt = e.stateStartedAt
    } else if (e.state === 'working') {
      agentEdgeAt = Math.max(e.turnStartedAt ?? 0, e.stateStartedAt)
    } else if (e.state === 'done' && e.sessionBoundary !== true) {
      agentEdgeAt = Math.max(e.turnEndedAt ?? 0, e.stateStartedAt)
    }
  }
  return Math.max(s.localLastSentAt ?? 0, s.hostLastMessageAt ?? 0, agentEdgeAt)
}

export function isSessionCompleted(
  s: GlobalSessionTimestampInputs,
  completedAt: number | undefined
): boolean {
  if (!completedAt || !Number.isFinite(completedAt) || completedAt <= 0) {
    return false
  }
  return computeReopenActivityAt(s) <= completedAt
}

export function compareGlobalSessions(a: GlobalSessionItem, b: GlobalSessionItem): number {
  if (b.sortAt !== a.sortAt) {
    return b.sortAt - a.sortAt
  }
  if (b.createdAt !== a.createdAt) {
    return b.createdAt - a.createdAt
  }
  return a.paneKey < b.paneKey ? -1 : a.paneKey > b.paneKey ? 1 : 0
}

export function terminalTabFromChatTab(tab: Tab, names: StructuredChatTabNames): TerminalTab {
  const savedName = projectedStructuredChatTabSavedName(tab, names)
  return {
    id: tab.id,
    ptyId: null,
    worktreeId: tab.worktreeId,
    title: savedName ?? tab.generatedLabel ?? tab.label,
    generatedTitle: tab.generatedLabel,
    aiVaultTitle: tab.aiVaultTitle,
    customTitle: savedName,
    color: tab.color,
    isPinned: tab.isPinned,
    viewMode: tab.viewMode,
    sortOrder: tab.sortOrder,
    createdAt: tab.createdAt
  }
}

export function resolveSessionExecutionHostId(args: {
  worktreeId: string
  tabId: string
  entry: AgentStatusEntry | null
  terminalPtyId: string | null | undefined
  explicitHostId?: ExecutionHostId
  tabHostIndex: ActivityTabHostIndex
}): ExecutionHostId | undefined {
  if (args.explicitHostId) {
    return args.explicitHostId
  }
  const tabHostId = args.tabHostIndex.get(args.worktreeId)?.get(args.tabId)
  if (tabHostId) {
    return tabHostId
  }
  const runtimeEnvironmentId = getRemoteRuntimePtyEnvironmentId(args.terminalPtyId ?? '')
  if (runtimeEnvironmentId) {
    return toRuntimeExecutionHostId(runtimeEnvironmentId)
  }
  if (args.entry?.connectionId !== undefined) {
    return getConnectionExecutionHostId(args.entry.connectionId)
  }
  const connectionId = parseAppSshPtyId(args.terminalPtyId ?? '')?.connectionId
  return connectionId ? toSshExecutionHostId(connectionId) : undefined
}

export function resolveSessionOwner(args: {
  buildArgs: BuildGlobalSessionsArgs
  worktreeId: string
  executionHostId: ExecutionHostId | undefined
  repoMap: ReadonlyMap<string, Repo>
  worktreeMap: ReadonlyMap<string, Worktree>
}): { worktree: Worktree; repo: Repo | null } {
  const { buildArgs, worktreeId, executionHostId, repoMap, worktreeMap } = args
  const worktree =
    buildArgs.resolveWorktree?.(worktreeId, executionHostId) ??
    worktreeMap.get(worktreeId) ??
    standaloneActivityWorktree(worktreeId, executionHostId, buildArgs.t)
  let repo =
    executionHostId && buildArgs.repos
      ? findIndexedRepoOwnerForHost(buildArgs.repos, worktree.repoId, executionHostId)
      : null
  if (!repo && worktree.runtimeOwnerEnvironmentId && buildArgs.repos) {
    repo = findIndexedRepoOwnerForHost(
      buildArgs.repos,
      worktree.repoId,
      toRuntimeExecutionHostId(worktree.runtimeOwnerEnvironmentId)
    )
  }
  return { worktree, repo: repo ?? repoMap.get(worktree.repoId) ?? null }
}

export function resolveSessionStatus(args: {
  entry: AgentStatusEntry | null
  migrationUnsupportedPtyId: string | undefined
  hasLivePty: boolean
  now: number
}): { status: AgentListStatus; liveState: ActivityLiveAgentState | null } {
  if (args.migrationUnsupportedPtyId !== undefined) {
    return { status: 'blocked', liveState: 'blocked' }
  }
  const { entry } = args
  if (!entry) {
    return { status: 'idle', liveState: null }
  }
  const liveState = activityLiveAgentState(entry, args.now, args.hasLivePty)
  const verdict = agentVerdictDisplayMark(entry)
  if (liveState !== null) {
    return { status: verdict === 'failed' ? 'failed' : liveState, liveState }
  }
  if (entry.state === 'done') {
    if (entry.sessionBoundary === true) {
      return { status: 'idle', liveState: null }
    }
    return { status: verdict ?? 'done', liveState: null }
  }
  if (entry.state === 'waiting' || entry.state === 'blocked') {
    return { status: entry.state, liveState: null }
  }
  return { status: 'idle', liveState: null }
}

export function resolveSessionUnread(
  args: BuildGlobalSessionsArgs,
  paneKey: string,
  entry: AgentStatusEntry | null,
  migrationUnsupportedPtyId: string | undefined
): boolean {
  if (migrationUnsupportedPtyId !== undefined) {
    const ack = readWebChatMark(args, 'acknowledgedAgentsByPaneKey', paneKey) ?? 0
    return entry ? ack < entry.stateStartedAt : true
  }
  if (!entry || entry.sessionBoundary === true) {
    return false
  }
  const manualUnreadTurn = readWebChatMark(args, 'manuallyUnreadTurnsByPaneKey', paneKey)
  if (manualUnreadTurn !== undefined && manualUnreadTurn === entry.stateStartedAt) {
    return true
  }
  if (!isHistoricalActivityState(entry.state)) {
    return false
  }
  const acknowledgedAt = readWebChatMark(args, 'acknowledgedAgentsByPaneKey', paneKey) ?? 0
  return acknowledgedAt < entry.stateStartedAt
}

export function resolveSessionTitle(args: {
  entry: AgentStatusEntry | null
  tab: TerminalTab
  worktree: Worktree
  generatedTitlesEnabled: boolean
}): string {
  if (args.entry) {
    return getActivityThreadTaskTitle({
      entry: args.entry,
      tab: args.tab,
      generatedTitlesEnabled: args.generatedTitlesEnabled
    })
  }
  const customTitle = args.tab.customTitle?.trim()
  if (customTitle) {
    return customTitle
  }
  const generatedTitle = args.generatedTitlesEnabled ? args.tab.generatedTitle?.trim() : ''
  if (generatedTitle) {
    return generatedTitle
  }
  const liveTabTitle = args.tab.title?.trim()
  const defaultTabTitle = args.tab.defaultTitle?.trim()
  if (liveTabTitle && liveTabTitle !== defaultTabTitle) {
    return liveTabTitle
  }
  return defaultTabTitle || liveTabTitle || getActivityThreadWorkspaceTitle(args.worktree)
}

export function resolveLaunchAgentLeafId(
  tab: TerminalTab,
  layout: TerminalLayoutSnapshot | undefined,
  leafIds: readonly string[]
): string | null {
  if (tab.agentLaunchPane?.leafId && isTerminalLeafId(tab.agentLaunchPane.leafId)) {
    return tab.agentLaunchPane.leafId
  }
  if (layout?.chatLeafId && isTerminalLeafId(layout.chatLeafId)) {
    return layout.chatLeafId
  }
  if (layout?.activeLeafId && isTerminalLeafId(layout.activeLeafId)) {
    return layout.activeLeafId
  }
  return leafIds.find(isTerminalLeafId) ?? null
}

export function matchesSessionSearchQuery(
  item: GlobalSessionItem,
  tokens: readonly string[]
): boolean {
  if (tokens.length === 0) {
    return true
  }
  const haystack = [
    item.title,
    item.preview,
    item.repo?.displayName ?? '',
    item.worktree.displayName ?? '',
    item.worktree.branch ?? '',
    item.agentType,
    item.bot?.name ?? ''
  ]
    .join('\n')
    .toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}
