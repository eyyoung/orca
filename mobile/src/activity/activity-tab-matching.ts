import * as z from 'zod'
import { structuredAgentSessionIdFromTabId } from '../../../src/shared/agent-session/view/structured-agent-session-tab-id'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { lookupActivityComputerBots, type ActivityBotIndex } from './activity-bot-index'
import { extractSessionIdFromPaneKey } from './activity-bot-worker-visibility'
import type { ActivityCommandRow } from './activity-row-builder'

export type ActivitySessionTabInfo = Readonly<{
  type: string
  id: string
  title?: string
  isPinned?: boolean
  parentTabId?: string
  leafId?: string
  terminal?: string | null
  ptyId?: string | null
  sessionId?: string
  replacesSessionId?: string
  agentStatusPaneKey?: string
}>

export type MatchedActivityRowTab = Readonly<{
  tabId: string
  isPinned: boolean
  isSplitTerminalPane: boolean
}>

export type ActivityRowTabMatchInspection =
  | Readonly<{ kind: 'matched'; match: MatchedActivityRowTab; tab: ActivitySessionTabInfo }>
  | Readonly<{ kind: 'protected' }>
  | Readonly<{ kind: 'missing' }>

const rawTabSchema = z.looseObject({
  type: z.string(),
  id: z.string().min(1),
  title: z.string().optional(),
  isPinned: z.boolean().optional(),
  parentTabId: z.string().optional(),
  leafId: z.string().optional(),
  terminal: z.string().nullable().optional(),
  ptyId: z.string().nullable().optional(),
  sessionId: z.string().optional(),
  replacesSessionId: z.string().optional(),
  agentStatus: z.looseObject({ paneKey: z.string().optional() }).nullable().optional()
})

const tabsListResultSchema = z.looseObject({
  tabs: z.array(rawTabSchema)
})

export function parseActivitySessionTabsList(raw: unknown): ActivitySessionTabInfo[] | null {
  const parsed = tabsListResultSchema.safeParse(raw)
  if (!parsed.success) {
    return null
  }
  return parsed.data.tabs.map((tab) => ({
    type: tab.type,
    id: tab.id,
    ...(tab.title !== undefined ? { title: tab.title } : {}),
    ...(tab.isPinned !== undefined ? { isPinned: tab.isPinned } : {}),
    ...(tab.parentTabId !== undefined ? { parentTabId: tab.parentTabId } : {}),
    ...(tab.leafId !== undefined ? { leafId: tab.leafId } : {}),
    ...(tab.terminal !== undefined ? { terminal: tab.terminal } : {}),
    ...(tab.ptyId !== undefined ? { ptyId: tab.ptyId } : {}),
    ...(tab.sessionId !== undefined ? { sessionId: tab.sessionId } : {}),
    ...(tab.replacesSessionId !== undefined ? { replacesSessionId: tab.replacesSessionId } : {}),
    ...(tab.agentStatus?.paneKey ? { agentStatusPaneKey: tab.agentStatus.paneKey } : {})
  }))
}

function terminalTabPaneKey(tab: ActivitySessionTabInfo): string {
  return tab.leafId ? `${tab.parentTabId ?? tab.id}:${tab.leafId}` : tab.id
}

function splitTerminalGroupKey(tab: ActivitySessionTabInfo): string {
  return tab.parentTabId ?? tab.id
}

function resolveMatchedTab(
  row: ActivityCommandRow,
  tabs: readonly ActivitySessionTabInfo[]
): ActivitySessionTabInfo | undefined {
  const { paneKey, address, orcaSessionId } = row.entry.agent
  const sessionId = orcaSessionId ?? extractSessionIdFromPaneKey(paneKey)

  const exactPaneMatch = tabs.find(
    (tab) =>
      tab.id === paneKey ||
      (tab.type === 'terminal' && terminalTabPaneKey(tab) === paneKey) ||
      tab.agentStatusPaneKey === paneKey
  )
  if (exactPaneMatch) {
    return exactPaneMatch
  }

  if (address) {
    const handleMatch = tabs.find(
      (tab) => tab.type === 'terminal' && (tab.terminal === address || tab.ptyId === address)
    )
    if (handleMatch) {
      return handleMatch
    }
  }

  if (sessionId) {
    const sessionMatch = tabs.find(
      (tab) =>
        tab.type === 'agent-session' &&
        (tab.sessionId === sessionId || tab.replacesSessionId === sessionId)
    )
    if (sessionMatch) {
      return sessionMatch
    }
  }

  return tabs.find((tab) => paneKey.startsWith(`${tab.id}:`))
}

function isProtectedHomeTab(
  row: ActivityCommandRow,
  tab: ActivitySessionTabInfo,
  botIndex?: ActivityBotIndex
): boolean {
  const execHostId = row.entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID
  const computer = lookupActivityComputerBots(
    botIndex,
    row.hostId,
    execHostId,
    row.entry.executionHost?.installationId
  )
  if (!computer) {
    return false
  }
  if (computer.homeChatPaneKeys.has(tab.id) || computer.homeChatSessionIds.has(tab.id)) {
    return true
  }
  const tabSession = structuredAgentSessionIdFromTabId(tab.id)
  if (tabSession && computer.homeChatSessionIds.has(tabSession)) {
    return true
  }
  if (tab.agentStatusPaneKey) {
    if (computer.homeChatPaneKeys.has(tab.agentStatusPaneKey)) {
      return true
    }
    const statusSession = extractSessionIdFromPaneKey(tab.agentStatusPaneKey)
    if (statusSession && computer.homeChatSessionIds.has(statusSession)) {
      return true
    }
  }
  if (tab.sessionId && computer.homeChatSessionIds.has(tab.sessionId)) {
    return true
  }
  if (tab.replacesSessionId && computer.homeChatSessionIds.has(tab.replacesSessionId)) {
    return true
  }
  return tab.type === 'terminal' && computer.homeChatPaneKeys.has(terminalTabPaneKey(tab))
}

function isProtectedParentTab(row: ActivityCommandRow, tab: ActivitySessionTabInfo): boolean {
  const isBotWorker =
    row.botRole === 'worker' ||
    Boolean(row.dispatchId ?? row.entry.dispatchId) ||
    Boolean(row.entry.workerBot)
  const parentPaneKey = row.entry.agent.parentPaneKey
  if (!isBotWorker || !parentPaneKey) {
    return false
  }
  if (
    tab.id === parentPaneKey ||
    tab.agentStatusPaneKey === parentPaneKey ||
    (tab.type === 'terminal' && terminalTabPaneKey(tab) === parentPaneKey) ||
    parentPaneKey.startsWith(`${tab.id}:`)
  ) {
    return true
  }
  const parentSessionId = extractSessionIdFromPaneKey(parentPaneKey)
  if (!parentSessionId) {
    return false
  }
  return (
    (tab.type === 'agent-session' &&
      (tab.sessionId === parentSessionId || tab.replacesSessionId === parentSessionId)) ||
    structuredAgentSessionIdFromTabId(tab.id) === parentSessionId
  )
}

export function isProtectedActivityTab(
  row: ActivityCommandRow,
  tab: ActivitySessionTabInfo,
  botIndex?: ActivityBotIndex
): boolean {
  return isProtectedHomeTab(row, tab, botIndex) || isProtectedParentTab(row, tab)
}

function toMatchedActivityRowTab(
  matched: ActivitySessionTabInfo,
  tabs: readonly ActivitySessionTabInfo[]
): MatchedActivityRowTab {
  let isSplitTerminalPane = false
  if (matched.type === 'terminal') {
    const groupKey = splitTerminalGroupKey(matched)
    const siblingCount = tabs.filter(
      (tab) => tab.type === 'terminal' && splitTerminalGroupKey(tab) === groupKey
    ).length
    isSplitTerminalPane =
      siblingCount > 1 ||
      (matched.parentTabId !== undefined &&
        matched.id !== matched.parentTabId &&
        matched.id.includes('::'))
  }
  return {
    tabId: matched.id,
    isPinned: matched.isPinned === true,
    isSplitTerminalPane
  }
}

export function inspectActivityRowTabMatch(
  row: ActivityCommandRow,
  tabs: readonly ActivitySessionTabInfo[],
  botIndex?: ActivityBotIndex
): ActivityRowTabMatchInspection {
  const eligibleTabs = tabs.filter((tab) => !isProtectedActivityTab(row, tab, botIndex))
  const matched = resolveMatchedTab(row, eligibleTabs)
  if (matched) {
    if (isProtectedActivityTab(row, matched, botIndex)) {
      return { kind: 'protected' }
    }
    return {
      kind: 'matched',
      match: toMatchedActivityRowTab(matched, tabs),
      tab: matched
    }
  }
  const rawMatched = resolveMatchedTab(row, tabs)
  if (rawMatched && isProtectedActivityTab(row, rawMatched, botIndex)) {
    return { kind: 'protected' }
  }
  return { kind: 'missing' }
}

export function matchActivityRowTab(
  row: ActivityCommandRow,
  tabs: readonly ActivitySessionTabInfo[],
  botIndex?: ActivityBotIndex
): MatchedActivityRowTab | null {
  const inspection = inspectActivityRowTabMatch(row, tabs, botIndex)
  return inspection.kind === 'matched' ? inspection.match : null
}
