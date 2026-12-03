import { useDeferredValue, useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { getIndexedRepoMap } from '@/store/repos/repository-catalog-index'
import { getIndexedWorktreeMap } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import {
  selectDetectedWorktreesByRepo,
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { selectVisibleAgentOrchestration } from '@/runtime/agent-orchestration/visible-agent-orchestration'
import {
  getStructuredChatTabNames,
  subscribeStructuredChatTabNames
} from '@/runtime/native-chat/naming/structured-chat-name-observation'
import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { sameStructuredAgentSessionOwnerInputs } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { getAgentStatusEpochNow } from '@/lib/agent-status/evidence/agent-status-epoch-clock'
import { subscribeTranslationResourceVersion } from '@/i18n/translation-resource-version'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { botOfWorkspace } from '../../activity/inbox/activity-inbox-bot-workspace'
import { useOrderHeldWhileEngaged } from '../../sidebar/worktree-list/listing/use-order-hold'
import { buildGlobalSessions } from './build-global-sessions'
import type { GlobalSessionItem, GlobalSessionsProjection } from './global-session-types'

type GlobalSessionExternalSnapshot = {
  state: AppState
  chatNames: StructuredChatTabNames
  bots: readonly Bot[]
  version: number
}

const listeners = new Set<() => void>()
let detachSources: (() => void) | null = null
let externalSnapshot: GlobalSessionExternalSnapshot | null = null
let snapshotVersion = 0

function sameGlobalSessionStoreInputs(a: AppState, b: AppState): boolean {
  return (
    a.agentStatusEpoch === b.agentStatusEpoch &&
    a.agentStatusByPaneKey === b.agentStatusByPaneKey &&
    a.runtimeAgentOrchestrationByPaneKey === b.runtimeAgentOrchestrationByPaneKey &&
    a.remoteAgentOrchestrationByHost === b.remoteAgentOrchestrationByHost &&
    a.migrationUnsupportedByPtyId === b.migrationUnsupportedByPtyId &&
    a.tabsByWorktree === b.tabsByWorktree &&
    a.terminalLayoutsByTabId === b.terminalLayoutsByTabId &&
    a.ptyIdsByTabId === b.ptyIdsByTabId &&
    a.unifiedTabsByWorktree === b.unifiedTabsByWorktree &&
    a.structuredChatSleptAtByPaneKey === b.structuredChatSleptAtByPaneKey &&
    a.structuredChatLastMessageAtByPaneKey === b.structuredChatLastMessageAtByPaneKey &&
    a.sleepingAgentSessionsByPaneKey === b.sleepingAgentSessionsByPaneKey &&
    a.acknowledgedAgentsByPaneKey === b.acknowledgedAgentsByPaneKey &&
    a.manuallyUnreadTurnsByPaneKey === b.manuallyUnreadTurnsByPaneKey &&
    a.sessionCompletedAtByPaneKey === b.sessionCompletedAtByPaneKey &&
    a.lastSessionUserActivityAtByPaneKey === b.lastSessionUserActivityAtByPaneKey &&
    a.floatingWorkspacePath === b.floatingWorkspacePath &&
    a.getKnownWorktreeById === b.getKnownWorktreeById &&
    a.settings?.tabAutoGenerateTitle === b.settings?.tabAutoGenerateTitle &&
    sameStructuredAgentSessionOwnerInputs(a, b)
  )
}

function publishNextSnapshot(): void {
  snapshotVersion += 1
  externalSnapshot = {
    state: useAppStore.getState(),
    chatNames: getStructuredChatTabNames(),
    bots: readBots(),
    version: snapshotVersion
  }
  for (const listener of listeners) {
    listener()
  }
}

function subscribeGlobalSessionInputs(listener: () => void): () => void {
  if (listeners.size === 0) {
    const stops = [
      useAppStore.subscribe((next, prev) => {
        if (!sameGlobalSessionStoreInputs(prev, next)) {
          publishNextSnapshot()
        }
      }),
      subscribeStructuredChatTabNames(publishNextSnapshot),
      subscribeToBotChanges(publishNextSnapshot),
      subscribeTranslationResourceVersion(publishNextSnapshot)
    ]
    detachSources = () => stops.forEach((stop) => stop())
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      detachSources?.()
      detachSources = null
      externalSnapshot = null
    }
  }
}

function getGlobalSessionInputs(): GlobalSessionExternalSnapshot {
  if (!externalSnapshot) {
    externalSnapshot = {
      state: useAppStore.getState(),
      chatNames: getStructuredChatTabNames(),
      bots: readBots(),
      version: snapshotVersion
    }
  }
  return externalSnapshot
}

function reorderSessionsByIds(
  sessions: GlobalSessionItem[],
  orderedIds: readonly string[]
): GlobalSessionItem[] {
  if (
    orderedIds.length === sessions.length &&
    orderedIds.every((id, index) => sessions[index]?.paneKey === id)
  ) {
    return sessions
  }
  const byPaneKey = new Map(sessions.map((session) => [session.paneKey, session]))
  const reordered: GlobalSessionItem[] = []
  for (const id of orderedIds) {
    const session = byPaneKey.get(id)
    if (session) {
      reordered.push(session)
    }
  }
  return reordered
}

export function useGlobalSessions(
  args: {
    query?: string
    selectedPaneKey?: string | null
    showChildAgents?: boolean
    showBotSessions?: boolean
  } = {}
): GlobalSessionsProjection {
  const { query = '', selectedPaneKey = null } = args
  const storeShowChildAgents = useAppStore((s) => s.sessionsShowChildAgents)
  const storeShowBotSessions = useAppStore((s) => s.sessionsShowBotSessions)
  const showChildAgents = args.showChildAgents ?? storeShowChildAgents
  const showBotSessions = args.showBotSessions ?? storeShowBotSessions
  const t = useTranslate()
  const deferredQuery = useDeferredValue(query)
  const snapshot = useSyncExternalStore(subscribeGlobalSessionInputs, getGlobalSessionInputs)

  const projection = useMemo(() => {
    const { state, chatNames, bots } = snapshot
    const worktreesByRepo = selectWorktreesByRepo(state)
    // Read folder/detected worktree slices through the canonical selectors so worktree lookup stays current.
    void selectFolderWorkspaces(state)
    void selectDetectedWorktreesByRepo(state)
    return buildGlobalSessions({
      agentStatusByPaneKey: state.agentStatusByPaneKey,
      runtimeAgentOrchestrationByPaneKey: selectVisibleAgentOrchestration(state),
      migrationUnsupportedByPtyId: state.migrationUnsupportedByPtyId,
      tabsByWorktree: state.tabsByWorktree,
      terminalLayoutsByTabId: state.terminalLayoutsByTabId,
      ptyIdsByTabId: state.ptyIdsByTabId,
      unifiedTabsByWorktree: state.unifiedTabsByWorktree,
      structuredChatSleptAtByPaneKey: state.structuredChatSleptAtByPaneKey,
      sleepingAgentSessionsByPaneKey: state.sleepingAgentSessionsByPaneKey,
      chatNames,
      repos: state.repos,
      repoMap: getIndexedRepoMap(state.repos),
      worktreeMap: getIndexedWorktreeMap(worktreesByRepo),
      resolveWorktree: state.getKnownWorktreeById,
      resolveBotForWorkspace:
        bots.length > 0 ? (worktree) => botOfWorkspace(state, bots, worktree) : undefined,
      acknowledgedAgentsByPaneKey: state.acknowledgedAgentsByPaneKey,
      manuallyUnreadTurnsByPaneKey: state.manuallyUnreadTurnsByPaneKey,
      sessionCompletedAtByPaneKey: state.sessionCompletedAtByPaneKey,
      lastSessionUserActivityAtByPaneKey: state.lastSessionUserActivityAtByPaneKey,
      hostLastMessageAtByPaneKey: state.structuredChatLastMessageAtByPaneKey,
      generatedTitlesEnabled: state.settings?.tabAutoGenerateTitle === true,
      showChildAgents,
      showBotSessions,
      selectedPaneKey,
      query: deferredQuery,
      now: getAgentStatusEpochNow(state.agentStatusEpoch),
      t
    })
  }, [snapshot, showChildAgents, showBotSessions, selectedPaneKey, deferredQuery, t])

  const activeIds = useMemo(
    () => projection.activeSessions.map((session) => session.paneKey),
    [projection.activeSessions]
  )
  const heldActiveIds = useOrderHeldWhileEngaged(activeIds, 'recent', 'sessions')
  const activeSessions = useMemo(
    () => reorderSessionsByIds(projection.activeSessions, heldActiveIds),
    [projection.activeSessions, heldActiveIds]
  )

  const completedIds = useMemo(
    () => projection.completedSessions.map((session) => session.paneKey),
    [projection.completedSessions]
  )
  const heldCompletedIds = useOrderHeldWhileEngaged(completedIds, 'recent', 'sessions')
  const completedSessions = useMemo(
    () => reorderSessionsByIds(projection.completedSessions, heldCompletedIds),
    [projection.completedSessions, heldCompletedIds]
  )

  return useMemo(
    () => ({
      allSessions: projection.allSessions,
      activeSessions,
      completedSessions
    }),
    [projection.allSessions, activeSessions, completedSessions]
  )
}
