import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../src/shared/workspace/identity/workspace-scope'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import {
  lookupActivityComputerBots,
  type ActivityBotIndex,
  type ActivityBotRole
} from './activity-bot-index'
import { extractSessionIdFromPaneKey } from './activity-bot-workers'

export type ActivityTabCloseEligibilityRow = Readonly<{
  hostId: string
  offline: boolean
  locallyCleared: boolean
  depth: number
  botRole?: ActivityBotRole
  dispatchId?: string
  synthetic?: true
  neverStarted?: true
  entry: HomeAgentEntry
}>

/**
 * Conservative eligibility check for closing an Activity row's underlying tab:
 * allows ordinary workspace PTY/Chat/split/pinned tabs, while strictly excluding
 * offline/cleared rows, nested rows, Bot Home chats, non-Home Bot background chats,
 * and all Bot Worker rows (both nested and flattened).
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
  if (row.dispatchId || entry.dispatchId || entry.workerBot) {
    return false
  }
  if (row.botRole === 'worker' || row.botRole === 'home' || entry.bot || entry.worktreeBotHome) {
    return false
  }
  if (entry.worktreeBot?.trim()) {
    return false
  }
  const execHostId = entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID
  const computer = lookupActivityComputerBots(
    botIndex,
    row.hostId,
    execHostId,
    entry.executionHost?.installationId
  )
  if (computer) {
    if (computer.homeChatPaneKeys.has(entry.agent.paneKey)) {
      return false
    }
    if (entry.agent.orcaSessionId && computer.homeChatSessionIds.has(entry.agent.orcaSessionId)) {
      return false
    }
    const sessionId = extractSessionIdFromPaneKey(entry.agent.paneKey)
    if (sessionId && computer.homeChatSessionIds.has(sessionId)) {
      return false
    }
    if (
      computer.byHomeWorktreeId.has(entry.worktreeId) ||
      computer.byHomeWorktreeId.has(folderWorkspaceKey(entry.worktreeId))
    ) {
      return false
    }
  }
  return true
}
