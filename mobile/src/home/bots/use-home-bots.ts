import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useQueries, type QueryObserverResult } from '@tanstack/react-query'
import type { KeptComputerBots } from '../../bots/kept-computer-bots'
import { HOST_LIST_TARGET, NO_HOST_LIST_INPUT } from '../../host-screen/catalog/host-list-queries'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { hostObserverOptions } from '../../query/host-query'
import { hostConnectionEpoch } from '../../query/host-status-query'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeTargetLineageSnapshot } from '../sessions/home-session-targets'
import { homeBotRows } from './home-bot-rows'
import { homeBotsQuery, type HomeComputerBots } from './home-bots-query'
import {
  foldKeptHomeComputer,
  hydrateKeptHomeComputers,
  keptHomeComputers,
  subscribeKeptHomeComputers
} from './kept-home-computers'
import { useHomeBotChatTrees } from './use-home-bot-chat-trees'

const combine = (results: QueryObserverResult<HomeComputerBots>[]) =>
  results.map((result) => result.data)

/** Home's bots: one read per paired computer, relayed server state, chat trees, kept copies, and rows. */
export function useHomeBots(args: {
  homeHosts: readonly { hostId: string; client: RpcClient | null }[]
  hosts: readonly { id: string; name: string }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  unreachableHosts: ReadonlySet<string>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  relayedWorktreesByTargetKey?: ReadonlyMap<string, readonly Worktree[]>
  lineageByTargetKey?: ReadonlyMap<string, HomeTargetLineageSnapshot>
  now: number
  subscribed: boolean
}) {
  const {
    homeHosts,
    hosts,
    hostStates,
    unreachableHosts,
    worktreeInfo,
    relayedWorktreesByTargetKey,
    lineageByTargetKey,
    now,
    subscribed
  } = args
  const t = useMobileTranslation()
  const queries = useMemo(
    () =>
      homeHosts.map((host) =>
        hostObserverOptions(
          homeBotsQuery,
          host.client,
          host.hostId,
          HOST_LIST_TARGET,
          NO_HOST_LIST_INPUT
        )
      ),
    [homeHosts]
  )
  const results = useQueries({ queries, combine, subscribed })
  const { reads, fresh } = useMemo(() => {
    const byHost: Record<string, HomeComputerBots | undefined> = {}
    const current = new Set<string>()
    homeHosts.forEach(({ hostId, client }, at) => {
      const read = results[at]
      byHost[hostId] = read
      if (
        read &&
        client &&
        hostStates[hostId] === 'connected' &&
        read.epoch === hostConnectionEpoch(client)
      ) {
        current.add(hostId)
      }
    })
    return { reads: byHost, fresh: current }
  }, [homeHosts, results, hostStates])

  const chatTrees = useHomeBotChatTrees({
    homeHosts,
    hostStates,
    botsByHost: reads,
    freshHosts: fresh,
    worktreeInfo,
    relayedWorktreesByTargetKey,
    subscribed
  })

  const hostIds = useMemo(() => hosts.map((host) => host.id), [hosts])
  const records = useSyncExternalStore(subscribeKeptHomeComputers, keptHomeComputers)
  useEffect(() => hydrateKeptHomeComputers(hostIds), [hostIds, records])
  const { kept, hydrated } = useMemo(() => {
    const byHost: Record<string, KeptComputerBots> = {}
    const done = new Set<string>()
    for (const id of hostIds) {
      const record = records.get(id)
      if (record && record.hydration !== 'reading') {
        done.add(id)
        if (record.kept) {
          byHost[id] = record.kept
        }
      }
    }
    return { kept: byHost, hydrated: done }
  }, [hostIds, records])

  const bots = useMemo(
    () =>
      homeBotRows({
        hosts,
        hostStates,
        unreachableHosts,
        botsByHost: reads,
        freshHosts: fresh,
        kept,
        hydrated,
        worktreeInfo,
        relayedWorktreesByTargetKey,
        lineageByTargetKey,
        chatTrees,
        now,
        t
      }),
    [
      hosts,
      hostStates,
      unreachableHosts,
      reads,
      fresh,
      kept,
      hydrated,
      worktreeInfo,
      relayedWorktreesByTargetKey,
      lineageByTargetKey,
      chatTrees,
      now,
      t
    ]
  )

  useEffect(() => {
    if (!subscribed) {
      return
    }
    for (const hostId of fresh) {
      const read = reads[hostId]
      if (read && hydrated.has(hostId)) {
        foldKeptHomeComputer(hostId, read, bots.activityByHost.get(hostId) ?? {})
      }
    }
  }, [subscribed, fresh, reads, hydrated, bots.activityByHost])

  return { bots, botsByHost: reads }
}
