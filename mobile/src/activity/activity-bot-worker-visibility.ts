import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import {
  chatPaneKey,
  chatPaneKeySessionId
} from '../../../src/shared/agent-session/view/chat-pane-address'
import { structuredAgentSessionIdFromTabId } from '../../../src/shared/agent-session/view/structured-agent-session-tab-id'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../src/shared/execution-host/execution-host'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { agentListRowKey } from '../agents/agent-list-rows'
import type { HomeAgentEntry, HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import { lookupActivityComputerBots, type ActivityBotIndex } from './activity-bot-index'
import {
  createActivityBotResolutionContext,
  resolveActivityEntryBot,
  type ActivityBotResolutionContext
} from './activity-bot-resolution'

export function extractSessionIdFromPaneKey(paneKey: string | undefined): string | null {
  if (!paneKey) {
    return null
  }
  const canonical = chatPaneKeySessionId(paneKey)
  if (canonical) {
    return canonical
  }
  const separator = paneKey.lastIndexOf(':')
  return separator > 0 ? structuredAgentSessionIdFromTabId(paneKey.slice(0, separator)) : null
}

export function extractAgentSessionId(
  agent: Pick<RuntimeWorktreeAgentRow, 'orcaSessionId' | 'paneKey'>
): string | null {
  return agent.orcaSessionId ?? extractSessionIdFromPaneKey(agent.paneKey)
}

export function activityWorkerRowKey(
  hostId: string,
  executionHostId: ExecutionHostId | undefined,
  paneKey: string
): string {
  const scoped =
    executionHostId && executionHostId !== LOCAL_EXECUTION_HOST_ID
      ? `${executionHostId}:${paneKey}`
      : paneKey
  return agentListRowKey(hostId, scoped)
}

function archivedWorktreeKeys(info: HostWorktreeInfo | undefined): Set<string> {
  const archived = new Set<string>()
  if (!info) {
    return archived
  }
  for (const row of info.rows ?? []) {
    if (row.isArchived) {
      archived.add(`${row.hostId ?? LOCAL_EXECUTION_HOST_ID}\n${row.worktreeId}`)
    }
  }
  for (const [execId, rows] of Object.entries(info.relayedRows ?? {})) {
    for (const row of rows) {
      if (row.isArchived) {
        archived.add(`${execId}\n${row.worktreeId}`)
      }
    }
  }
  return archived
}

function hasLiveStatusOverlay(
  hostId: string,
  entry: HomeAgentEntry,
  statusByRowKey: ReadonlyMap<string, AgentSessionStatusSummary>
): boolean {
  const execId = entry.executionHost?.id
  const direct = statusByRowKey.get(activityWorkerRowKey(hostId, execId, entry.agent.paneKey))
  if (direct && direct.status !== null) {
    return true
  }
  const sessionId = extractAgentSessionId(entry.agent)
  if (!sessionId) {
    return false
  }
  const canonical = statusByRowKey.get(activityWorkerRowKey(hostId, execId, chatPaneKey(sessionId)))
  return canonical !== undefined && canonical.status !== null
}

function hasOrchestrationSignal(agent: RuntimeWorktreeAgentRow): boolean {
  if (agent.taskTitle !== null || agent.displayName !== null) {
    return true
  }
  if (agent.address?.startsWith('dispatch:')) {
    return true
  }
  return 'orchestration' in agent && agent.orchestration !== undefined
}

export function filterVisibleActivityEntries(args: {
  hostId: string
  entries: readonly HomeAgentEntry[]
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  statusByRowKey: ReadonlyMap<string, AgentSessionStatusSummary>
  pendingClosedKeys?: ReadonlySet<string>
  botIndex?: ActivityBotIndex
  botContext?: ActivityBotResolutionContext
}): HomeAgentEntry[] {
  const { hostId, entries, worktreeInfo, statusByRowKey, pendingClosedKeys, botIndex } = args
  const botContext = args.botContext ?? createActivityBotResolutionContext(worktreeInfo, botIndex)
  const archived = archivedWorktreeKeys(worktreeInfo[hostId])
  const knownBotPaneKeys = new Set<string>()
  const visible: HomeAgentEntry[] = []

  // Seed Bot-owned pane keys first so descendant workers stay visible even if desktop marked them listed: false.
  for (const entry of entries) {
    const execId = entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID
    const computer = lookupActivityComputerBots(
      botIndex,
      hostId,
      execId,
      entry.executionHost?.installationId
    )
    const scopedPane = `${execId}\n${entry.agent.paneKey}`
    const resolved = resolveActivityEntryBot(botContext, hostId, entry)
    if (
      resolved !== null ||
      entry.workerBot !== undefined ||
      computer?.homeChatPaneKeys.has(entry.agent.paneKey)
    ) {
      knownBotPaneKeys.add(scopedPane)
    }
  }
  let propagated = true
  while (propagated) {
    propagated = false
    for (const entry of entries) {
      const execId = entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID
      const scopedPane = `${execId}\n${entry.agent.paneKey}`
      if (knownBotPaneKeys.has(scopedPane)) {
        continue
      }
      const parentKey =
        entry.agent.parentPaneKey ??
        (entry.agent.activity?.listed === true ? entry.agent.activity.childOf : undefined)
      if (parentKey && knownBotPaneKeys.has(`${execId}\n${parentKey}`)) {
        knownBotPaneKeys.add(scopedPane)
        propagated = true
      }
    }
  }

  for (const entry of entries) {
    const rowKey = activityWorkerRowKey(hostId, entry.executionHost?.id, entry.agent.paneKey)
    if (pendingClosedKeys?.has(rowKey)) {
      continue
    }
    if (entry.agent.activity?.listed !== false) {
      visible.push(entry)
      continue
    }
    const execId = entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID
    if (archived.has(`${execId}\n${entry.worktreeId}`)) {
      continue
    }
    const resolved = resolveActivityEntryBot(botContext, hostId, entry)
    const isBotWorker =
      entry.workerBot !== undefined ||
      resolved?.botRole === 'worker' ||
      knownBotPaneKeys.has(`${execId}\n${entry.agent.paneKey}`)
    if (
      isBotWorker ||
      hasLiveStatusOverlay(hostId, entry, statusByRowKey) ||
      hasOrchestrationSignal(entry.agent)
    ) {
      visible.push(entry)
    }
  }
  return visible
}
