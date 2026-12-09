import { useEffect, useMemo, useState } from 'react'
import { useQueries, type QueryObserverResult } from '@tanstack/react-query'
import {
  BOT_WORK_KINDS,
  botChangeConcerns,
  readBotChangeScope
} from '../../../src/shared/bots/bot-change-scope'
import type { BotChatTreeRead } from '../../../src/shared/bots/bot-chat-tree'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../src/shared/execution-host/execution-host'
import { botHomeWorktreeId, hostBotsKey } from '../bots/host-bots-read'
import type { PhoneBot } from '../bots/host-bots-operations'
import { botChatTreeRead } from '../bots/use-phone-bot-chat-tree'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import { readHostMethodReply } from '../host-screen/sidebar-feed/host-sidebar-feed-operations'
import { defineHostQuery, hostObserverOptions } from '../query/host-query'
import { ReadCrossedReconnectError } from '../query/host-query-errors'
import { hostConnectionEpoch } from '../query/host-status-query'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../worktree/execution-hosts/execution-host-scoped-rpc-client'
import { toHomeAgentBot } from './activity-bot-index'
import type { HomeBotChatTreeEntry } from './activity-bot-workers'

export const HOME_BOT_CHAT_TREES_FAMILY = 'bots.home.chatTrees'
const HOME_BOT_CHAT_TREE_FLOOR_MS = 3_000
const HOME_BOT_CHAT_TREE_TIMEOUT_MS = 8_000
const MAX_CONCURRENT_CHAT_TREE_READS = 3

type ChatTreesInput = Readonly<{ botIds: string }>

export type ComputerBotChatTreesRead = Readonly<{
  treesByBotId: Readonly<Record<string, BotChatTreeRead>>
  unsupported?: true
  epoch: string
  readAt: number
}>

type ComputerChatTreeTarget = Readonly<{
  computerKey: string
  pairedHostId: string
  executionHostId: ExecutionHostId
  installationId?: string
  bots: readonly PhoneBot[]
  client: RpcClient | null
  input: ChatTreesInput
}>

async function readWithConcurrency(
  botIds: readonly string[],
  limit: number,
  reader: (botId: string) => Promise<void>
): Promise<void> {
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, botIds.length) }, async () => {
    while (cursor < botIds.length) {
      const botId = botIds[cursor]!
      cursor += 1
      await reader(botId)
    }
  })
  await Promise.all(workers)
}

function parseBotIds(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : []
  } catch {
    return []
  }
}

export const homeBotChatTreesQuery = defineHostQuery<ChatTreesInput, ComputerBotChatTreesRead>({
  family: HOME_BOT_CHAT_TREES_FAMILY,
  fetch: async (client, target, input, previous) => {
    const epoch = hostConnectionEpoch(client)
    const botIds = parseBotIds(input.botIds)
    if (botIds.length === 0) {
      return { treesByBotId: {}, epoch, readAt: Date.now() }
    }
    const targetClient =
      target.exec === LOCAL_EXECUTION_HOST_ID
        ? client
        : scopeRpcClientToExecutionHost(client, target.exec)
    const requestOptions =
      target.exec === LOCAL_EXECUTION_HOST_ID
        ? undefined
        : { timeoutMs: HOME_BOT_CHAT_TREE_TIMEOUT_MS }

    const readOne = async (botId: string) => {
      try {
        const reply = await botChatTreeRead.request(targetClient, { botId }, requestOptions)
        return readHostMethodReply(reply, botChatTreeRead.interpret)
      } catch {
        return { kind: 'failed' } as const
      }
    }

    // Probe the first bot before fanning out so an older host without bots.chatTree degrades silently with one RPC.
    const firstId = botIds[0]!
    const first = await readOne(firstId)
    if (hostConnectionEpoch(client) !== epoch) {
      throw new ReadCrossedReconnectError()
    }
    if (first.kind === 'unavailable') {
      return { treesByBotId: {}, unsupported: true, epoch, readAt: Date.now() }
    }

    const treesByBotId: Record<string, BotChatTreeRead> = {}
    const assignResult = (botId: string, answer: Awaited<ReturnType<typeof readOne>>) => {
      if (answer.kind === 'answered') {
        treesByBotId[botId] = answer.value
      } else if (previous?.epoch === epoch && previous.treesByBotId[botId]) {
        treesByBotId[botId] = previous.treesByBotId[botId]
      }
    }
    assignResult(firstId, first)

    if (botIds.length > 1) {
      await readWithConcurrency(botIds.slice(1), MAX_CONCURRENT_CHAT_TREE_READS, async (botId) => {
        const answer = await readOne(botId)
        assignResult(botId, answer)
      })
    }

    if (hostConnectionEpoch(client) !== epoch) {
      throw new ReadCrossedReconnectError()
    }
    return { treesByBotId, epoch, readAt: Date.now() }
  },
  staleTime: HOME_BOT_CHAT_TREE_FLOOR_MS,
  gcTime: Infinity,
  retry: false,
  refetchOnWindowFocus: true,
  signal: {
    events: ['botsChanged', 'relayHostsChanged'],
    floorMs: HOME_BOT_CHAT_TREE_FLOOR_MS,
    matches: (event, target) => {
      if (event.type !== 'botsChanged') {
        return target.exec !== LOCAL_EXECUTION_HOST_ID
      }
      return target.exec === LOCAL_EXECUTION_HOST_ID
        ? botChangeConcerns(readBotChangeScope(event), { kinds: BOT_WORK_KINDS })
        : false
    }
  }
})

const combineResults = (results: QueryObserverResult<ComputerBotChatTreesRead>[]) =>
  results.map((result) => result.data)

/**
 * Fetches `bots.chatTree` for each active host/sub-host that has bots while Home is focused,
 * throttling bursts on `botsChanged` and silently degrading on hosts without `bots.chatTree`.
 */
export function useHomeBotChatTrees(args: {
  homeHosts: readonly { hostId: string; client: RpcClient | null }[]
  computers: readonly HomeComputerEntry[]
  homeFocused: boolean
}): readonly HomeBotChatTreeEntry[] {
  const { homeHosts, computers, homeFocused } = args

  const targets = useMemo((): ComputerChatTreeTarget[] => {
    if (!homeFocused) {
      return []
    }
    const clientByHostId = new Map(homeHosts.map((host) => [host.hostId, host.client]))
    const next: ComputerChatTreeTarget[] = []
    for (const computer of computers) {
      if (
        computer.answer.kind !== 'bots' ||
        !computer.answer.enabled ||
        computer.answer.bots.length === 0
      ) {
        continue
      }
      const client =
        computer.mode === 'live' ? (clientByHostId.get(computer.pairedHostId) ?? null) : null
      next.push({
        computerKey: hostBotsKey(computer.pairedHostId, computer.executionHost),
        pairedHostId: computer.pairedHostId,
        executionHostId: computer.executionHost,
        installationId: computer.installationId,
        bots: computer.answer.bots,
        client,
        input: { botIds: JSON.stringify(computer.answer.bots.map((bot) => bot.id)) }
      })
    }
    return next
  }, [homeFocused, homeHosts, computers])

  const queries = useMemo(
    () =>
      targets.map((target) =>
        hostObserverOptions(
          homeBotChatTreesQuery,
          target.client,
          target.pairedHostId,
          { exec: target.executionHostId },
          target.input
        )
      ),
    [targets]
  )

  const reads = useQueries({ queries, combine: combineResults, subscribed: homeFocused })

  const [keptByComputerKey, setKeptByComputerKey] = useState<
    Readonly<Record<string, readonly HomeBotChatTreeEntry[]>>
  >({})

  const disabledOrRemovedKeys = useMemo(() => {
    const activeKeys = new Set<string>()
    for (const computer of computers) {
      if (
        computer.answer.kind === 'bots' &&
        computer.answer.enabled &&
        computer.answer.bots.length > 0
      ) {
        activeKeys.add(hostBotsKey(computer.pairedHostId, computer.executionHost))
      }
    }
    return activeKeys
  }, [computers])

  useEffect(() => {
    setKeptByComputerKey((prev) => {
      let changed = false
      const next: Record<string, readonly HomeBotChatTreeEntry[]> = {}
      for (const [key, value] of Object.entries(prev)) {
        if (disabledOrRemovedKeys.has(key)) {
          next[key] = value
        } else {
          changed = true
        }
      }
      targets.forEach((target, idx) => {
        const read = reads[idx]
        if (!read || read.unsupported) {
          return
        }
        const entries: HomeBotChatTreeEntry[] = []
        for (const phoneBot of target.bots) {
          const tree = read.treesByBotId[phoneBot.id]
          if (!tree) {
            continue
          }
          entries.push({
            hostId: target.pairedHostId,
            executionHostId: target.executionHostId,
            ...(target.installationId ? { installationId: target.installationId } : {}),
            bot: toHomeAgentBot(phoneBot),
            homeWorktreeId: botHomeWorktreeId(phoneBot),
            tree,
            readAt: read.readAt
          })
        }
        const prevEntries = prev[target.computerKey]
        const isSame =
          prevEntries !== undefined &&
          prevEntries.length === entries.length &&
          entries.every(
            (entry, entryIdx) =>
              prevEntries[entryIdx]?.readAt === entry.readAt &&
              prevEntries[entryIdx]?.tree === entry.tree &&
              prevEntries[entryIdx]?.bot.id === entry.bot.id &&
              prevEntries[entryIdx]?.bot.name === entry.bot.name &&
              prevEntries[entryIdx]?.bot.avatar === entry.bot.avatar
          )
        next[target.computerKey] = isSame ? prevEntries : entries
        if (!isSame) {
          changed = true
        }
      })
      return changed ? next : prev
    })
  }, [targets, reads, disabledOrRemovedKeys])

  return useMemo(() => {
    const combined: HomeBotChatTreeEntry[] = []
    for (const key of disabledOrRemovedKeys) {
      const entries = keptByComputerKey[key]
      if (entries) {
        combined.push(...entries)
      }
    }
    return combined
  }, [disabledOrRemovedKeys, keptByComputerKey])
}
