import type {
  AgentStatusEntry,
  AgentStatusOrchestrationContext,
  AgentType
} from '../../../../../shared/agent-status/contracts/agent-status-types'
import type { AgentListStatus } from '../../../../../shared/agent-status/presentation/agent-list-status'
import type { Bot } from '../../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { MigrationUnsupportedPtyEntry } from '../../../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { SleepingAgentSessionRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { StructuredChatSleptAtByPaneKey } from '@/store/slices/agent-status/structured-sessions/structured-chat-slept-at'
import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import type { Translate } from '@/i18n/use-translate'
import type { ActivityLiveAgentState } from '../../activity/threads/activity-thread-types'

export type GlobalSessionKind = 'agent-session' | 'terminal'

export type GlobalSessionSection = 'active' | 'completed'

export type GlobalSessionTimestampInputs = {
  entry: AgentStatusEntry | null
  tab: Pick<TerminalTab, 'createdAt'>
  localLastSentAt?: number
  hostLastMessageAt?: number
}

export type GlobalSessionItem = {
  paneKey: string
  kind: GlobalSessionKind
  sessionId: string | null
  tabId: string
  leafId: string | null
  worktreeId: string
  worktree: Worktree
  repo: Repo | null
  executionHostId: ExecutionHostId | undefined
  tab: TerminalTab
  agentType: AgentType
  title: string
  preview: string
  status: AgentListStatus
  liveState: ActivityLiveAgentState | null
  needsAttention: boolean
  unread: boolean
  sleeping: boolean
  entry: AgentStatusEntry | null
  migrationUnsupportedPtyId: string | undefined
  isChildAgent: boolean
  isBotSession: boolean
  bot: Bot | null
  createdAt: number
  sortAt: number
  reopenActivityAt: number
  completedAt: number | null
  isCompleted: boolean
}

export type GlobalSessionCompletionTarget = Pick<
  GlobalSessionItem,
  'paneKey' | 'title' | 'reopenActivityAt'
>

export type GlobalSessionsProjection = {
  /** All open sessions before view filters (child/bot/search), sorted newest first. */
  allSessions: GlobalSessionItem[]
  /** Visible sessions not currently marked completed, sorted newest first. */
  activeSessions: GlobalSessionItem[]
  /** Visible sessions currently marked completed, sorted newest first. */
  completedSessions: GlobalSessionItem[]
}

export type BuildGlobalSessionsArgs = {
  agentStatusByPaneKey: ReadonlyMap<string, AgentStatusEntry>
  runtimeAgentOrchestrationByPaneKey?: Readonly<Record<string, AgentStatusOrchestrationContext>>
  migrationUnsupportedByPtyId?: Readonly<Record<string, MigrationUnsupportedPtyEntry>>
  tabsByWorktree: Readonly<Record<string, readonly TerminalTab[]>>
  terminalLayoutsByTabId?: Readonly<Record<string, TerminalLayoutSnapshot>>
  ptyIdsByTabId?: Record<string, string[]>
  unifiedTabsByWorktree?: Record<string, Tab[]>
  structuredChatSleptAtByPaneKey?: StructuredChatSleptAtByPaneKey
  sleepingAgentSessionsByPaneKey?: Readonly<Record<string, SleepingAgentSessionRecord>>
  chatNames?: StructuredChatTabNames
  repos?: readonly Repo[]
  repoMap?: ReadonlyMap<string, Repo>
  worktreeMap?: ReadonlyMap<string, Worktree>
  resolveWorktree?: (worktreeId: string, executionHostId?: ExecutionHostId) => Worktree | undefined
  resolveBotForWorkspace?: (worktree: Pick<Worktree, 'id' | 'hostId'>) => Bot | null
  acknowledgedAgentsByPaneKey?: Record<string, number>
  manuallyUnreadTurnsByPaneKey?: Record<string, number>
  sessionCompletedAtByPaneKey?: Record<string, number>
  lastSessionUserActivityAtByPaneKey?: Readonly<Record<string, number>>
  hostLastMessageAtByPaneKey?: Readonly<Record<string, number>>
  /** Accepted for caller symmetry; Global Sessions intentionally ignores notification clear cutoffs. */
  activityClearedAtByPaneKey?: Readonly<Record<string, number>>
  generatedTitlesEnabled?: boolean
  showChildAgents?: boolean
  showBotSessions?: boolean
  selectedPaneKey?: string | null
  query?: string
  now?: number
  t?: Translate
}
