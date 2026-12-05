// Cross-host bot home agents, worker status rollups (paired + relayed), and chatTree summaries for Home Bots.
import { chatIsGoing, type BotChatOrigin } from '../../../../src/shared/bots/bot-chat-tree'
import {
  countLiveBotWorkspaces,
  type BotWorkspaceLiveCounts
} from '../../../../src/shared/bots/bot-sidebar-workspaces'
import type { ConnectorSource } from '../../../../src/shared/connectors/external-conversation-link'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import { getFolderWorkspaceChildWorktrees } from '../../../../src/shared/folder-workspace-child-worktrees'
import {
  composeWorktreeHostIdentity,
  getWorktreeHostIdentity
} from '../../../../src/shared/worktree/host-qualified-identity'
import type { WorkspaceLineage } from '../../../../src/shared/worktree/lineage-types'
import type { WorktreeStatus } from '../../../../src/shared/worktree/row-display/worktree-status-rollup'
import type { HostBotChatTree } from '../../bots/bot-chat-tree-reads'
import { lazyHostBotLineage } from '../../bots/host-bot-worker-lines'
import type { HomeAgentEntry, HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import { resolveWorktreeHostId } from '../../worktree/row-presentation/worktree-host-context-labels'
import { getWorktreeDotStatus } from '../../worktree/workspace-list/workspace-list-ordering'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { homeSessionTargetKey } from '../sessions/home-global-session-types'
import type { HomeTargetLineageSnapshot } from '../sessions/home-session-targets'
import type { HomeBotRow } from './home-bot-row-views'

const NO_REPO_HOSTS: ReadonlyMap<string, ExecutionHostId> = new Map()
const NO_AGENTS: readonly HomeAgentEntry[] = []

export type HomeBotWorkersSnapshot = Readonly<{
  counts: BotWorkspaceLiveCounts
  workspaceStatuses: readonly WorktreeStatus[]
}>

export type HomeBotChatTreeSummary = Readonly<{
  activeChatsCount: number
  runningWorkersCount: number
  latestActivity: {
    preview: string
    at: number
    source: ConnectorSource | null
    placeLabel?: string
  } | null
}>

export function homeBotChatTreeKey(
  pairedHostId: string,
  executionHost: ExecutionHostId,
  botId: string
): string {
  return `${pairedHostId}\u0000${executionHost}\u0000${botId}`
}

/** Extracts HomeAgentEntry rows by worktreeId from relayed worktrees when a bot runs on a relayed server. */
export function agentsByWorktreeFromRows(
  rows: readonly Worktree[] | undefined
): Map<string, HomeAgentEntry[]> {
  const byHome = new Map<string, HomeAgentEntry[]>()
  if (!rows) {
    return byHome
  }
  for (const row of rows) {
    if (!row.agents || row.agents.length === 0) {
      continue
    }
    const workspaceName = row.displayName || row.branch || row.repo || row.worktreeId
    const entries = row.agents.map((agent): HomeAgentEntry => ({
      agent,
      worktreeId: row.worktreeId,
      workspaceName,
      repo: row.repo,
      branch: row.branch
    }))
    byHome.set(row.worktreeId, entries)
  }
  return byHome
}

export function indexRelayedBotAgents(
  relayedWorktreesByTargetKey?: ReadonlyMap<string, readonly Worktree[]>
): Map<string, Map<string, HomeAgentEntry[]>> {
  const byTarget = new Map<string, Map<string, HomeAgentEntry[]>>()
  if (!relayedWorktreesByTargetKey) {
    return byTarget
  }
  for (const [targetKey, worktrees] of relayedWorktreesByTargetKey) {
    byTarget.set(targetKey, agentsByWorktreeFromRows(worktrees))
  }
  return byTarget
}

/** Computes live worker counts and individual worker statuses for both paired and relayed bot hosts. */
export function buildTargetBotWorkersLookup(args: {
  pairedHostId: string
  executionHost: ExecutionHostId
  worktreeInfo: HostWorktreeInfo | undefined
  relayedWorktreesByTargetKey?: ReadonlyMap<string, readonly Worktree[]>
  lineageByTargetKey?: ReadonlyMap<string, HomeTargetLineageSnapshot>
}): (homeWorktreeId: string) => HomeBotWorkersSnapshot | undefined {
  const { pairedHostId, executionHost, worktreeInfo } = args
  const targetKey = homeSessionTargetKey(pairedHostId, executionHost)
  const isLocal = executionHost === LOCAL_EXECUTION_HOST_ID
  const rows = isLocal
    ? (worktreeInfo?.rows ?? [])
    : (args.relayedWorktreesByTargetKey?.get(targetKey) ?? [])
  if (rows.length === 0) {
    return () => undefined
  }
  const hostOf = (row: Worktree): ExecutionHostId =>
    isLocal ? resolveWorktreeHostId(row, NO_REPO_HOSTS) : executionHost
  const homes = new Map<string, Worktree>()
  for (const row of rows) {
    if (hostOf(row) === executionHost) {
      homes.set(row.worktreeId, row)
    }
  }
  const workspaceLineage: Readonly<Record<string, WorkspaceLineage>> =
    args.lineageByTargetKey?.get(targetKey)?.workspaceLineage ??
    (isLocal ? (worktreeInfo?.workspaceLineage ?? {}) : {})
  const lineageOf = lazyHostBotLineage(
    rows,
    undefined,
    hostOf,
    new Map([[executionHost, workspaceLineage]])
  )
  return (homeWorktreeId) => {
    const home = homes.get(homeWorktreeId)
    if (!home) {
      return undefined
    }
    const lineage = lineageOf()
    const { childWorktrees } = getFolderWorkspaceChildWorktrees(
      composeWorktreeHostIdentity(lineage.hostOf(home), home.worktreeId),
      lineage.childrenByParentIdentity
    )
    const workspaceStatuses = childWorktrees.flatMap((worker) => {
      const row = lineage.rowByIdentity.get(getWorktreeHostIdentity(worker))
      return row ? [getWorktreeDotStatus(row)] : []
    })
    return {
      counts: countLiveBotWorkspaces(workspaceStatuses),
      workspaceStatuses
    }
  }
}

export function resolveBotHomeAgents(args: {
  pairedHostId: string
  executionHost: ExecutionHostId
  homeWorktreeId: string
  localAgentsByHome: ReadonlyMap<string, readonly HomeAgentEntry[]>
  relayedAgentsByTarget: ReadonlyMap<string, ReadonlyMap<string, readonly HomeAgentEntry[]>>
}): readonly HomeAgentEntry[] {
  if (args.executionHost === LOCAL_EXECUTION_HOST_ID) {
    return args.localAgentsByHome.get(args.homeWorktreeId) ?? NO_AGENTS
  }
  const targetKey = homeSessionTargetKey(args.pairedHostId, args.executionHost)
  return (
    args.relayedAgentsByTarget.get(targetKey)?.get(args.homeWorktreeId) ??
    args.localAgentsByHome.get(args.homeWorktreeId) ??
    NO_AGENTS
  )
}

function originToConnectorSource(origin: BotChatOrigin): ConnectorSource | null {
  if (origin === 'slack' || origin === 'linear' || origin === 'github') {
    return origin
  }
  return null
}

/** Summarizes a bot's live chatTree into active chat count, running workers count, and latest preview. */
export function summarizeHomeBotChatTree(
  tree: HostBotChatTree | 'loading' | undefined
): HomeBotChatTreeSummary {
  if (!tree || tree === 'loading') {
    return { activeChatsCount: 0, runningWorkersCount: 0, latestActivity: null }
  }
  let activeChatsCount = 0
  let runningWorkersCount = 0
  let latestActivity: HomeBotChatTreeSummary['latestActivity'] = null

  for (const chat of tree.chats) {
    if (chat.closed) {
      continue
    }
    if (chatIsGoing(chat)) {
      activeChatsCount += 1
    }
    runningWorkersCount += chat.runningTotal
    const preview = chat.preview?.trim() ?? ''
    if (preview && (!latestActivity || chat.lastActiveAt > latestActivity.at)) {
      latestActivity = {
        preview,
        at: chat.lastActiveAt,
        source: originToConnectorSource(chat.origin),
        ...(chat.originLabel ? { placeLabel: chat.originLabel } : {})
      }
    }
  }
  return { activeChatsCount, runningWorkersCount, latestActivity }
}

const DEFAULT_MAX_BOTS_SHOWN = 6

export function isPriorityHomeBotRow(row: HomeBotRow): boolean {
  if (row.needsYou > 0 || row.unread || row.dot === 'working' || row.dot === 'permission') {
    return true
  }
  return row.kind === 'bot' && (row.activeWorkersCount > 0 || row.activeChatsCount > 0)
}

/** Shows every active/unread/needs-you bot unconditionally; past `limit`, folds only trailing quiet idle bots. */
export function partitionHomeBotRows(
  rows: readonly HomeBotRow[],
  expandedExtra: boolean,
  limit = DEFAULT_MAX_BOTS_SHOWN
): { shown: readonly HomeBotRow[]; hiddenCount: number; collapsibleCount: number } {
  if (rows.length <= limit) {
    return { shown: rows, hiddenCount: 0, collapsibleCount: 0 }
  }
  const priority: HomeBotRow[] = []
  const quiet: HomeBotRow[] = []
  for (const row of rows) {
    if (isPriorityHomeBotRow(row)) {
      priority.push(row)
    } else {
      quiet.push(row)
    }
  }
  const quietSlots = Math.max(0, limit - priority.length)
  const collapsibleCount = Math.max(0, quiet.length - quietSlots)
  if (expandedExtra || collapsibleCount === 0) {
    return { shown: rows, hiddenCount: 0, collapsibleCount }
  }
  const shown = [...priority, ...quiet.slice(0, quietSlots)]
  return { shown, hiddenCount: collapsibleCount, collapsibleCount }
}
