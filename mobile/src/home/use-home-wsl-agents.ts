import { useCallback, useMemo } from 'react'
import { useQueries, type QueryObserverResult } from '@tanstack/react-query'
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import { directPairingInstallationIds } from '../host-descriptors/direct-pairing-installations'
import { HOST_LIST_TARGET, NO_HOST_LIST_INPUT } from '../host-screen/catalog/host-list-queries'
import { hostObserverOptions } from '../query/host-query'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { homeWorktreeInfo, type HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import {
  homeWorktreeCountsQuery,
  type HomeWorktreeCounts
} from '../worktree/catalog/home-host-worktree-fetch'
import { homeWorktreeRead } from './home-worktree-read'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import {
  listRelayedHostsByDesktop,
  pickHomeRelayedHosts,
  withRelayedHostAgents,
  type HomeRelayedDesktopRead,
  type HomeRelayedHostPick
} from './home-wsl-host-agents'
import {
  HOME_RELAYED_FALLBACK_POLL_MS,
  homeRelayedHostRowsQuery,
  homeRelayedHostsQuery
} from './home-wsl-host-queries'

type HomeHost = { hostId: string; client: RpcClient | null }

export type HomeWorktreeAndRelayedState = Readonly<{
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  relayedPicks: readonly HomeRelayedHostPick[]
  relayedHostsByDesktop: Readonly<Record<string, readonly MobileRelayHost[]>>
}>

function directInstallationsForDesktop(desktopHostId: string): ReadonlySet<string> {
  return new Set(directPairingInstallationIds(desktopHostId))
}

/** Each desktop's own worktree info from its counts read, with all ready relayed sub-hosts' agents added. */
export function useHomeWorktreeInfo(
  homeHosts: readonly HomeHost[],
  isLive: (hostId: string, readAt: number) => boolean,
  subscribed: boolean
): HomeWorktreeAndRelayedState {
  const countsQueries = useMemo(
    () =>
      homeHosts.map((host) =>
        hostObserverOptions(
          homeWorktreeCountsQuery,
          host.client,
          host.hostId,
          HOST_LIST_TARGET,
          NO_HOST_LIST_INPUT
        )
      ),
    [homeHosts]
  )
  const combineCounts = useCallback(
    (results: QueryObserverResult<HomeWorktreeCounts>[]): Record<string, HostWorktreeInfo> => {
      const byHost: Record<string, HostWorktreeInfo> = {}
      homeHosts.forEach(({ hostId }, at) => {
        const result = results[at]
        const info = result && homeWorktreeInfo(hostId, homeWorktreeRead(result), isLive)
        if (info) {
          byHost[hostId] = info
        }
      })
      return byHost
    },
    [homeHosts, isLive]
  )
  const own = useQueries({ queries: countsQueries, combine: combineCounts, subscribed })
  return useHomeRelayedAgents(homeHosts, isLive, subscribed, own)
}

/** Adds all ready relayed sub-hosts' agents (WSL, SSH, remote orcad), event-driven or gently polled. */
function useHomeRelayedAgents(
  homeHosts: readonly HomeHost[],
  isLive: (hostId: string, readAt: number) => boolean,
  subscribed: boolean,
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
): HomeWorktreeAndRelayedState {
  const hostQueries = useMemo(
    () =>
      homeHosts.map((host) =>
        hostObserverOptions(
          homeRelayedHostsQuery,
          host.client,
          host.hostId,
          HOST_LIST_TARGET,
          NO_HOST_LIST_INPUT
        )
      ),
    [homeHosts]
  )
  // Only a read on the desktop's current connection lists its relayed sub-hosts.
  const combineHosts = useCallback(
    (results: QueryObserverResult<HomeRelayedDesktopRead>[]) => {
      const byDesktop: Record<string, HomeRelayedDesktopRead | undefined> = {}
      homeHosts.forEach(({ hostId }, at) => {
        const result = results[at]
        byDesktop[hostId] =
          result?.data && isLive(hostId, result.dataUpdatedAt) ? result.data : undefined
      })
      return byDesktop
    },
    [homeHosts, isLive]
  )
  const reads = useQueries({ queries: hostQueries, combine: combineHosts, subscribed })
  const desktopIds = useMemo(() => homeHosts.map((host) => host.hostId), [homeHosts])
  const picks = useMemo(
    () => pickHomeRelayedHosts(desktopIds, reads, directInstallationsForDesktop),
    [desktopIds, reads]
  )
  const relayedHostsByDesktop = useMemo(
    () => listRelayedHostsByDesktop(desktopIds, reads, directInstallationsForDesktop),
    [desktopIds, reads]
  )
  const rowQueries = useMemo(() => {
    const clients = new Map(homeHosts.map((host) => [host.hostId, host.client]))
    return picks.map((pick) => {
      const pushed = pick.supportsRowChanges && pick.host.rowChanges === true
      const refetchInterval: number | false =
        subscribed && !pushed ? HOME_RELAYED_FALLBACK_POLL_MS : false
      return {
        ...hostObserverOptions(
          homeRelayedHostRowsQuery,
          clients.get(pick.desktopHostId) ?? null,
          pick.desktopHostId,
          { exec: pick.host.hostId },
          { deltas: pick.supportsDeltas }
        ),
        staleTime: pushed ? Infinity : HOME_RELAYED_FALLBACK_POLL_MS,
        refetchInterval
      }
    })
  }, [homeHosts, picks, subscribed])
  const combineRows = useCallback(
    (results: QueryObserverResult<readonly Worktree[]>[]) =>
      picks.map((pick, at) => {
        const result = results[at]
        const live = result?.data !== undefined && isLive(pick.desktopHostId, result.dataUpdatedAt)
        return {
          rows: live ? result.data : undefined,
          catalogAvailable: live && !result.isError
        }
      }),
    [picks, isLive]
  )
  const rowStates = useQueries({ queries: rowQueries, combine: combineRows, subscribed })
  const mergedWorktreeInfo = useMemo(
    () =>
      withRelayedHostAgents(
        worktreeInfo,
        picks,
        rowStates.map((state) => state.rows),
        undefined,
        rowStates.map((state) => state.catalogAvailable)
      ),
    [worktreeInfo, picks, rowStates]
  )
  return useMemo(
    () => ({
      worktreeInfo: mergedWorktreeInfo,
      relayedPicks: picks,
      relayedHostsByDesktop
    }),
    [mergedWorktreeInfo, picks, relayedHostsByDesktop]
  )
}
