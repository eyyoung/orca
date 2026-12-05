// Multi-host Global Sessions hook for mobile Home: orchestrates live feeds, offline cache,
// three-tier completion sync, filtering, 5s Undo, and held-order sorting for Stage 4 UI.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { recomputeOn } from '../../hooks/recompute-on'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { HomeComputerBots } from '../bots/home-bots-query'
import {
  hydrateHomeActivityMarks,
  processHomeActivityMarksCoordinator
} from './home-activity-marks-sync'
import {
  type HomeGlobalSessionFilters,
  type HomeGlobalSessionItem,
  type HomeGlobalSessionsProjection,
  type HomeSessionCompletionTarget,
  type HomeSessionCompletionUndoBatch,
  type HomeSessionTarget,
  homeSessionTargetKey
} from './home-global-session-types'
import {
  buildHomeActivityMarkDescriptors,
  buildHomeBotsByTargetKey,
  fuseAllLiveTargetGlobalSessions,
  hasLoadedTargetWorktrees
} from './home-global-sessions-inputs'
import { homeSessionTabsFeed } from './home-session-tabs-feed'
import { hydrateHomeSessionsCache, processHomeSessionsCache } from './home-sessions-cache'
import { projectHomeGlobalSessions } from './project-home-global-sessions'
import { useHeldSessionOrder, useHomeSessionActions } from './use-home-session-actions'
import type { HomeSessionTargetFeeds } from './use-home-session-target-feeds'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HostCapsInfo } from './home-session-target-subscriptions'

export { useHeldSessionOrder }

export type UseHomeGlobalSessionsArgs = Readonly<{
  hosts: readonly { id: string; name: string }[]
  homeHosts: readonly { hostId: string; client: RpcClient | null }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  botsByHost?: Readonly<Record<string, HomeComputerBots | undefined>>
  targetFeeds: HomeSessionTargetFeeds
  now: number
  subscribed: boolean
  initialFilters?: HomeGlobalSessionFilters
}>

export type HomeGlobalSessionsHandle = Readonly<{
  projection: HomeGlobalSessionsProjection
  targets: readonly HomeSessionTarget[]
  pairedCapsByHostId: ReadonlyMap<string, HostCapsInfo>
  childCapsByTargetKey: ReadonlyMap<string, HostCapsInfo>
  relayedWorktreesByTargetKey: ReadonlyMap<string, readonly Worktree[]>
  allSessions: readonly HomeGlobalSessionItem[]
  activeSessions: readonly HomeGlobalSessionItem[]
  completedSessions: readonly HomeGlobalSessionItem[]
  hostOptions: HomeGlobalSessionsProjection['hostOptions']
  activeCount: number
  completedCount: number
  needsAttentionCount: number
  unreadCount: number
  filters: HomeGlobalSessionFilters
  setFilters: (
    update:
      | HomeGlobalSessionFilters
      | ((previous: HomeGlobalSessionFilters) => HomeGlobalSessionFilters)
  ) => void
  markCompleted: (
    targets: HomeSessionCompletionTarget | readonly HomeSessionCompletionTarget[]
  ) => boolean
  reopenSession: (
    targets: HomeSessionCompletionTarget | readonly HomeSessionCompletionTarget[]
  ) => boolean
  undoBatch: () => boolean
  dismissUndoBatch: () => void
  pendingUndoBatch: HomeSessionCompletionUndoBatch | null
  orderHeld: boolean
  holdOrder: (held: boolean) => void
  noteLocalSessionSent: (sessionKey: string, at?: number) => void
  refreshSessions: () => Promise<void>
}>

export function useHomeGlobalSessions(args: UseHomeGlobalSessionsArgs): HomeGlobalSessionsHandle {
  const {
    hosts,
    hostStates,
    worktreeInfo,
    botsByHost,
    targetFeeds,
    now,
    subscribed,
    initialFilters
  } = args
  const cacheStore = processHomeSessionsCache()
  const marksCoordinator = processHomeActivityMarksCoordinator()

  const cacheState = useSyncExternalStore(
    cacheStore.subscribe,
    cacheStore.getSnapshot,
    cacheStore.getSnapshot
  )
  const marksVersion = useSyncExternalStore(
    marksCoordinator.subscribe,
    marksCoordinator.getVersion,
    marksCoordinator.getVersion
  )

  const [filters, setFilters] = useState<HomeGlobalSessionFilters>(() => initialFilters ?? {})
  const [orderHeld, setOrderHeld] = useState(false)

  const hostIds = useMemo(() => hosts.map((host) => host.id), [hosts])
  const hostIdsKey = hostIds.join('\n')

  useEffect(() => {
    if (hostIds.length === 0) {
      return
    }
    void hydrateHomeSessionsCache(hostIds)
    void hydrateHomeActivityMarks(hostIds)
  }, [hostIdsKey, hostIds])

  const {
    targets,
    pairedCapsByHostId,
    childCapsByTargetKey,
    relayedHostsByPairedHostId,
    relayedWorktreesByTargetKey,
    lineageByTargetKey,
    feedDataVersion
  } = targetFeeds

  const targetsRef = useRef(targets)
  useEffect(() => {
    targetsRef.current = targets
  }, [targets])

  useEffect(() => {
    if (!subscribed) {
      return
    }
    marksCoordinator.syncTargets(
      buildHomeActivityMarkDescriptors(targets, pairedCapsByHostId, childCapsByTargetKey)
    )
  }, [subscribed, targets, pairedCapsByHostId, childCapsByTargetKey, marksCoordinator])

  const actions = useHomeSessionActions(marksCoordinator)
  const botsByTargetKey = useMemo(() => buildHomeBotsByTargetKey(botsByHost), [botsByHost])

  const liveSessionsByTargetKey = useMemo(
    () =>
      recomputeOn([feedDataVersion, marksVersion], () =>
        fuseAllLiveTargetGlobalSessions({
          targets,
          worktreeInfo,
          relayedWorktreesByTargetKey,
          lineageByTargetKey,
          botsByTargetKey,
          getCompletedAt: (targetKey, paneKey) =>
            marksCoordinator.getCompletedAt(targetKey, paneKey),
          localLastSentAtByKey: actions.localLastSentAtByKey,
          now
        })
      ),
    [
      feedDataVersion,
      marksVersion,
      targets,
      worktreeInfo,
      relayedWorktreesByTargetKey,
      lineageByTargetKey,
      botsByTargetKey,
      actions.localLastSentAtByKey,
      marksCoordinator,
      now
    ]
  )

  useEffect(() => {
    if (!subscribed) {
      return
    }
    for (const target of targets) {
      const live = liveSessionsByTargetKey.get(target.targetKey)
      // Wait for worktree.ps / relayed rows before persisting so a fast tabs census never caches blank repo names.
      if (
        !live ||
        !hasLoadedTargetWorktrees({ target, worktreeInfo, relayedWorktreesByTargetKey })
      ) {
        continue
      }
      cacheStore.recordLiveTargetSessions({
        targetKey: target.targetKey,
        hostId: target.hostId,
        executionHostId: target.executionHostId,
        hostLabel: target.hostLabel,
        ...(target.parentHostLabel ? { parentHostLabel: target.parentHostLabel } : {}),
        isRelayed: target.isRelayed,
        sessions: live
      })
    }
    for (const [pairedHostId, relayedList] of relayedHostsByPairedHostId) {
      if (hostStates[pairedHostId] !== 'connected') {
        continue
      }
      const activeRelayedKeys = new Set(
        relayedList
          .filter((entry) => entry.relay === 'ready')
          .map((entry) => homeSessionTargetKey(pairedHostId, entry.hostId))
      )
      cacheStore.pruneRelayedTargets(pairedHostId, activeRelayedKeys)
    }
  }, [
    subscribed,
    targets,
    liveSessionsByTargetKey,
    worktreeInfo,
    relayedWorktreesByTargetKey,
    relayedHostsByPairedHostId,
    hostStates,
    cacheStore
  ])

  const projection = useMemo(
    () =>
      recomputeOn([marksVersion], () =>
        projectHomeGlobalSessions({
          targets,
          liveSessionsByTargetKey,
          cachedTargetsByKey: cacheState.targetsByKey,
          getCompletedAt: (targetKey, paneKey) =>
            marksCoordinator.getCompletedAt(targetKey, paneKey),
          filters
        })
      ),
    [
      targets,
      liveSessionsByTargetKey,
      cacheState.targetsByKey,
      marksVersion,
      marksCoordinator,
      filters
    ]
  )

  const activeSessions = useHeldSessionOrder(projection.activeSessions, orderHeld)
  const completedSessions = useHeldSessionOrder(projection.completedSessions, orderHeld)

  const refreshSessions = useCallback(async (): Promise<void> => {
    marksCoordinator.refreshAllEndpoints()
    await Promise.all(
      targetsRef.current.map((target) =>
        target.connected && target.client
          ? homeSessionTabsFeed(target.client)
              .refresh()
              .catch(() => undefined)
          : Promise.resolve()
      )
    )
  }, [marksCoordinator])

  return useMemo(
    () => ({
      projection,
      targets,
      pairedCapsByHostId,
      childCapsByTargetKey,
      relayedWorktreesByTargetKey,
      allSessions: projection.allSessions,
      activeSessions,
      completedSessions,
      hostOptions: projection.hostOptions,
      activeCount: activeSessions.length,
      completedCount: completedSessions.length,
      needsAttentionCount: projection.needsAttentionCount,
      unreadCount: projection.unreadCount,
      filters,
      setFilters,
      markCompleted: actions.markCompleted,
      reopenSession: actions.reopenSession,
      undoBatch: actions.undoBatch,
      dismissUndoBatch: actions.dismissUndoBatch,
      pendingUndoBatch: actions.pendingUndoBatch,
      orderHeld,
      holdOrder: setOrderHeld,
      noteLocalSessionSent: actions.noteLocalSessionSent,
      refreshSessions
    }),
    [
      projection,
      targets,
      pairedCapsByHostId,
      childCapsByTargetKey,
      relayedWorktreesByTargetKey,
      activeSessions,
      completedSessions,
      filters,
      actions,
      orderHeld,
      refreshSessions
    ]
  )
}
