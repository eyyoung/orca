import { useRouter, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  replaceEqualDeep,
  useQueries,
  useQueryClient,
  type QueryObserverResult
} from '@tanstack/react-query'
import { warmUpWebShell } from '../../modules/orca-mobile-web-shell/src/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { buildActivityBotIndex } from '../activity/activity-bot-resolution'
import {
  computeActivityBadgeRollup,
  type ActivityCommandInput
} from '../activity/activity-command-model'
import { useActivityMarks } from '../activity/mobile-activity-marks-store'
import { useHomeBotChatTrees } from '../activity/use-home-bot-chat-trees'
import { usePendingClosedActivityKeys } from '../activity/use-pending-closed-activity-keys'
import { useHomeStructuredStatusOverlay } from '../activity/use-home-structured-status-overlay'
import { useHostAcknowledgedReads } from '../activity/use-host-acknowledged-reads'
import { useAgentActivityWrites } from '../agents/use-agent-activity-writes'
import { accountsSnapshotOptions } from '../accounts/accounts-snapshot-stream'
import type { AccountsSnapshot } from '../accounts/accounts-snapshot'
import { HOST_LIST_TARGET, NO_HOST_LIST_INPUT } from '../host-screen/catalog/host-list-queries'
import { useNow } from '../hooks/use-now'
import {
  loadMobileOnboardingSteps,
  mobileOnboardingDestination
} from '../onboarding/mobile-onboarding-plan'
import {
  selectConnectableHostProfiles,
  sortHostsByLastConnected
} from '../host-catalog/host-catalog-selection'
import { loadHostCatalog } from '../host-catalog/host-store'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { hostObserverOptions, type HostQuery } from '../query/host-query'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { homeStatsQuery } from '../stats/home-stats-summary-read'
import { totalHomeStats, type HomeStatsRow } from '../stats/home-stats-total'
import { useHomeBots } from './bots/use-home-bots'
import { projectHomeHostConnections } from './home-host-connection-projection'
import { withRelayedHostBotAttribution } from './home-wsl-host-agents'
import { useHomeAgentRefresh } from './use-home-agent-refresh'
import { useHomeStoredCountsRestore } from './use-home-stored-counts-restore'
import { useHomeUnreachableHosts } from './use-home-unreachable-hosts'
import { useMobileHomeHostConnections } from './use-mobile-home-host-connections'
import { useHomeWorktreeInfo } from './use-home-wsl-agents'

export type MobileHomeData = ReturnType<typeof useMobileHomeData>

// A paired desktop with its client, or none while Home holds no connection to it (disconnected, never opened).
type HomeHost = { hostId: string; client: RpcClient | null }

const homeQueryOptions = <TData>(
  query: HostQuery<typeof NO_HOST_LIST_INPUT, TData>,
  host: HomeHost
) => hostObserverOptions(query, host.client, host.hostId, HOST_LIST_TARGET, NO_HOST_LIST_INPUT)

export function useMobileHomeData() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [hostCatalog, setHostCatalog] = useState<HostCatalogEntry[]>([])
  const [hostCatalogLoaded, setHostCatalogLoaded] = useState(false)
  const onboardingCheckedRef = useRef(false)
  const [homeFocused, setHomeFocused] = useState(false)
  const hosts = useMemo(() => selectConnectableHostProfiles(hostCatalog), [hostCatalog])
  const connections = useMobileHomeHostConnections(hosts, hostCatalog)
  const { allClients, hostLastConnected, hostStates } = connections
  const homeHosts = useMemo((): HomeHost[] => {
    const clients = new Map(allClients.map((entry) => [entry.hostId, entry.client]))
    return hosts.map((host) => ({ hostId: host.id, client: clients.get(host.id) ?? null }))
  }, [hosts, allClients])

  const isLive = useCallback(
    (hostId: string, readAt: number): boolean => {
      const connectedAt = hostLastConnected[hostId]
      return connectedAt != null && readAt >= connectedAt
    },
    [hostLastConnected]
  )

  const storedCountsSettled = useHomeStoredCountsRestore(
    queryClient,
    hostCatalog,
    hostCatalogLoaded
  )
  const { worktreeInfo, relayedPicks, relayedHostsByDesktop } = useHomeWorktreeInfo(
    homeHosts,
    isLive,
    homeFocused
  )
  const statsQueries = useMemo(
    () => homeHosts.map((host) => homeQueryOptions(homeStatsQuery, host)),
    [homeHosts]
  )
  const combineStats = useCallback(
    (results: QueryObserverResult<HomeStatsRow>[]): Record<string, HomeStatsRow> =>
      Object.fromEntries(homeHosts.map(({ hostId }, at) => [hostId, results[at]?.data])),
    [homeHosts]
  )
  const statsByHost = useQueries({
    queries: statsQueries,
    combine: combineStats,
    subscribed: homeFocused
  })
  const accountsQueries = useMemo(
    () => homeHosts.map(({ hostId }) => accountsSnapshotOptions(hostId)),
    [homeHosts]
  )
  const combineAccounts = useCallback(
    (results: QueryObserverResult<AccountsSnapshot | null>[]): Record<string, AccountsSnapshot> => {
      const byHost: Record<string, AccountsSnapshot> = {}
      homeHosts.forEach(({ hostId }, at) => {
        const result = results[at]
        if (
          result?.data &&
          hostStates[hostId] === 'connected' &&
          isLive(hostId, result.dataUpdatedAt)
        ) {
          byHost[hostId] = result.data
        }
      })
      return byHost
    },
    [homeHosts, hostStates, isLive]
  )
  const accountsByHost = useQueries({
    queries: accountsQueries,
    combine: combineAccounts,
    subscribed: homeFocused
  })

  useEffect(() => {
    if (hosts.length > 0) {
      warmUpWebShell()
    }
  }, [hosts.length])

  useFocusEffect(
    useCallback(() => {
      let stale = false
      setHomeFocused(true)
      void loadHostCatalog()
        .catch((): HostCatalogEntry[] | null => null)
        .then(async (catalog) => {
          if (stale) {
            return
          }
          setHostCatalogLoaded(true)
          if (!catalog) {
            return
          }
          setHostCatalog((previous) => replaceEqualDeep(previous, catalog))
          if (catalog.length === 0 || onboardingCheckedRef.current) {
            return
          }
          onboardingCheckedRef.current = true
          const steps = await loadMobileOnboardingSteps()
          if (!stale && steps.length > 0) {
            router.replace(mobileOnboardingDestination(steps))
          }
        })
      return () => {
        stale = true
        setHomeFocused(false)
      }
    }, [router])
  )

  const sortedHosts = useMemo(() => sortHostsByLastConnected(hosts), [hosts])
  const sortedHostCatalog = useMemo(() => sortHostsByLastConnected(hostCatalog), [hostCatalog])
  const now = useNow(30_000, homeFocused)

  const activityMarks = useActivityMarks()
  useHostAcknowledgedReads(allClients, hostStates, hostLastConnected, homeFocused)
  const connectedHosts = useMemo(
    () => sortedHosts.filter((host) => hostStates[host.id] === 'connected'),
    [sortedHosts, hostStates]
  )
  const hostIds = useMemo(() => hosts.map((host) => host.id), [hosts])
  const stats = useMemo(() => totalHomeStats(statsByHost, hostIds), [statsByHost, hostIds])
  const hostConnections = useMemo(() => projectHomeHostConnections(allClients), [allClients])
  const { autoConnectHostIds, hostAttempts } = connections
  const unreachableHosts = useHomeUnreachableHosts(
    hosts,
    { autoConnectHostIds, hostAttempts, hostConnections, hostLastConnected, hostStates },
    now
  )
  const bots = useHomeBots({
    homeHosts,
    hosts: sortedHosts,
    hostStates,
    unreachableHosts,
    worktreeInfo,
    now,
    subscribed: homeFocused
  })
  const activityBotIndex = useMemo(() => buildActivityBotIndex(bots.computers), [bots.computers])
  const attributedWorktreeInfo = useMemo(
    () => withRelayedHostBotAttribution(worktreeInfo, activityBotIndex),
    [worktreeInfo, activityBotIndex]
  )
  const botChatTrees = useHomeBotChatTrees({
    homeHosts,
    computers: bots.computers,
    homeFocused
  })
  const relayedLabels = useMemo(() => {
    const map = new Map<string, string>()
    for (const pick of relayedPicks) {
      map.set(`${pick.desktopHostId}\n${pick.host.hostId}`, pick.host.label)
    }
    for (const computer of bots.computers) {
      const label = bots.labels.get(computer.key)
      if (computer.executionHost !== LOCAL_EXECUTION_HOST_ID && label) {
        map.set(`${computer.pairedHostId}\n${computer.executionHost}`, label)
      }
    }
    return map
  }, [relayedPicks, bots.computers, bots.labels])

  const structuredOverlay = useHomeStructuredStatusOverlay({
    clients: allClients,
    hostStates,
    relayedPicks,
    worktreeInfo: attributedWorktreeInfo,
    homeFocused,
    botIndex: activityBotIndex
  })
  const { refetchHostAgents, refreshAgents } = useHomeAgentRefresh(
    queryClient,
    allClients,
    relayedPicks
  )
  const agentActivity = useAgentActivityWrites(allClients, refetchHostAgents)
  const { pendingActivity } = agentActivity
  const { pendingClosedKeys, addPendingClosedKey, removePendingClosedKey } =
    usePendingClosedActivityKeys(attributedWorktreeInfo)

  const activityCommandInput = useMemo<ActivityCommandInput>(
    () => ({
      hosts: sortedHosts,
      hostStates,
      worktreeInfo: attributedWorktreeInfo,
      now,
      pendingActivity,
      marks: activityMarks,
      statusByRowKey: structuredOverlay.statusByRowKey,
      lastMessageCache: structuredOverlay.lastMessageCache,
      botIndex: activityBotIndex,
      botChatTrees,
      pendingClosedKeys,
      relayedLabels
    }),
    [
      sortedHosts,
      hostStates,
      attributedWorktreeInfo,
      now,
      pendingActivity,
      activityMarks,
      structuredOverlay,
      activityBotIndex,
      botChatTrees,
      pendingClosedKeys,
      relayedLabels
    ]
  )
  const activityBadges = useMemo(
    () => computeActivityBadgeRollup(activityCommandInput),
    [activityCommandInput]
  )
  const homeListsReady =
    hostCatalogLoaded &&
    (hostCatalog.length === 0 ||
      storedCountsSettled ||
      sortedHosts.every((host) => worktreeInfo[host.id] !== undefined))

  return {
    ...connections,
    accountsByHost,
    activityBotIndex,
    activityCommandInput,
    activityNeedsYouCount: activityBadges.totalNeedsYou,
    addPendingClosedKey,
    applyAgentActivity: agentActivity.apply,
    clearLocalWithUndo: agentActivity.clearLocalWithUndo,
    restoreClearedLocal: agentActivity.restoreClearedLocal,
    bots,
    connectedHosts,
    hostCatalog,
    hostCatalogLoaded,
    homeFocused,
    homeListsReady,
    hostConnections,
    needsYouByHost: activityBadges.needsYouByHost,
    needsYouByRelayedHost: activityBadges.needsYouByRelayedHost,
    refetchHostAgents,
    refreshAgents,
    relayedHostsByDesktop,
    relayedPicks,
    removePendingClosedKey,
    router,
    setHostCatalog,
    sortedHostCatalog,
    sortedHosts,
    stats,
    unreachableHosts,
    worktreeInfo: attributedWorktreeInfo
  }
}
