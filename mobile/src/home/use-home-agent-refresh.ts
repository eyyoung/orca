import { useCallback, useEffect, useRef } from 'react'
import { notifyManager, type QueryClient } from '@tanstack/react-query'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import { HOME_BOT_CHAT_TREES_FAMILY } from '../activity/use-home-bot-chat-trees'
import { homeWorktreeCountsKey } from '../host-screen/catalog/host-list-queries'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { HomeRelayedHostPick } from './home-wsl-host-agents'
import { homeRelayedHostRowsKey } from './home-wsl-host-queries'

/** Refetches one direct desktop or relayed sub-host, and handles Home pull-to-refresh across all hosts. */
export function useHomeAgentRefresh(
  queryClient: QueryClient,
  allClients: readonly { hostId: string; client: RpcClient }[],
  relayedPicks: readonly HomeRelayedHostPick[]
) {
  const allClientsRef = useRef(allClients)
  const relayedPicksRef = useRef(relayedPicks)
  useEffect(() => {
    allClientsRef.current = allClients
    relayedPicksRef.current = relayedPicks
  }, [allClients, relayedPicks])

  const refetchHostAgents = useCallback(
    async (
      hostId: string,
      executionHostId?: ExecutionHostId,
      cancelRefetch = true
    ): Promise<void> => {
      const entry = allClientsRef.current.find((candidate) => candidate.hostId === hostId)
      if (entry?.client.getState() !== 'connected') {
        return
      }
      if (executionHostId) {
        const pick = relayedPicksRef.current.find(
          (candidate) =>
            candidate.desktopHostId === hostId && candidate.host.hostId === executionHostId
        )
        await queryClient
          .refetchQueries(
            {
              queryKey: homeRelayedHostRowsKey(
                hostId,
                executionHostId,
                pick?.supportsDeltas ?? true
              ),
              exact: true
            },
            { cancelRefetch, throwOnError: false }
          )
          .catch(() => undefined)
      } else {
        await queryClient
          .refetchQueries(
            { queryKey: homeWorktreeCountsKey(hostId), exact: true },
            { cancelRefetch, throwOnError: false }
          )
          .catch(() => undefined)
      }
      // Resolves once observers hold the answer, so the write's guess isn't dropped a frame early.
      await new Promise<void>((resolve) => notifyManager.schedule(resolve))
    },
    [queryClient]
  )

  const refreshAgents = useCallback(async (): Promise<void> => {
    for (const entry of allClientsRef.current) {
      const state = entry.client.getState()
      if (state === 'disconnected' || state === 'reconnecting') {
        entry.client.notifyForeground('app-resume')
      }
    }
    await Promise.all([
      ...allClientsRef.current.map((entry) => refetchHostAgents(entry.hostId, undefined, false)),
      ...relayedPicksRef.current.map((pick) =>
        refetchHostAgents(pick.desktopHostId, pick.host.hostId, false)
      ),
      ...allClientsRef.current.map((entry) =>
        queryClient
          .refetchQueries(
            {
              predicate: (query) => {
                const key = query.queryKey
                return (
                  key[0] === 'orca' &&
                  key[1] === entry.hostId &&
                  key[2] === HOME_BOT_CHAT_TREES_FAMILY
                )
              }
            },
            { cancelRefetch: false, throwOnError: false }
          )
          .catch(() => undefined)
      )
    ])
  }, [queryClient, refetchHostAgents])

  return { refetchHostAgents, refreshAgents }
}
