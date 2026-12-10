import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import type {
  AgentStatusState,
  AgentWorkingMode
} from '../../../src/shared/agent-status/contracts/agent-status-types'
import type { AgentMainAgentStatus } from '../../../src/shared/agent-status/lifecycle/main-agent-status'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../src/shared/bots/bot-chat-tree'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { HostProfile } from '../host-catalog/host-profile'
import type { HomeAgentEntry, HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { ActivityBotIndex } from './activity-bot-index'
import {
  asExecutionHostId,
  findCatalogMetadata,
  findMatchingBotWorkerEntryIndex,
  isWorkerActive,
  resolveExecutionHostInfo,
  type HomeBotChatTreeEntry
} from './activity-bot-worker-matching'
import {
  activityWorkerRowKey,
  extractAgentSessionId,
  extractSessionIdFromPaneKey,
  filterVisibleActivityEntries
} from './activity-bot-worker-visibility'

export {
  extractAgentSessionId,
  extractSessionIdFromPaneKey,
  filterVisibleActivityEntries,
  type HomeBotChatTreeEntry
}

export const BOT_WORKER_RECENT_WINDOW_MS = 24 * 60 * 60 * 1000
const UNREACHABLE_STALE_OFFSET_MS = 31 * 60 * 1000

export function isBotChatTreeWorkerInActivityWindow(
  worker: Pick<BotChatTreeWorker, 'state' | 'startedAt' | 'settledAt'>,
  now: number
): boolean {
  if (
    worker.state === 'running' ||
    worker.state === 'needs-you' ||
    worker.state === 'asking-bot' ||
    worker.state === 'unreachable'
  ) {
    return true
  }
  return now - (worker.settledAt ?? worker.startedAt) <= BOT_WORKER_RECENT_WINDOW_MS
}

function readWorkerChatSessionId(worker: BotChatTreeWorker): string | undefined {
  if (!('chatSessionId' in worker)) {
    return undefined
  }
  const value: unknown = worker.chatSessionId
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function buildSyntheticAgentRow(
  chat: BotChatTreeChat,
  worker: BotChatTreeWorker,
  paneKey: string,
  now: number
): RuntimeWorktreeAgentRow {
  const sessionId = extractSessionIdFromPaneKey(paneKey)
  const parentPaneKey = chatPaneKey(chat.liveSessionId ?? chat.chatId)
  let state: AgentStatusState = 'working'
  let workingMode: AgentWorkingMode | undefined
  let mainAgent: AgentMainAgentStatus | undefined
  let stateStartedAt = worker.startedAt
  let updatedAt = now
  let structuredHostOwned: true | undefined = true
  let hasLivePty: true | undefined

  switch (worker.state) {
    case 'needs-you':
      state = 'waiting'
      break
    case 'running':
    case 'asking-bot':
      state = 'working'
      if (worker.waitsOnBackground === true && worker.idle !== true) {
        workingMode = 'monitoring'
      }
      break
    case 'unreachable':
      state = 'working'
      structuredHostOwned = undefined
      hasLivePty = true
      updatedAt = Math.min(worker.startedAt, now - UNREACHABLE_STALE_OFFSET_MS)
      break
    case 'done':
      state = 'done'
      structuredHostOwned = undefined
      stateStartedAt = worker.settledAt ?? worker.startedAt
      updatedAt = stateStartedAt
      break
    case 'failed':
      state = 'done'
      structuredHostOwned = undefined
      stateStartedAt = worker.settledAt ?? worker.startedAt
      updatedAt = stateStartedAt
      mainAgent = { state: 'done', outcome: 'failure', stateStartedAt }
      break
  }

  return {
    paneKey,
    ...(sessionId ? { orcaSessionId: sessionId } : {}),
    parentPaneKey,
    state,
    ...(workingMode ? { workingMode } : {}),
    agentType: worker.agent ?? null,
    prompt: worker.title,
    taskTitle: worker.title || null,
    displayName: null,
    lastAssistantMessage: worker.summary ?? null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    ...(mainAgent ? { mainAgent } : {}),
    stateStartedAt,
    updatedAt,
    ...(structuredHostOwned ? { structuredHostOwned: true } : {}),
    ...(hasLivePty ? { hasLivePty: true } : {})
  }
}

export function mergeBotChatTreeWorkersForHost(args: {
  hostId: string
  entries: readonly HomeAgentEntry[]
  chatTrees: readonly HomeBotChatTreeEntry[]
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  hosts: readonly HostProfile[]
  botIndex?: ActivityBotIndex
  now: number
  pendingClosedKeys?: ReadonlySet<string>
  relayedLabels?: ReadonlyMap<string, string>
}): HomeAgentEntry[] {
  const {
    hostId,
    entries,
    chatTrees,
    worktreeInfo,
    botIndex,
    now,
    pendingClosedKeys,
    relayedLabels
  } = args
  const hostTrees = chatTrees.filter((item) => item.hostId === hostId)
  if (hostTrees.length === 0) {
    return [...entries]
  }
  const merged = [...entries]
  const matchedIndices = new Set<number>()
  const syntheticRowKeys = new Set<string>()
  const info = worktreeInfo[hostId]

  const workers: {
    treeEntry: HomeBotChatTreeEntry
    chat: BotChatTreeChat
    worker: BotChatTreeWorker
  }[] = []
  for (const treeEntry of hostTrees) {
    for (const chat of treeEntry.tree.chats) {
      for (const worker of [...chat.running, ...chat.finished]) {
        if (isBotChatTreeWorkerInActivityWindow(worker, now)) {
          workers.push({ treeEntry, chat, worker })
        }
      }
    }
  }
  workers.sort((a, b) => Number(isWorkerActive(b.worker)) - Number(isWorkerActive(a.worker)))

  for (const { treeEntry, chat, worker } of workers) {
    const workerExecHostId = asExecutionHostId(worker.hostId) ?? treeEntry.executionHostId
    const matchIdx = findMatchingBotWorkerEntryIndex({
      entries: merged,
      matchedIndices,
      hostId,
      worker,
      workerExecHostId,
      treeEntry,
      botIndex
    })
    const botChatSessionId = readWorkerChatSessionId(worker)
    if (matchIdx >= 0) {
      matchedIndices.add(matchIdx)
      const base = merged[matchIdx]!
      merged[matchIdx] = {
        ...base,
        ...(worker.dispatchId && !base.dispatchId ? { dispatchId: worker.dispatchId } : {}),
        ...(botChatSessionId && !base.botChatSessionId ? { botChatSessionId } : {}),
        workerBot: base.workerBot ?? treeEntry.bot,
        ...(worker.neverStarted ? { neverStarted: true } : {}),
        agent: {
          ...base.agent,
          ...(!base.agent.taskTitle && worker.title ? { taskTitle: worker.title } : {}),
          ...(!base.agent.lastAssistantMessage && worker.summary
            ? { lastAssistantMessage: worker.summary }
            : {}),
          ...(worker.agent && !base.agent.agentType ? { agentType: worker.agent } : {}),
          ...(!base.agent.parentPaneKey ? { parentPaneKey: chatPaneKey(chat.chatId) } : {})
        }
      }
      continue
    }

    const paneKey =
      worker.paneKey ??
      (worker.dispatchId
        ? `bot-worker:dispatch:${worker.dispatchId}`
        : `bot-worker:${treeEntry.bot.id}:${worker.key}`)
    const rowKey = activityWorkerRowKey(
      hostId,
      workerExecHostId === LOCAL_EXECUTION_HOST_ID ? undefined : workerExecHostId,
      paneKey
    )
    if (syntheticRowKeys.has(rowKey) || pendingClosedKeys?.has(rowKey)) {
      continue
    }
    syntheticRowKeys.add(rowKey)

    const fallbackHomeWorktreeId =
      workerExecHostId === treeEntry.executionHostId ? treeEntry.homeWorktreeId : undefined
    const resolvedWorktreeId =
      worker.worktreeId ?? worker.placedWorktreeId ?? fallbackHomeWorktreeId ?? ''
    const meta = findCatalogMetadata(info, merged, workerExecHostId, resolvedWorktreeId)
    const executionHost = resolveExecutionHostInfo({
      hostId,
      executionHostId: workerExecHostId,
      treeEntry,
      entries: merged,
      relayedLabels
    })
    merged.push({
      worktreeId: resolvedWorktreeId,
      workspaceName: meta.workspaceName ?? (worker.branch || treeEntry.bot.name),
      repo: meta.repo ?? '',
      branch: meta.branch ?? worker.branch ?? '',
      agent: buildSyntheticAgentRow(chat, worker, paneKey, now),
      ...(executionHost ? { executionHost } : {}),
      workerBot: treeEntry.bot,
      ...(worker.dispatchId ? { dispatchId: worker.dispatchId } : {}),
      ...(botChatSessionId ? { botChatSessionId } : {}),
      synthetic: true,
      ...(worker.neverStarted ? { neverStarted: true } : {})
    })
  }
  return merged
}
