import type { BotChangeKind } from '../../../../src/shared/bots/bot-change-scope'
import type { BotGroup } from '../../../../src/shared/bots/bot-group-schema'
import type { BotRowLineChat, BotRowLineLink } from '../../../../src/shared/bots/bot-row-line'
import type { ConnectorAccessRequest } from '../../../../src/shared/connector-bot-access-contract'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { readHostAccessRequests } from '../../bots/bot-access-request-operations'
import { groupList } from '../../bots/bot-group-operations'
import { readBotComputerAnswers, type BotComputerAnswer } from '../../bots/bot-link-host-reads'
import {
  botHomeLinksRead,
  botOwnChatsRead,
  botUpNextUnseenRead
} from '../../bots/host-bots-operations'
import { hostBotsKey } from '../../bots/host-bots-read'
import type { NO_HOST_LIST_INPUT } from '../../host-screen/catalog/host-list-queries'
import { defineHostQuery } from '../../query/host-query'
import { ReadCrossedReconnectError } from '../../query/host-query-errors'
import { hostConnectionEpoch } from '../../query/host-status-query'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { scopeRpcClientToExecutionHost } from '../../worktree/execution-hosts/execution-host-scoped-rpc-client'

// One botsChanged burst reads once.
const HOME_BOTS_REFRESH_FLOOR_MS = 3000
// Live turn status comes from worktree.ps; chats/threads/workers/upNext refresh here on the 3s floor.
const LINE_ONLY_KINDS: ReadonlySet<BotChangeKind> = new Set(['status'])

/** A paired computer's own bots and each server's it relays, and its group rooms, read on one connection. */
export type HomeComputerBots = {
  answers: readonly BotComputerAnswer[]
  /** The paired computer's rooms; null when unknown (not read, or the read failed), so the last ones stand. */
  groups: readonly BotGroup[] | null
  /** Each answer's waiting access requests, by its key, as the Bots list counts them; absent unread. */
  accessRequests: Readonly<Record<string, readonly ConnectorAccessRequest[]>>
  /** Each answer's bots' own side chats (`bots.chats.own`), keyed by answer key then bot id. */
  ownChats?: Readonly<Record<string, Readonly<Record<string, readonly BotRowLineChat[]>>>>
  /** Each answer's folder external conversation links (`folderWorkspace.list`), keyed by answer key then folder id. */
  homeLinks?: Readonly<Record<string, Readonly<Record<string, readonly BotRowLineLink[]>>>>
  /** Each answer's unseen Up Next suggestion counts (`bots.upNext.unseen`), keyed by answer key then bot id. */
  upNextUnseen?: Readonly<Record<string, Readonly<Record<string, number>>>>
  /** The connection every answer came over: Needs you counts are live only on that one. */
  epoch: string
  readAt: number
}

async function readBotAnswerDetails(client: RpcClient) {
  const [access, ownChatsReply, homeLinksReply, upNextReply] = await Promise.all([
    readHostAccessRequests(client).catch(() => null),
    botOwnChatsRead.request(client, undefined).catch(() => null),
    botHomeLinksRead.request(client, undefined).catch(() => null),
    botUpNextUnseenRead.request(client, undefined).catch(() => null)
  ])
  const ownChats =
    ownChatsReply && ownChatsReply.ok
      ? (() => {
          const parsed = botOwnChatsRead.interpret(ownChatsReply)
          return parsed.accepted ? parsed.value.chats : null
        })()
      : null
  const homeLinks =
    homeLinksReply && homeLinksReply.ok
      ? (() => {
          const parsed = botHomeLinksRead.interpret(homeLinksReply)
          return parsed.accepted ? parsed.value : null
        })()
      : null
  const upNextUnseen =
    upNextReply && upNextReply.ok
      ? (() => {
          const parsed = botUpNextUnseenRead.interpret(upNextReply)
          return parsed.accepted ? parsed.value.unseen : null
        })()
      : null
  return { access, ownChats, homeLinks, upNextUnseen }
}

export const homeBotsQuery = defineHostQuery<typeof NO_HOST_LIST_INPUT, HomeComputerBots>({
  family: 'bots.home',
  // No options, so the paired computer's list read joins the worktree read's (home-host-worktree-fetch).
  fetch: async (client, _target, _input, _previous, { hostId }) => {
    const epoch = hostConnectionEpoch(client)
    const answers = await readBotComputerAnswers(client, hostId)
    const own = answers.find((entry) => entry.key === hostBotsKey(hostId, LOCAL_EXECUTION_HOST_ID))
    // Rooms are unknown (null) unless read, or none because the computer's Bots switch is off.
    const groups =
      own?.answer.kind !== 'bots'
        ? null
        : own.answer.enabled
          ? groupList
              .request(client, undefined)
              .then((reply) => groupList.interpret(reply).groups)
              .catch(() => null)
          : []
    const details = Promise.all(
      answers.map(async (entry) => {
        if (
          entry.answer.kind !== 'bots' ||
          !entry.answer.enabled ||
          entry.answer.bots.length === 0
        ) {
          return null
        }
        const entryClient =
          entry.executionHost === LOCAL_EXECUTION_HOST_ID
            ? client
            : scopeRpcClientToExecutionHost(client, entry.executionHost)
        const result = await readBotAnswerDetails(entryClient)
        return { key: entry.key, ...result }
      })
    )
    const [rooms, perAnswer] = await Promise.all([groups, details])
    // A read that spans a reconnect mixes two connections' counts; it reads again on the newest one.
    if (hostConnectionEpoch(client) !== epoch) {
      throw new ReadCrossedReconnectError()
    }
    const accessRequests: Record<string, readonly ConnectorAccessRequest[]> = {}
    const ownChats: Record<string, Readonly<Record<string, readonly BotRowLineChat[]>>> = {}
    const homeLinks: Record<string, Readonly<Record<string, readonly BotRowLineLink[]>>> = {}
    const upNextUnseen: Record<string, Readonly<Record<string, number>>> = {}
    for (const item of perAnswer) {
      if (!item) {
        continue
      }
      if (item.access) {
        accessRequests[item.key] = item.access
      }
      if (item.ownChats) {
        ownChats[item.key] = item.ownChats
      }
      if (item.homeLinks) {
        homeLinks[item.key] = item.homeLinks
      }
      if (item.upNextUnseen) {
        upNextUnseen[item.key] = item.upNextUnseen
      }
    }
    return {
      answers,
      groups: rooms,
      accessRequests,
      ownChats,
      homeLinks,
      upNextUnseen,
      epoch,
      readAt: Date.now()
    }
  },
  staleTime: HOME_BOTS_REFRESH_FLOOR_MS,
  // Home stays mounted for the whole launch; its bots must not empty while it sits under a screen.
  gcTime: Infinity,
  refetchOnWindowFocus: true,
  signal: {
    // A relayed server coming or going changes which bots list and which take a new one.
    events: ['botsChanged', 'relayHostsChanged'],
    floorMs: HOME_BOTS_REFRESH_FLOOR_MS,
    matches: (event) =>
      event.type !== 'botsChanged' ||
      !event.kinds ||
      event.kinds.some((kind) => !LINE_ONLY_KINDS.has(kind))
  }
})
