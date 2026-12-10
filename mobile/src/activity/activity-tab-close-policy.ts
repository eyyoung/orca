import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import {
  isPersonWorkspaceKey,
  physicalWorkspaceOf
} from '../../../src/shared/workspace/identity/person-workspace-key'
import {
  folderWorkspaceKey,
  normalizeWorkspaceSessionKeyToWorkspaceId
} from '../../../src/shared/workspace/identity/workspace-scope'
import type { AgentDotState } from '../worktree/agent-lineage/agent-row-display'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import {
  lookupActivityComputerBots,
  type ActivityBotIndex,
  type ActivityBotRole,
  type ActivityComputerBots,
  type ActivityRowBot
} from './activity-bot-index'
import {
  extractAgentSessionId,
  extractSessionIdFromPaneKey
} from './activity-bot-worker-visibility'
import { isSettledClearableState } from './activity-marks-rules'
import type { ActivityInterventionReason } from './activity-row-presentation'

export type ActivityTabCloseEligibilityRow = Readonly<{
  hostId: string
  offline: boolean
  stale?: boolean
  locallyCleared: boolean
  depth: number
  dotState: AgentDotState
  reason: ActivityInterventionReason
  stopping: boolean
  bot?: ActivityRowBot
  botRole?: ActivityBotRole
  dispatchId?: string
  synthetic?: true
  neverStarted?: true
  entry: HomeAgentEntry
}>

export type ActivitySwipeRemoveEligibilityRow = Readonly<{
  offline: boolean
  stale?: boolean
  locallyCleared: boolean
  canCloseTab: boolean
  depth: number
  dotState: AgentDotState
  reason: ActivityInterventionReason
  stopping: boolean
  botRole?: ActivityBotRole
  dispatchId?: string
  synthetic?: true
  entry: Pick<HomeAgentEntry, 'dispatchId' | 'workerBot' | 'synthetic'>
}>

/** Exact predicate for settled Bot rows eligible for Close / Remove (excludes active, usage-limit, and stopping). */
export function isSettledClosableBotState(
  dotState: AgentDotState,
  reason: ActivityInterventionReason,
  stopping: boolean
): boolean {
  return isSettledClearableState(dotState) && reason !== 'usage-limit' && !stopping
}

function lookupBotByHomeWorktreeId(
  computer: ActivityComputerBots,
  worktreeId: string
): ActivityRowBot | undefined {
  const normalized = normalizeWorkspaceSessionKeyToWorkspaceId(physicalWorkspaceOf(worktreeId))
  return (
    computer.byHomeWorktreeId.get(worktreeId) ??
    computer.byHomeWorktreeId.get(normalized) ??
    computer.byHomeWorktreeId.get(folderWorkspaceKey(normalized))
  )
}

function stripOrcaSessionAddress(address: string): string {
  return address.startsWith('orca_session_id:') ? address.slice('orca_session_id:'.length) : address
}

function hitsProtectedHomeIdentity(computer: ActivityComputerBots, entry: HomeAgentEntry): boolean {
  const { paneKey, orcaSessionId, address } = entry.agent
  if (computer.homeChatPaneKeys.has(paneKey)) {
    return true
  }
  if (orcaSessionId && computer.homeChatSessionIds.has(orcaSessionId)) {
    return true
  }
  const paneSessionId = extractSessionIdFromPaneKey(paneKey)
  if (paneSessionId && computer.homeChatSessionIds.has(paneSessionId)) {
    return true
  }
  if (address) {
    const addrSessionId = stripOrcaSessionAddress(address)
    if (
      computer.homeChatPaneKeys.has(address) ||
      computer.homeChatSessionIds.has(address) ||
      computer.homeChatSessionIds.has(addrSessionId)
    ) {
      return true
    }
  }
  return false
}

function hasExplicitNonHomeIdentity(
  computer: ActivityComputerBots,
  entry: HomeAgentEntry
): boolean {
  if (hitsProtectedHomeIdentity(computer, entry)) {
    return false
  }
  if (extractAgentSessionId(entry.agent) !== null) {
    return true
  }
  if (entry.agent.hasLivePty === true) {
    return Boolean(entry.agent.address?.trim() || entry.agent.paneKey.trim())
  }
  return false
}

function passesBotHomeDirectoryGuardrails(
  row: ActivityTabCloseEligibilityRow,
  computer: ActivityComputerBots | undefined
): boolean {
  if (!computer?.enabled) {
    return false
  }
  const { entry } = row
  const homeBot = lookupBotByHomeWorktreeId(computer, entry.worktreeId)
  const botId = homeBot?.id ?? row.bot?.id ?? entry.bot?.id ?? entry.workerBot?.id
  if (!botId || !computer.homeChatSessionIdByBotId.get(botId)) {
    return false
  }
  if (homeBot?.id && !computer.homeChatSessionIdByBotId.get(homeBot.id)) {
    return false
  }
  if (row.bot?.id && !computer.homeChatSessionIdByBotId.get(row.bot.id)) {
    return false
  }
  return hasExplicitNonHomeIdentity(computer, entry)
}

export function isBotActivityRow(
  row: Pick<ActivityTabCloseEligibilityRow, 'hostId' | 'bot' | 'botRole' | 'dispatchId' | 'entry'>,
  botIndex?: ActivityBotIndex
): boolean {
  const { entry } = row
  if (
    row.bot !== undefined ||
    row.botRole !== undefined ||
    Boolean(row.dispatchId ?? entry.dispatchId) ||
    entry.bot !== undefined ||
    entry.workerBot !== undefined ||
    entry.worktreeBotHome === true ||
    Boolean(entry.worktreeBot?.trim())
  ) {
    return true
  }
  const execHostId = entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID
  const computer = lookupActivityComputerBots(
    botIndex,
    row.hostId,
    execHostId,
    entry.executionHost?.installationId
  )
  return Boolean(
    computer && entry.worktreeId && lookupBotByHomeWorktreeId(computer, entry.worktreeId)
  )
}

/**
 * Eligibility check for closing an Activity row's underlying tab:
 * - Ordinary non-bot workspace sessions stay closable in all states.
 * - Bot Home Chats remain 100% Fail-Closed protected across all readiness/shared-viewer states.
 * - Settled non-Home Bot conversations and live non-synthetic Bot Workers at depth 0 are closable
 *   only when settled (excluding usage-limit and stopping) and passing Home-folder guardrails.
 */
export function canCloseActivityRowTab(
  row: ActivityTabCloseEligibilityRow,
  botIndex?: ActivityBotIndex
): boolean {
  if (row.offline || row.locallyCleared || row.depth > 0) {
    return false
  }
  const { entry } = row
  if (
    !entry.worktreeId ||
    row.neverStarted ||
    entry.neverStarted ||
    row.synthetic ||
    entry.synthetic
  ) {
    return false
  }
  const execHostId = entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID
  const computer = lookupActivityComputerBots(
    botIndex,
    row.hostId,
    execHostId,
    entry.executionHost?.installationId
  )
  if (computer && hitsProtectedHomeIdentity(computer, entry)) {
    return false
  }

  const isWorker =
    row.botRole === 'worker' ||
    Boolean(row.dispatchId ?? entry.dispatchId) ||
    Boolean(entry.workerBot)
  const inBotHomeWorktree =
    entry.worktreeBotHome === true ||
    entry.bot !== undefined ||
    (computer !== undefined && lookupBotByHomeWorktreeId(computer, entry.worktreeId) !== undefined)
  const hasBotFolderOrAttribution =
    row.botRole === 'home' || inBotHomeWorktree || Boolean(entry.worktreeBot?.trim())

  if (!isWorker && !hasBotFolderOrAttribution) {
    return true
  }

  if (row.stale || !isSettledClosableBotState(row.dotState, row.reason, row.stopping)) {
    return false
  }

  if (isWorker) {
    const unverifiedFolder =
      !computer?.enabled &&
      (entry.worktreeId.startsWith('folder:') || isPersonWorkspaceKey(entry.worktreeId))
    return inBotHomeWorktree || unverifiedFolder
      ? passesBotHomeDirectoryGuardrails(row, computer)
      : true
  }

  return passesBotHomeDirectoryGuardrails(row, computer)
}

/** Right-swipe `Remove` is offered for online locallyCleared rows and settled synthetic depth-0 Bot Workers. */
export function canSwipeRemoveActivityRow(row: ActivitySwipeRemoveEligibilityRow): boolean {
  if (row.offline || row.canCloseTab) {
    return false
  }
  if (row.locallyCleared) {
    return true
  }
  if (row.stale || row.depth > 0 || row.botRole === 'home') {
    return false
  }
  const isBotWorker =
    row.botRole === 'worker' ||
    Boolean(row.dispatchId ?? row.entry.dispatchId) ||
    Boolean(row.entry.workerBot)
  const isSynthetic = row.synthetic === true || row.entry.synthetic === true
  return (
    isBotWorker && isSynthetic && isSettledClosableBotState(row.dotState, row.reason, row.stopping)
  )
}
