import type { AgentType } from '../../../../src/shared/agent-status/contracts/agent-status-types'
import type { AgentListStatus } from '../../../../src/shared/agent-status/presentation/agent-list-status'
import type { ExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import type { HomeAgentBot } from '../../worktree/catalog/home-worktree-info'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

export const HOME_SESSION_UNDO_TTL_MS = 5_000

export type HomeGlobalSessionKind = 'agent-session' | 'terminal'

export type HomeActivityMarkTier = 'host-v2' | 'parent-desktop-proxy' | 'local-only'

/** Stable key identifying one host or relayed child target across paired desktops. */
export function homeSessionTargetKey(hostId: string, executionHostId: ExecutionHostId): string {
  return `${hostId}|${executionHostId}`
}

/** Globally unique session key across all paired hosts and relayed children. */
export function homeGlobalSessionKey(targetKey: string, paneKey: string): string {
  return `${targetKey}::${paneKey}`
}

export type HomeSessionTarget = Readonly<{
  targetKey: string
  /** Paired host profile id (navigation / device-store partition). */
  hostId: string
  executionHostId: ExecutionHostId
  hostLabel: string
  parentHostLabel?: string
  installationId?: string
  isRelayed: boolean
  connected: boolean
  /** Direct paired client or executionHost-scoped client for a relayed child. */
  client: RpcClient | null
  /** For a relayed child, its parent paired desktop's direct client. */
  parentClient?: RpcClient | null
}>

export type HomeSessionHostOption = Readonly<{
  targetKey: string
  hostId: string
  executionHostId: ExecutionHostId
  label: string
  parentHostLabel?: string
  isRelayed: boolean
  connected: boolean
  stale: boolean
  sessionCount: number
  activeCount: number
  needsAttentionCount: number
}>

export type HomeGlobalSessionItem = Readonly<{
  key: string
  paneKey: string
  targetKey: string
  hostId: string
  executionHostId: ExecutionHostId
  hostLabel: string
  parentHostLabel?: string
  isRelayed: boolean
  kind: HomeGlobalSessionKind
  sessionId: string | null
  tabId: string
  leafId: string | null
  worktreeId: string
  worktreeDisplayName: string
  repo: string
  branch: string
  isMainWorktree: boolean
  isFolderWorkspace: boolean
  worktreeSubLabel: string | null
  agentType: AgentType
  title: string
  preview: string
  forked: boolean
  status: AgentListStatus
  needsAttention: boolean
  unread: boolean
  sleeping: boolean
  /** True on cold start or disconnect before the target's first live frame arrives. */
  stale: boolean
  offline: boolean
  isChildAgent: boolean
  isBotSession: boolean
  bot: HomeAgentBot | null
  parentPaneKey: string | null
  createdAt: number
  sortAt: number
  reopenActivityAt: number
  completedAt: number | null
  isCompleted: boolean
}>

export type HomeGlobalSessionFilters = Readonly<{
  /** Null or 'all' includes all hosts; otherwise matches targetKey or hostId. */
  hostTargetKey?: string | null
  query?: string
  showChildAgents?: boolean
  showBotSessions?: boolean
  unreadOnly?: boolean
  selectedSessionKey?: string | null
}>

export type HomeGlobalSessionsProjection = Readonly<{
  allSessions: readonly HomeGlobalSessionItem[]
  activeSessions: readonly HomeGlobalSessionItem[]
  completedSessions: readonly HomeGlobalSessionItem[]
  hostOptions: readonly HomeSessionHostOption[]
  activeCount: number
  completedCount: number
  needsAttentionCount: number
  unreadCount: number
}>

export type HomeSessionCompletionTarget = Pick<
  HomeGlobalSessionItem,
  'key' | 'paneKey' | 'targetKey' | 'hostId' | 'executionHostId' | 'title' | 'reopenActivityAt'
>

export type HomeSessionCompletionUndoBatch = Readonly<{
  generation: number
  createdAt: number
  expiresAt: number
  targetsByKey: Readonly<Record<string, HomeSessionCompletionTarget>>
  stampedAtByKey: Readonly<Record<string, number>>
  previousAtByKey: Readonly<Record<string, number | null>>
}>

/** Slim persisted session snapshot kept in processDeviceStore() for cold-start and offline display. */
export type CachedHomeSessionSnapshot = Readonly<{
  paneKey: string
  hostId: string
  executionHostId: ExecutionHostId
  hostLabel: string
  parentHostLabel?: string
  isRelayed: boolean
  kind: HomeGlobalSessionKind
  sessionId: string | null
  tabId: string
  leafId: string | null
  worktreeId: string
  worktreeDisplayName: string
  repo: string
  branch: string
  isMainWorktree: boolean
  isFolderWorkspace: boolean
  agentType: AgentType
  title: string
  preview: string
  forked: boolean
  sleeping: boolean
  isChildAgent: boolean
  isBotSession: boolean
  bot: HomeAgentBot | null
  parentPaneKey: string | null
  createdAt: number
  sortAt: number
  reopenActivityAt: number
  completedAt: number | null
}>
