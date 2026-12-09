import type { BotChatTreeRead, BotChatTreeWorker } from '../../../src/shared/bots/bot-chat-tree'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../src/shared/execution-host/execution-host'
import type {
  HomeAgentBot,
  HomeAgentEntry,
  HostWorktreeInfo
} from '../worktree/catalog/home-worktree-info'
import { lookupActivityComputerBots, type ActivityBotIndex } from './activity-bot-index'
import {
  extractAgentSessionId,
  extractSessionIdFromPaneKey
} from './activity-bot-worker-visibility'

export type HomeBotChatTreeEntry = Readonly<{
  hostId: string
  executionHostId: ExecutionHostId
  installationId?: string
  bot: HomeAgentBot
  homeWorktreeId?: string
  tree: BotChatTreeRead
  readAt: number
}>

function isExecutionHostId(raw: string): raw is ExecutionHostId {
  return raw === LOCAL_EXECUTION_HOST_ID || raw.startsWith('ssh:') || raw.startsWith('runtime:')
}

export function asExecutionHostId(raw: string | undefined): ExecutionHostId | null {
  return raw && isExecutionHostId(raw) ? raw : null
}

export function isWorkerActive(worker: BotChatTreeWorker): boolean {
  return (
    worker.state === 'running' ||
    worker.state === 'needs-you' ||
    worker.state === 'asking-bot' ||
    worker.state === 'unreachable'
  )
}

export function resolveExecutionHostInfo(args: {
  hostId: string
  executionHostId: ExecutionHostId
  treeEntry: HomeBotChatTreeEntry
  entries: readonly HomeAgentEntry[]
  relayedLabels?: ReadonlyMap<string, string>
}): HomeAgentEntry['executionHost'] {
  const { hostId, executionHostId, treeEntry, entries, relayedLabels } = args
  if (executionHostId === LOCAL_EXECUTION_HOST_ID) {
    return undefined
  }
  const existing = entries.find((item) => item.executionHost?.id === executionHostId)?.executionHost
  if (existing) {
    return existing
  }
  const label = relayedLabels?.get(`${hostId}\n${executionHostId}`) ?? executionHostId
  const installationId =
    executionHostId === treeEntry.executionHostId ? treeEntry.installationId : undefined
  return { id: executionHostId, label, ...(installationId ? { installationId } : {}) }
}

function isBotHomeChatEntry(
  hostId: string,
  entry: HomeAgentEntry,
  botIndex: ActivityBotIndex | undefined
): boolean {
  if (entry.worktreeBotHome === true || entry.bot !== undefined) {
    return true
  }
  const computer = lookupActivityComputerBots(
    botIndex,
    hostId,
    entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID,
    entry.executionHost?.installationId
  )
  if (!computer) {
    return false
  }
  if (computer.homeChatPaneKeys.has(entry.agent.paneKey)) {
    return true
  }
  const sessionId = extractAgentSessionId(entry.agent)
  return sessionId !== null && computer.homeChatSessionIds.has(sessionId)
}

export function findMatchingBotWorkerEntryIndex(args: {
  entries: readonly HomeAgentEntry[]
  matchedIndices: ReadonlySet<number>
  hostId: string
  worker: BotChatTreeWorker
  workerExecHostId: ExecutionHostId
  treeEntry: HomeBotChatTreeEntry
  botIndex: ActivityBotIndex | undefined
}): number {
  const { entries, matchedIndices, hostId, worker, workerExecHostId, treeEntry, botIndex } = args
  const workerWorktreeId = worker.worktreeId ?? worker.placedWorktreeId
  const workerSessionId = extractSessionIdFromPaneKey(worker.paneKey)
  const workerTitle = worker.title.trim().toLowerCase()

  const candidates = entries
    .map((entry, idx) => ({ entry, idx }))
    .filter(
      ({ entry, idx }) =>
        !matchedIndices.has(idx) &&
        (entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID) === workerExecHostId &&
        !isBotHomeChatEntry(hostId, entry, botIndex)
    )

  if (worker.paneKey) {
    const byPane = candidates.find(({ entry }) => entry.agent.paneKey === worker.paneKey)
    if (byPane) {
      return byPane.idx
    }
  }
  if (workerSessionId) {
    const bySession = candidates.find(
      ({ entry }) => extractAgentSessionId(entry.agent) === workerSessionId
    )
    if (bySession) {
      return bySession.idx
    }
  }
  if (worker.dispatchId) {
    const byDispatch = candidates.find(({ entry }) => entry.dispatchId === worker.dispatchId)
    if (byDispatch) {
      return byDispatch.idx
    }
  }
  if (workerWorktreeId && workerTitle) {
    const byTitle = candidates.find(({ entry }) => {
      if (entry.worktreeId !== workerWorktreeId) {
        return false
      }
      const names = [entry.agent.taskTitle, entry.agent.displayName, entry.agent.conversationName]
      return names.some((name) => name?.trim().toLowerCase() === workerTitle)
    })
    if (byTitle) {
      return byTitle.idx
    }
  }
  if (!worker.paneKey && workerWorktreeId && workerWorktreeId !== treeEntry.homeWorktreeId) {
    const sameWorktree = candidates.filter(({ entry }) => entry.worktreeId === workerWorktreeId)
    if (sameWorktree.length === 1) {
      const candidate = sameWorktree[0]!
      const entryActive = candidate.entry.agent.state !== 'done'
      if (entryActive === isWorkerActive(worker)) {
        return candidate.idx
      }
    }
  }
  return -1
}

export function findCatalogMetadata(
  info: HostWorktreeInfo | undefined,
  entries: readonly HomeAgentEntry[],
  execHostId: ExecutionHostId,
  worktreeId: string
): { repo?: string; branch?: string; workspaceName?: string } {
  if (!worktreeId) {
    return {}
  }
  const catalogList =
    execHostId === LOCAL_EXECUTION_HOST_ID ? info?.rows : info?.relayedRows?.[execHostId]
  const row = catalogList?.find((item) => item.worktreeId === worktreeId)
  if (row) {
    return { repo: row.repo, branch: row.branch, workspaceName: row.displayName }
  }
  const match = entries.find(
    (entry) =>
      (entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID) === execHostId &&
      entry.worktreeId === worktreeId
  )
  return match ? { repo: match.repo, branch: match.branch, workspaceName: match.workspaceName } : {}
}
