// Throttled bots.chatTree reader (1000ms gap) for active, unread, or multi-chat bots across Home hosts.
import { useEffect, useMemo, useState } from 'react'
import { AppState } from 'react-native'
import {
  BOT_WORK_KINDS,
  botChangeConcerns,
  readBotChangeScope
} from '../../../../src/shared/bots/bot-change-scope'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import {
  startBotChatTreeReads,
  type HostBotChatTrees,
  type WantedBotChatTree
} from '../../bots/bot-chat-tree-reads'
import { botHomeWorktreeId } from '../../bots/host-bots-read'
import type { ConnectionState } from '../../transport/connection/connection-state'
import { subscribeSharedClientEvents } from '../../transport/connection/shared-client-events'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { homeSessionTargetKey } from '../sessions/home-global-session-types'
import { homeBotChatTreeKey } from './home-bot-relayed-facts'
import type { HomeComputerBots } from './home-bots-query'

const NO_TREES: HostBotChatTrees = new Map()

/** Selects live bots that benefit from bots.chatTree: active, unread, needsYou, or multi-chat/thread bots. */
export function selectWantedHomeBotChatTrees(args: {
  homeHosts: readonly { hostId: string; client: RpcClient | null }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  botsByHost: Readonly<Record<string, HomeComputerBots | undefined>>
  freshHosts: ReadonlySet<string>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  relayedWorktreesByTargetKey?: ReadonlyMap<string, readonly Worktree[]>
}): Map<string, WantedBotChatTree> {
  const wanted = new Map<string, WantedBotChatTree>()
  for (const { hostId, client } of args.homeHosts) {
    if (!client || args.hostStates[hostId] !== 'connected' || !args.freshHosts.has(hostId)) {
      continue
    }
    const read = args.botsByHost[hostId]
    if (!read) {
      continue
    }
    const localRows = args.worktreeInfo[hostId]?.rows ?? []
    const localById = new Map(localRows.map((row) => [row.worktreeId, row]))
    for (const entry of read.answers) {
      if (entry.answer.kind !== 'bots' || !entry.answer.enabled) {
        continue
      }
      const isLocal = entry.executionHost === LOCAL_EXECUTION_HOST_ID
      const entryClient = isLocal
        ? client
        : scopeRpcClientToExecutionHost(client, entry.executionHost)
      const targetKey = homeSessionTargetKey(hostId, entry.executionHost)
      const relayedRows = isLocal ? undefined : args.relayedWorktreesByTargetKey?.get(targetKey)
      const rowById = relayedRows
        ? new Map(relayedRows.map((row) => [row.worktreeId, row]))
        : localById
      const ownChatsByBot = read.ownChats?.[entry.key]
      const homeLinksByFolder = read.homeLinks?.[entry.key]
      const upNextByBot = read.upNextUnseen?.[entry.key]

      for (const bot of entry.answer.bots) {
        if (bot.paused) {
          continue
        }
        const homeId = botHomeWorktreeId(bot)
        const homeRow = rowById.get(homeId)
        const hasLiveAgent =
          homeRow?.agents?.some(
            (agent) =>
              agent.state === 'working' || agent.state === 'blocked' || agent.state === 'waiting'
          ) === true
        const hasAttention = (entry.answer.needsYou[bot.id] ?? 0) > 0
        const hasUnread = homeRow?.unread === true
        const hasSideChats = (ownChatsByBot?.[bot.id]?.length ?? 0) > 0
        const hasExternalThreads = (homeLinksByFolder?.[bot.folderWorkspaceId]?.length ?? 0) > 0
        const hasUpNext = (upNextByBot?.[bot.id] ?? 0) > 0
        if (
          hasLiveAgent ||
          hasAttention ||
          hasUnread ||
          hasSideChats ||
          hasExternalThreads ||
          hasUpNext
        ) {
          wanted.set(homeBotChatTreeKey(hostId, entry.executionHost, bot.id), {
            hostId: entry.executionHost,
            botId: bot.id,
            client: entryClient
          })
        }
      }
    }
  }
  return wanted
}

function subscribeBotChatTreeRefreshEvents(
  clients: readonly { hostId: string; client: RpcClient }[],
  reads: ReturnType<typeof startBotChatTreeReads>
): () => void {
  const foreground = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      reads.readWhere(() => true)
    }
  })
  const unsubs = clients.map(({ client }) =>
    subscribeSharedClientEvents(client, (event) => {
      if (AppState.currentState !== 'active') {
        return
      }
      if (event.type === 'ready' && 'replayed' in event) {
        reads.readWhere((bot) => bot.client === client)
      } else if (event.type === 'botsChanged') {
        const scope = readBotChangeScope(event)
        reads.readWhere(
          (bot) =>
            bot.client === client &&
            botChangeConcerns(scope, { botId: bot.botId, kinds: BOT_WORK_KINDS })
        )
      }
    })
  )
  return () => {
    foreground.remove()
    for (const unsub of unsubs) {
      unsub()
    }
  }
}

export function useHomeBotChatTrees(args: {
  homeHosts: readonly { hostId: string; client: RpcClient | null }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  botsByHost: Readonly<Record<string, HomeComputerBots | undefined>>
  freshHosts: ReadonlySet<string>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  relayedWorktreesByTargetKey?: ReadonlyMap<string, readonly Worktree[]>
  subscribed: boolean
}): HostBotChatTrees {
  const {
    homeHosts,
    hostStates,
    botsByHost,
    freshHosts,
    worktreeInfo,
    relayedWorktreesByTargetKey,
    subscribed
  } = args
  const [trees, setTrees] = useState<HostBotChatTrees>(NO_TREES)
  const [reads] = useState(() => startBotChatTreeReads(setTrees))

  useEffect(() => () => reads.stop(), [reads])

  useEffect(() => {
    if (!subscribed) {
      reads.want(new Map())
      return
    }
    reads.want(
      selectWantedHomeBotChatTrees({
        homeHosts,
        hostStates,
        botsByHost,
        freshHosts,
        worktreeInfo,
        relayedWorktreesByTargetKey
      })
    )
  }, [
    subscribed,
    reads,
    homeHosts,
    hostStates,
    botsByHost,
    freshHosts,
    worktreeInfo,
    relayedWorktreesByTargetKey
  ])

  const connectedClients = useMemo(
    () =>
      homeHosts.flatMap((entry) =>
        entry.client && hostStates[entry.hostId] === 'connected'
          ? [{ hostId: entry.hostId, client: entry.client }]
          : []
      ),
    [homeHosts, hostStates]
  )

  useEffect(() => {
    if (!subscribed || connectedClients.length === 0) {
      return
    }
    return subscribeBotChatTreeRefreshEvents(connectedClients, reads)
  }, [subscribed, connectedClients, reads])

  return trees
}
