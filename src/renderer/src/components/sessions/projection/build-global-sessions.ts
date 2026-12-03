import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { isPaneSleepRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import {
  chatPaneKey,
  chatPaneKeySessionId
} from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { migrationUnsupportedToAgentStatusEntry } from '../../../../../shared/agent-status/presentation/migration-unsupported-agent-entry'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { makePaneKey, parsePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import { collectLeafIds } from '../../../../../shared/workspace-layout/terminal-topology/terminal-pane-layout-tree'
import type { Worktree } from '../../../../../shared/worktree/types'
import { buildActivityTabHostIndex } from '../../activity/events/activity-event-builder-context'
import { isActivitySearchQueryTooLarge } from '../../activity/thread-list/activity-thread-grouping'
import {
  buildGlobalSessionItem,
  type GlobalSessionBuildContext
} from './global-session-item-builder'
import {
  compareGlobalSessions,
  matchesSessionSearchQuery,
  resolveLaunchAgentLeafId,
  terminalTabFromChatTab
} from './global-session-scoring'
import type {
  BuildGlobalSessionsArgs,
  GlobalSessionItem,
  GlobalSessionsProjection
} from './global-session-types'

export {
  compareGlobalSessions,
  computeReopenActivityAt,
  computeSessionSortAt,
  isSessionCompleted
} from './global-session-scoring'

const EMPTY_CHAT_NAMES: StructuredChatTabNames = new Map()
const EMPTY_REPO_MAP: ReadonlyMap<string, Repo> = new Map()
const EMPTY_WORKTREE_MAP: ReadonlyMap<string, Worktree> = new Map()
const EMPTY_PTY_IDS: Record<string, string[]> = {}

export function buildGlobalSessions(args: BuildGlobalSessionsArgs): GlobalSessionsProjection {
  const showChildAgents = args.showChildAgents === true
  const showBotSessions = args.showBotSessions === true
  const selectedPaneKey = args.selectedPaneKey ?? null
  const chatNames = args.chatNames ?? EMPTY_CHAT_NAMES
  const ctx: GlobalSessionBuildContext = {
    buildArgs: args,
    now: args.now ?? Date.now(),
    generatedTitlesEnabled: args.generatedTitlesEnabled === true,
    repoMap:
      args.repoMap ??
      (args.repos ? new Map(args.repos.map((repo) => [repo.id, repo])) : EMPTY_REPO_MAP),
    worktreeMap: args.worktreeMap ?? EMPTY_WORKTREE_MAP,
    ptyIdsByTabId: args.ptyIdsByTabId ?? EMPTY_PTY_IDS,
    tabHostIndex: buildActivityTabHostIndex(args.unifiedTabsByWorktree)
  }

  const seenPaneKeys = new Set<string>()
  const allSessions: GlobalSessionItem[] = []

  for (const [worktreeId, tabs] of Object.entries(args.unifiedTabsByWorktree ?? {})) {
    for (const tab of tabs) {
      if (tab.contentType !== 'agent-session') {
        continue
      }
      const paneKey = chatPaneKey(tab.entityId)
      if (seenPaneKeys.has(paneKey)) {
        continue
      }
      seenPaneKeys.add(paneKey)
      allSessions.push(
        buildGlobalSessionItem(ctx, {
          paneKey,
          kind: 'agent-session',
          sessionId: tab.entityId,
          tabId: tab.id,
          leafId: null,
          worktreeId,
          tab: terminalTabFromChatTab(tab, chatNames),
          explicitHostId: tab.executionHostId,
          rawEntry: args.agentStatusByPaneKey.get(paneKey) ?? null,
          fallbackAgentType: tab.agentSessionAgent,
          sleeping: typeof args.structuredChatSleptAtByPaneKey?.[paneKey] === 'number'
        })
      )
    }
  }

  const openTerminalTabsById = new Map<string, { worktreeId: string; tab: TerminalTab }>()
  const openLeafIdsByTabId = new Map<string, readonly string[]>()
  for (const [worktreeId, tabs] of Object.entries(args.tabsByWorktree)) {
    for (const tab of tabs) {
      if (openTerminalTabsById.has(tab.id)) {
        continue
      }
      openTerminalTabsById.set(tab.id, { worktreeId, tab })
      const layout = args.terminalLayoutsByTabId?.[tab.id]
      if (layout?.root) {
        openLeafIdsByTabId.set(tab.id, collectLeafIds(layout.root))
      }
    }
  }

  const resolveOpenTerminalPane = (paneKey: string) => {
    if (seenPaneKeys.has(paneKey) || chatPaneKeySessionId(paneKey) !== null) {
      return null
    }
    const parsed = parsePaneKey(paneKey)
    if (!parsed) {
      return null
    }
    const tabContext = openTerminalTabsById.get(parsed.tabId)
    if (!tabContext) {
      return null
    }
    const leafIds = openLeafIdsByTabId.get(parsed.tabId)
    if (leafIds && leafIds.length > 0 && !leafIds.includes(parsed.leafId)) {
      return null
    }
    return { parsed, tabContext }
  }

  const isSleepingRecord = (paneKey: string): boolean => {
    const rec = args.sleepingAgentSessionsByPaneKey?.[paneKey]
    return rec !== undefined && isPaneSleepRecord(rec)
  }

  const unsupportedByPaneKey = new Map<string, { ptyId: string; entry: AgentStatusEntry }>()
  for (const unsupported of Object.values(args.migrationUnsupportedByPtyId ?? {})) {
    const entry = migrationUnsupportedToAgentStatusEntry(unsupported)
    if (entry) {
      unsupportedByPaneKey.set(entry.paneKey, { ptyId: unsupported.ptyId, entry })
    }
  }

  const matchedTabIds = new Set<string>()
  for (const [paneKey, entry] of args.agentStatusByPaneKey.entries()) {
    const open = resolveOpenTerminalPane(paneKey)
    if (!open) {
      continue
    }
    seenPaneKeys.add(paneKey)
    matchedTabIds.add(open.parsed.tabId)
    const unsupported = unsupportedByPaneKey.get(paneKey)
    allSessions.push(
      buildGlobalSessionItem(ctx, {
        paneKey,
        kind: 'terminal',
        sessionId: entry.providerSession?.id ?? null,
        tabId: open.parsed.tabId,
        leafId: open.parsed.leafId,
        worktreeId: open.tabContext.worktreeId,
        tab: open.tabContext.tab,
        rawEntry: entry,
        fallbackAgentType: open.tabContext.tab.launchAgent,
        migrationUnsupportedPtyId: unsupported?.ptyId,
        sleeping: Boolean(entry.paneSleep || isSleepingRecord(paneKey))
      })
    )
  }

  for (const [paneKey, unsupported] of unsupportedByPaneKey.entries()) {
    const open = resolveOpenTerminalPane(paneKey)
    if (!open) {
      continue
    }
    seenPaneKeys.add(paneKey)
    matchedTabIds.add(open.parsed.tabId)
    allSessions.push(
      buildGlobalSessionItem(ctx, {
        paneKey,
        kind: 'terminal',
        sessionId: unsupported.entry.providerSession?.id ?? null,
        tabId: open.parsed.tabId,
        leafId: open.parsed.leafId,
        worktreeId: open.tabContext.worktreeId,
        tab: open.tabContext.tab,
        rawEntry: unsupported.entry,
        fallbackAgentType: open.tabContext.tab.launchAgent,
        migrationUnsupportedPtyId: unsupported.ptyId,
        sleeping: isSleepingRecord(paneKey)
      })
    )
  }

  for (const [paneKey, sleepingSession] of Object.entries(
    args.sleepingAgentSessionsByPaneKey ?? {}
  )) {
    const open = resolveOpenTerminalPane(paneKey)
    if (!open) {
      continue
    }
    seenPaneKeys.add(paneKey)
    matchedTabIds.add(open.parsed.tabId)
    allSessions.push(
      buildGlobalSessionItem(ctx, {
        paneKey,
        kind: 'terminal',
        sessionId: sleepingSession.providerSession?.id ?? null,
        tabId: open.parsed.tabId,
        leafId: open.parsed.leafId,
        worktreeId: open.tabContext.worktreeId,
        tab: open.tabContext.tab,
        rawEntry: null,
        fallbackAgentType: sleepingSession.agent ?? open.tabContext.tab.launchAgent,
        sleeping: isPaneSleepRecord(sleepingSession)
      })
    )
  }

  for (const [tabId, tabContext] of openTerminalTabsById.entries()) {
    const { tab, worktreeId } = tabContext
    if (tab.launchAgent === undefined) {
      continue
    }
    const launchLeafId = resolveLaunchAgentLeafId(
      tab,
      args.terminalLayoutsByTabId?.[tabId],
      openLeafIdsByTabId.get(tabId) ?? []
    )
    if (!launchLeafId) {
      continue
    }
    const paneKey = makePaneKey(tabId, launchLeafId)
    if (
      seenPaneKeys.has(paneKey) ||
      (matchedTabIds.has(tabId) && tab.agentLaunchPane?.leafId !== launchLeafId)
    ) {
      continue
    }
    seenPaneKeys.add(paneKey)
    allSessions.push(
      buildGlobalSessionItem(ctx, {
        paneKey,
        kind: 'terminal',
        sessionId: null,
        tabId,
        leafId: launchLeafId,
        worktreeId,
        tab,
        rawEntry: null,
        fallbackAgentType: tab.launchAgent,
        sleeping: false
      })
    )
  }

  allSessions.sort(compareGlobalSessions)

  const rawQuery = args.query ?? ''
  const searchTokens = isActivitySearchQueryTooLarge(rawQuery)
    ? null
    : rawQuery
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter((token) => token.length > 0)

  const activeSessions: GlobalSessionItem[] = []
  const completedSessions: GlobalSessionItem[] = []
  for (const session of allSessions) {
    if (
      (!showChildAgents &&
        session.isChildAgent &&
        !session.needsAttention &&
        session.paneKey !== selectedPaneKey) ||
      (!showBotSessions &&
        session.isBotSession &&
        !session.needsAttention &&
        session.paneKey !== selectedPaneKey) ||
      searchTokens === null ||
      !matchesSessionSearchQuery(session, searchTokens)
    ) {
      continue
    }
    if (session.isCompleted) {
      completedSessions.push(session)
    } else {
      activeSessions.push(session)
    }
  }

  return { allSessions, activeSessions, completedSessions }
}
