// Every paired computer's bots, and its relayed servers', as one list: Home's Bots tab and Feed's section.
import type { BotGroup } from '../../../../src/shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import type { HostBotChatTrees } from '../../bots/bot-chat-tree-reads'
import type { BotComputerAnswer } from '../../bots/bot-link-host-reads'
import { botHomeWorktreeId, hostBotsKey } from '../../bots/host-bots-read'
import type { KeptComputerBots } from '../../bots/kept-computer-bots'
import { pairedNewBotComputers, type NewBotComputer } from '../../bots/new-bot-computers'
import type { Translate } from '../../i18n/mobile-i18n'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { HomeAgentEntry, HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeTargetLineageSnapshot } from '../sessions/home-session-targets'
import {
  buildTargetBotWorkersLookup,
  homeBotChatTreeKey,
  indexRelayedBotAgents,
  resolveBotHomeAgents
} from './home-bot-relayed-facts'
import {
  agentsByHome,
  botRow,
  groupRow,
  keptRows,
  placeKey,
  type HomeBotRow,
  type Place
} from './home-bot-row-views'
import type { HomeComputerBots } from './home-bots-query'
import {
  bestHomeRoutes,
  foldComputerRead,
  keptComputerEntries,
  type HomeComputerEntry
} from './home-computer-record'

export type { HomeBotRow } from './home-bot-row-views'

export type HomeBots = {
  rows: readonly HomeBotRow[]
  needsYou: number
  computers: readonly HomeComputerEntry[]
  labels: ReadonlyMap<string, string>
  unavailable: readonly HomeBotsUnavailable[]
  listable: boolean
  awaiting: boolean
  activityByHost: ReadonlyMap<string, Readonly<Record<string, number>>>
}

export type HomeBotRowsInput = {
  hosts: readonly { id: string; name: string }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  unreachableHosts: ReadonlySet<string>
  botsByHost: Readonly<Record<string, HomeComputerBots | undefined>>
  freshHosts: ReadonlySet<string>
  kept: Readonly<Record<string, KeptComputerBots | undefined>>
  hydrated: ReadonlySet<string>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  relayedWorktreesByTargetKey?: ReadonlyMap<string, readonly Worktree[]>
  lineageByTargetKey?: ReadonlyMap<string, HomeTargetLineageSnapshot>
  chatTrees?: HostBotChatTrees
  now: number
  t: Translate
}

export function compareHomeBotRows(a: HomeBotRow, b: HomeBotRow): number {
  const activeRank = (row: HomeBotRow) =>
    row.needsYou > 0
      ? 3
      : row.dot === 'working' || row.dot === 'permission'
        ? 2
        : row.unread
          ? 1
          : 0
  return (
    activeRank(b) - activeRank(a) ||
    b.activityAt - a.activityAt ||
    a.title.localeCompare(b.title) ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  )
}

export type HomeBotsUnavailable = {
  key: string
  label: string
  reason: 'update' | 'off' | 'unreachable'
  desktopLabel?: string
}

const succeeded = (entry: HomeComputerEntry): boolean =>
  entry.answer.kind === 'bots' || entry.answer.kind === 'no-capability'

function placeholder(pairedHostId: string, mode: 'pending' | 'offline'): HomeComputerEntry {
  return {
    key: hostBotsKey(pairedHostId),
    pairedHostId,
    executionHost: LOCAL_EXECUTION_HOST_ID,
    readAt: 0,
    answer: { kind: mode === 'offline' ? 'unreachable' : 'unreadable' },
    mode
  }
}

const isOwnEntry = (entry: HomeComputerEntry): boolean =>
  entry.key === hostBotsKey(entry.pairedHostId)

export function homeBotRows(input: HomeBotRowsInput): HomeBots {
  const names = new Map(input.hosts.map((host) => [host.id, host.name]))
  const unavailable: HomeBotsUnavailable[] = []
  let awaiting = false
  const all: HomeComputerEntry[] = []
  const placeholders = new Set<HomeComputerEntry>()
  const holdPlace = (hostId: string, mode: 'pending' | 'offline') => {
    const entry = placeholder(hostId, mode)
    placeholders.add(entry)
    all.push(entry)
  }
  const groupsOf = new Map<string, readonly BotGroup[]>()
  for (const host of input.hosts) {
    const offline = input.unreachableHosts.has(host.id)
    const read = input.botsByHost[host.id]
    const last = input.kept[host.id]
    const hydrated = input.hydrated.has(host.id)
    const start = all.length
    if (input.hostStates[host.id] === 'connected' && read && input.freshHosts.has(host.id)) {
      const folded = foldComputerRead(host.id, last, read)
      all.push(...(hydrated ? folded.entries : folded.entries.filter(succeeded)))
      groupsOf.set(host.id, folded.groups)
      awaiting ||= !hydrated
    } else if (last) {
      all.push(...keptComputerEntries(last, offline ? 'offline' : 'pending'))
      groupsOf.set(host.id, last.groups)
    }
    if (!all.slice(start).some(isOwnEntry)) {
      const settled = offline && hydrated
      if (settled) {
        unavailable.push({ key: host.id, label: host.name, reason: 'unreachable' })
      } else {
        awaiting = true
      }
      holdPlace(host.id, settled ? 'offline' : 'pending')
    }
  }
  const switchedOff = new Set(
    all.flatMap((entry) =>
      isOwnEntry(entry) && entry.answer.kind === 'bots' && !entry.answer.enabled
        ? [entry.pairedHostId]
        : []
    )
  )
  const eligible = all.filter(
    (entry) =>
      entry.executionHost === LOCAL_EXECUTION_HOST_ID || !switchedOff.has(entry.pairedHostId)
  )
  const entries = bestHomeRoutes(eligible)
  const localHomesByHost = new Map<string, Map<string, HomeAgentEntry[]>>()
  const localHomesOf = (pairedHostId: string) => {
    let homes = localHomesByHost.get(pairedHostId)
    if (!homes) {
      homes = agentsByHome(input.worktreeInfo[pairedHostId])
      localHomesByHost.set(pairedHostId, homes)
    }
    return homes
  }
  const relayedAgentsByTarget = indexRelayedBotAgents(input.relayedWorktreesByTargetKey)
  const labels = new Map<string, string>()
  const rows: HomeBotRow[] = []
  const activityByHost = new Map<string, Record<string, number>>()
  let listable = false

  for (const entry of entries) {
    const { pairedHostId, answer } = entry
    const own = entry.executionHost === LOCAL_EXECUTION_HOST_ID
    const hostLabel = own ? (names.get(pairedHostId) ?? '') : (entry.serverLabel ?? '')
    labels.set(entry.key, hostLabel)
    if (placeholders.has(entry)) {
      continue
    }
    const why = (reason: HomeBotsUnavailable['reason']) =>
      unavailable.push({
        key: entry.key,
        label: hostLabel,
        reason,
        ...(own ? {} : { desktopLabel: names.get(pairedHostId) ?? '' })
      })
    if (answer.kind === 'no-capability' || answer.kind === 'unreachable') {
      why(answer.kind === 'no-capability' ? 'update' : 'unreachable')
      continue
    }
    if (answer.kind !== 'bots') {
      continue
    }
    if (!answer.enabled) {
      why('off')
      continue
    }
    listable = true
    const place: Place = {
      placeKey: placeKey(entry),
      computerKey: entry.key,
      pairedHostId,
      executionHost: entry.executionHost,
      hostLabel
    }
    const groups = own ? (groupsOf.get(pairedHostId) ?? []) : []
    const first = rows.length
    if (entry.mode !== 'live') {
      const lastActivity = input.kept[pairedHostId]?.lastActivity ?? {}
      rows.push(...keptRows(place, answer, entry.mode, groups, lastActivity, input.now, input.t))
    } else {
      const localHomes = localHomesOf(pairedHostId)
      const workersOf = buildTargetBotWorkersLookup({
        pairedHostId,
        executionHost: entry.executionHost,
        worktreeInfo: input.worktreeInfo[pairedHostId],
        relayedWorktreesByTargetKey: input.relayedWorktreesByTargetKey,
        lineageByTargetKey: input.lineageByTargetKey
      })
      const hostRead = input.botsByHost[pairedHostId]
      for (const bot of answer.bots) {
        const home = botHomeWorktreeId(bot)
        const agents = resolveBotHomeAgents({
          pairedHostId,
          executionHost: entry.executionHost,
          homeWorktreeId: home,
          localAgentsByHome: localHomes,
          relayedAgentsByTarget
        })
        rows.push(
          botRow(
            place,
            answer,
            bot,
            agents,
            input.now,
            {
              workersInfo: workersOf(home),
              access: hostRead?.accessRequests[entry.key] ?? [],
              ownChats: hostRead?.ownChats?.[entry.key]?.[bot.id],
              links: hostRead?.homeLinks?.[entry.key]?.[bot.folderWorkspaceId],
              upNext: hostRead?.upNextUnseen?.[entry.key]?.[bot.id],
              chatTree: input.chatTrees?.get(
                homeBotChatTreeKey(pairedHostId, entry.executionHost, bot.id)
              )
            },
            input.t
          )
        )
      }
      if (groups.length > 0) {
        const byPane = new Map(
          [...localHomes.values()].flat().map((home) => [home.agent.paneKey, home.agent])
        )
        const unread = new Set(input.worktreeInfo[pairedHostId]?.unreadWorktreeIds ?? [])
        for (const group of groups) {
          rows.push(
            groupRow(
              place,
              group,
              answer.bots,
              (paneKey) => byPane.get(paneKey),
              unread.has(botHomeWorktreeId(group)),
              input.now,
              input.t
            )
          )
        }
      }
    }
    let activity = activityByHost.get(pairedHostId)
    if (!activity) {
      activity = {}
      activityByHost.set(pairedHostId, activity)
    }
    for (const row of rows.slice(first)) {
      if (row.activityAt > 0) {
        activity[row.key] = row.activityAt
      }
    }
  }
  rows.sort(compareHomeBotRows)
  return {
    rows,
    needsYou: rows.reduce((sum, row) => sum + row.needsYou, 0),
    computers: entries,
    labels,
    unavailable,
    listable,
    awaiting,
    activityByHost
  }
}

export function homeNewBotComputers(bots: HomeBots, t: Translate): NewBotComputer[] {
  const asAnswered = bots.computers.map((computer): BotComputerAnswer =>
    computer.mode === 'live'
      ? computer
      : {
          ...computer,
          answer: { kind: computer.mode === 'offline' ? 'unreachable' : 'unreadable' }
        }
  )
  return pairedNewBotComputers(asAnswered, (computer) => bots.labels.get(computer.key) ?? '', t)
}
