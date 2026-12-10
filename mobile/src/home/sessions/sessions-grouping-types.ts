import type { ExecutionHostId } from '../../../../src/shared/execution-host/execution-host'
import type { MobileRelayHost } from '../../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { HostProfile } from '../../host-catalog/host-profile'
import type { HostRepoCatalogRow } from '../../host-screen/host-screen-reply-schema'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { HomeRelayedHostPick } from '../home-wsl-host-agents'

export type SessionsHostStatus = 'online' | 'connecting' | 'error' | 'offline'

export type SessionsHostTarget = Readonly<{
  targetKey: string
  pairedHostId: string
  executionHostId: ExecutionHostId
  label: string
  desktopLabel?: string
  kind: 'direct' | 'relayed'
  status: SessionsHostStatus
  connected: boolean
  installationId?: string
}>

export type SessionsHostFilter = null | Readonly<{
  pairedHostId: string
  executionHostId: ExecutionHostId
}>

export type SessionsRepoCatalogSnapshot = Readonly<{
  repos: readonly HostRepoCatalogRow[]
  repoIconIds?: Readonly<Record<string, string>>
}>

export type AggregatedProjectInstance = Readonly<{
  instanceKey: string
  targetKey: string
  pairedHostId: string
  executionHostId: ExecutionHostId
  hostLabel: string
  hostStatus: SessionsHostStatus
  hostConnected: boolean
  repoId: string
  repoName: string
  repoPath: string
  kind: 'git' | 'folder'
  folderUpgradeGitRootPath?: string
  source: 'catalog' | 'synthetic'
  badgeColor?: string
  repoIcon?: unknown
  lastActivityAt: number
  /** Short path suffix shown when one host has multiple same-name repos in the same group. */
  pathTail?: string
}>

export type ProjectWorktreeDotState = 'needs-you' | 'working' | 'done' | 'idle'

export type ProjectWorktreeItem = Readonly<{
  itemKey: string
  targetKey: string
  pairedHostId: string
  executionHostId: ExecutionHostId
  hostLabel: string
  hostStatus: SessionsHostStatus
  hostConnected: boolean
  repoId: string
  worktreeId: string
  displayName: string
  branch: string
  path: string
  isMainWorktree: boolean
  isFolder: boolean
  unread: boolean
  needsYou: boolean
  isWorking: boolean
  isActive: boolean
  dotState: ProjectWorktreeDotState
  lastActivityAt: number
  primaryAgent: RuntimeWorktreeAgentRow | null
  liveTerminalCount: number
  pathTail?: string
  row: Worktree
}>

export type AggregatedProjectGroup = Readonly<{
  mergeKey: string
  title: string
  kind: 'git' | 'folder'
  /** Shown when multiple distinct groups share the same title (e.g. `alice/utils` vs `bob/utils`). */
  disambiguator?: string
  badgeColor?: string
  repoIcon?: unknown
  hasNeedsYou: boolean
  hasActiveAgent: boolean
  hasUnread: boolean
  lastActivityAt: number
  hasDuplicatePathsOnSameHost: boolean
  instances: readonly AggregatedProjectInstance[]
  worktrees: readonly ProjectWorktreeItem[]
}>

export type MainWorktreeResolution =
  | Readonly<{
      kind: 'available'
      worktreeId: string
      displayName: string
      existingRow: Worktree | null
      isFolder: boolean
    }>
  | Readonly<{
      kind: 'unavailable'
      reason: 'archived' | 'missing-path'
    }>

export type BuildAggregatedProjectsInput = Readonly<{
  hosts: readonly Pick<HostProfile, 'id' | 'name' | 'endpoint'>[]
  hostStates: Readonly<Record<string, ConnectionState>>
  unreachableHosts?: ReadonlySet<string>
  relayedPicks: readonly HomeRelayedHostPick[]
  relayedHostsByDesktop?: Readonly<Record<string, readonly MobileRelayHost[]>>
  relayedLabels?: ReadonlyMap<string, string>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  repoCatalogsByTarget: Readonly<Record<string, SessionsRepoCatalogSnapshot | undefined>>
  botRows: readonly HomeBotRow[]
  now: number
  directInstallationIds?: (hostId: string) => ReadonlySet<string> | readonly string[]
}>

export type AggregatedProjectsModel = Readonly<{
  hostTargets: readonly SessionsHostTarget[]
  groups: readonly AggregatedProjectGroup[]
}>
