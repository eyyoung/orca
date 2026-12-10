import { useCallback, useMemo } from 'react'
import {
  useQueries,
  useQueryClient,
  type QueryObserverResult,
  type UseQueryOptions
} from '@tanstack/react-query'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import type { MobileRelayHost } from '../../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import {
  HOST_LIST_TARGET,
  hostRepoCatalogQuery,
  NO_HOST_LIST_INPUT,
  relayedHostRepoCatalogQuery,
  type HostRepoCatalog
} from '../../host-screen/catalog/host-list-queries'
import { hostObserverOptions } from '../../query/host-query'
import type { HostQueryKey } from '../../query/host-query-key'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { HomeRelayedHostPick } from '../home-wsl-host-agents'
import { makeSessionsHostTargetKey } from './sessions-host-targets'
import type { SessionsRepoCatalogSnapshot } from './sessions-grouping-types'

const MAX_RELAYED_REPO_READS_PER_DESKTOP = 2

type QueueWaiter = () => void
type DesktopQueue = { active: number; waiting: QueueWaiter[] }
const desktopQueues = new Map<string, DesktopQueue>()

async function enqueueDesktopRepoRead<T>(
  desktopHostId: string,
  task: () => Promise<T>
): Promise<T> {
  let queue = desktopQueues.get(desktopHostId)
  if (!queue) {
    queue = { active: 0, waiting: [] }
    desktopQueues.set(desktopHostId, queue)
  }
  if (queue.active >= MAX_RELAYED_REPO_READS_PER_DESKTOP) {
    await new Promise<void>((resolve) => queue.waiting.push(resolve))
  }
  queue.active += 1
  try {
    return await task()
  } finally {
    queue.active -= 1
    const next = queue.waiting.shift()
    if (next) {
      next()
    } else if (queue.active === 0) {
      desktopQueues.delete(desktopHostId)
    }
  }
}

type RelayedTargetEntry = Readonly<{
  desktopHostId: string
  executionHostId: ExecutionHostId
  targetKey: string
  client: RpcClient | null
  enabled: boolean
}>

export function useHomeRepoCatalogs(args: {
  hosts: readonly { id: string }[]
  allClients: readonly { hostId: string; client: RpcClient }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  relayedPicks: readonly HomeRelayedHostPick[]
  relayedHostsByDesktop: Readonly<Record<string, readonly MobileRelayHost[]>>
  activated: boolean
  active: boolean
}): {
  repoCatalogsByTarget: Readonly<Record<string, SessionsRepoCatalogSnapshot | undefined>>
  refreshCatalogs: () => Promise<void>
} {
  const { hosts, allClients, hostStates, relayedPicks, relayedHostsByDesktop, activated, active } =
    args
  const queryClient = useQueryClient()
  const clientByHostId = useMemo(
    () => new Map(allClients.map((entry) => [entry.hostId, entry.client])),
    [allClients]
  )

  const directQueries = useMemo(
    () =>
      hosts.map((host) => {
        const client = clientByHostId.get(host.id) ?? null
        const observer = hostObserverOptions(
          hostRepoCatalogQuery,
          client,
          host.id,
          HOST_LIST_TARGET,
          NO_HOST_LIST_INPUT
        )
        return {
          ...observer,
          gcTime: Infinity,
          enabled: activated && client !== null && hostStates[host.id] === 'connected'
        }
      }),
    [activated, clientByHostId, hostStates, hosts]
  )

  const combineDirect = useCallback(
    (results: QueryObserverResult<HostRepoCatalog>[]) => {
      const byTarget: Record<string, SessionsRepoCatalogSnapshot | undefined> = {}
      hosts.forEach((host, at) => {
        const data = results[at]?.data
        if (data) {
          byTarget[makeSessionsHostTargetKey(host.id, LOCAL_EXECUTION_HOST_ID)] = {
            repos: data.catalog.filter((repo) => !repo.executionHostId?.startsWith('runtime:')),
            repoIconIds: data.repoIconIds
          }
        }
      })
      return byTarget
    },
    [hosts]
  )

  const directCatalogs = useQueries({
    queries: directQueries,
    combine: combineDirect,
    subscribed: activated && active
  })

  const relayedTargets = useMemo((): RelayedTargetEntry[] => {
    const entries: RelayedTargetEntry[] = []
    const seen = new Set<string>()
    for (const pick of relayedPicks) {
      const targetKey = makeSessionsHostTargetKey(pick.desktopHostId, pick.host.hostId)
      if (seen.has(targetKey)) {
        continue
      }
      seen.add(targetKey)
      const desktopClient = clientByHostId.get(pick.desktopHostId) ?? null
      const scopedClient = desktopClient
        ? scopeRpcClientToExecutionHost(desktopClient, pick.host.hostId)
        : null
      const desktopConnected = hostStates[pick.desktopHostId] === 'connected'
      entries.push({
        desktopHostId: pick.desktopHostId,
        executionHostId: pick.host.hostId,
        targetKey,
        client: scopedClient,
        enabled:
          activated && desktopConnected && pick.host.relay === 'ready' && scopedClient !== null
      })
    }
    for (const host of hosts) {
      for (const subHost of relayedHostsByDesktop[host.id] ?? []) {
        const targetKey = makeSessionsHostTargetKey(host.id, subHost.hostId)
        if (seen.has(targetKey)) {
          continue
        }
        seen.add(targetKey)
        entries.push({
          desktopHostId: host.id,
          executionHostId: subHost.hostId,
          targetKey,
          client: null,
          enabled: false
        })
      }
    }
    return entries
  }, [activated, clientByHostId, hostStates, hosts, relayedHostsByDesktop, relayedPicks])

  const relayedQueries = useMemo(
    () =>
      relayedTargets.map(
        (entry): UseQueryOptions<HostRepoCatalog, Error, HostRepoCatalog, HostQueryKey> => {
          const observer = hostObserverOptions(
            relayedHostRepoCatalogQuery,
            entry.client,
            entry.desktopHostId,
            { exec: entry.executionHostId },
            NO_HOST_LIST_INPUT
          )
          const baseFn = observer.queryFn
          return {
            ...observer,
            gcTime: Infinity,
            enabled: entry.enabled,
            ...(typeof baseFn === 'function'
              ? {
                  queryFn: (ctx) =>
                    enqueueDesktopRepoRead(entry.desktopHostId, () => Promise.resolve(baseFn(ctx)))
                }
              : {})
          }
        }
      ),
    [relayedTargets]
  )

  const combineRelayed = useCallback(
    (results: QueryObserverResult<HostRepoCatalog>[]) => {
      const byTarget: Record<string, SessionsRepoCatalogSnapshot | undefined> = {}
      relayedTargets.forEach((entry, at) => {
        const data = results[at]?.data
        if (data) {
          byTarget[entry.targetKey] = {
            // Exclude residual SSH source repos reported by a relayed host.
            repos: data.catalog.filter((repo) => !repo.connectionId),
            repoIconIds: data.repoIconIds
          }
        }
      })
      return byTarget
    },
    [relayedTargets]
  )

  const relayedCatalogs = useQueries({
    queries: relayedQueries,
    combine: combineRelayed,
    subscribed: activated && active
  })

  const repoCatalogsByTarget = useMemo(
    () => ({ ...directCatalogs, ...relayedCatalogs }),
    [directCatalogs, relayedCatalogs]
  )

  const refreshCatalogs = useCallback(async () => {
    await queryClient
      .refetchQueries(
        {
          type: 'active',
          predicate: (query) =>
            query.queryKey[0] === 'orca' && query.queryKey[2] === hostRepoCatalogQuery.family
        },
        { cancelRefetch: false, throwOnError: false }
      )
      .catch(() => undefined)
  }, [queryClient])

  return { repoCatalogsByTarget, refreshCatalogs }
}
