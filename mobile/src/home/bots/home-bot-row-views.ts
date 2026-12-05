// One Home row per bot or room: drawn live from its computer's answer, or kept from its last one.
import { botPreviewFacts } from '../../../../src/shared/bots/bot-collapsed-preview'
import type { BotGroup } from '../../../../src/shared/bots/bot-group-schema'
import { botGroupStatusOf } from '../../../../src/shared/bots/bot-group-status'
import type {
  BotRowLine,
  BotRowLineChat,
  BotRowLineLink
} from '../../../../src/shared/bots/bot-row-line'
import { foldBotStatus, type BotRowStatus } from '../../../../src/shared/bots/bot-row-status'
import { botGroupMemberBots } from '../../../../src/shared/bots/bot-sidebar-entries'
import type { ConnectorAccessRequest } from '../../../../src/shared/connector-bot-access-contract'
import type { ConnectorSource } from '../../../../src/shared/connectors/external-conversation-link'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { WorktreeStatus } from '../../../../src/shared/worktree/row-display/worktree-status-rollup'
import { agentStatusGroup, listedAgentVerdict } from '../../agents/agent-list-rows'
import type { HostBotChatTree } from '../../bots/bot-chat-tree-reads'
import type { BotComputerAnswer } from '../../bots/bot-link-host-reads'
import { botsOfflineWord } from '../../bots/host-bot-listing'
import { mobileBotAvatarSource, type MobileBotAvatarSource } from '../../bots/host-bot-row-facts'
import type { PhoneBot } from '../../bots/host-bots-operations'
import {
  mobileBotGroupLine,
  mobileBotRowLine,
  mobileBotRowLineText,
  mobileBotRowNeedsYou
} from '../../bots/mobile-bot-row-line'
import type { Translate } from '../../i18n/mobile-i18n'
import {
  agentDotState,
  agentRowTimeAt,
  formatTimeAgo
} from '../../worktree/agent-lineage/agent-row-display'
import type { HomeAgentEntry, HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import { summarizeHomeBotChatTree, type HomeBotWorkersSnapshot } from './home-bot-relayed-facts'
import { waitsLine } from './home-bot-row-words'

export type HomeRowBase = {
  /** Unique across computers, and the same whichever computer relays a server's bot. */
  key: string
  /** Where it runs (`placeKey`): rows that share one are on the same computer. */
  placeKey: string
  /** `hostBotsKey` of the paired computer and the computer it runs on: the route this read took. */
  computerKey: string
  pairedHostId: string
  executionHost: ExecutionHostId
  hostLabel: string
  title: string
  preview: string
  age: string | null
  unread: boolean
  needsYou: number
  activityAt: number
  /** Kept from before its computer went offline: dimmed, and tapping it says so. */
  offline?: true
}

/** A bot, or a group room as the computer's Bots list shows it among its bots. */
export type HomeBotRow =
  | (HomeRowBase & {
      kind: 'bot'
      bot: PhoneBot
      dot: BotRowStatus | null
      line: BotRowLine | null
      asking: boolean
      upNext: number
      placeSource: ConnectorSource | null
      activeWorkersCount: number
      activeChatsCount: number
      isRelayed: boolean
    })
  | (HomeRowBase & {
      kind: 'group'
      group: BotGroup
      faces: readonly { id: string; name: string; avatar: MobileBotAvatarSource }[]
      dot: ReturnType<typeof botGroupStatusOf>
    })

export const NO_AGENTS: readonly HomeAgentEntry[] = []

export function agentsByHome(info: HostWorktreeInfo | undefined): Map<string, HomeAgentEntry[]> {
  const byHome = new Map<string, HomeAgentEntry[]>()
  for (const entry of info?.agents ?? NO_AGENTS) {
    const list = byHome.get(entry.worktreeId) ?? []
    list.push(entry)
    byHome.set(entry.worktreeId, list)
  }
  return byHome
}

function botOwnStatus(agents: readonly HomeAgentEntry[], now: number): WorktreeStatus {
  let status: WorktreeStatus = 'inactive'
  for (const { agent } of agents) {
    const group = agentStatusGroup(agentDotState(agent, now))
    if (group === 'needs-you') {
      return 'permission'
    }
    if (group === 'failed') {
      status = 'failed'
    } else if (group === 'working' && status !== 'failed') {
      status = 'working'
    }
  }
  return status
}

export function placeKey(computer: BotComputerAnswer): string {
  return computer.executionHost !== LOCAL_EXECUTION_HOST_ID && computer.installationId
    ? `install:${computer.installationId}`
    : computer.key
}

export type Place = Pick<
  HomeRowBase,
  'placeKey' | 'computerKey' | 'pairedHostId' | 'executionHost' | 'hostLabel'
>

export type BotRowExtras = Readonly<{
  workersInfo?: HomeBotWorkersSnapshot
  access: readonly ConnectorAccessRequest[]
  ownChats?: readonly BotRowLineChat[]
  links?: readonly BotRowLineLink[]
  upNext?: number
  chatTree?: HostBotChatTree | 'loading'
}>

export function botRow(
  place: Place,
  answer: Extract<BotComputerAnswer['answer'], { kind: 'bots' }>,
  bot: PhoneBot,
  agents: readonly HomeAgentEntry[],
  now: number,
  extras: BotRowExtras,
  t: Translate
): HomeBotRow {
  const access = extras.access.filter((request) => request.botId === bot.id).length
  const workerCounts = extras.workersInfo?.counts
  const facts = {
    paused: bot.paused,
    line: {
      chatSessionId: bot.chatSessionId ?? null,
      links: extras.links ?? [],
      ...(extras.ownChats ? { chats: extras.ownChats } : {}),
      waits: answer.waits[bot.id] ?? [],
      ...(workerCounts ? { workers: workerCounts } : {}),
      itemsNeedingYou: (answer.needsYou[bot.id] ?? 0) + access
    }
  }
  const rows = agents.map((entry) => entry.agent)
  const line = mobileBotRowLine(facts, rows, now, t)
  const treeSummary = summarizeHomeBotChatTree(extras.chatTree)
  const useTreeFallback =
    !bot.paused && treeSummary.latestActivity !== null && (line === null || line.kind === 'wait')
  const lineAt =
    line?.kind === 'activity'
      ? line.at
      : useTreeFallback
        ? (treeSummary.latestActivity?.at ?? null)
        : null
  const needsYou = mobileBotRowNeedsYou(facts.line, rows, now)
  const asking = line?.kind !== 'paused' && (needsYou > 1 || line?.kind === 'needYouElsewhere')
  const unread = agents.some((entry) => listedAgentVerdict(entry.agent)?.unread === true)
  const previewFacts = botPreviewFacts({
    own: botOwnStatus(agents, now),
    workspaces: extras.workersInfo?.workspaceStatuses ?? [],
    homeUnread: unread,
    paused: bot.paused
  })
  const fallbackText =
    useTreeFallback && treeSummary.latestActivity
      ? [treeSummary.latestActivity.placeLabel, treeSummary.latestActivity.preview]
          .filter(Boolean)
          .join(' · ')
      : ''
  const placeSource =
    line?.kind === 'activity' || line?.kind === 'replying'
      ? (line.place?.source ?? null)
      : useTreeFallback
        ? (treeSummary.latestActivity?.source ?? null)
        : null
  const liveWorkerCount = (workerCounts?.working ?? 0) + (workerCounts?.permission ?? 0)

  return {
    ...place,
    kind: 'bot',
    key: `${place.placeKey}\nbot:${bot.id}`,
    title: bot.name,
    bot,
    dot: foldBotStatus(previewFacts.status, bot.paused),
    line,
    asking,
    upNext: extras.upNext ?? 0,
    placeSource,
    activeWorkersCount: Math.max(liveWorkerCount, treeSummary.runningWorkersCount),
    activeChatsCount: treeSummary.activeChatsCount,
    isRelayed: place.executionHost !== LOCAL_EXECUTION_HOST_ID,
    preview: asking
      ? waitsLine(
          {
            asks: needsYou - (workerCounts?.permission ?? 0) - facts.line.itemsNeedingYou,
            access,
            workers: workerCounts?.permission ?? 0,
            items: answer.needsYou[bot.id] ?? 0
          },
          t
        )
      : useTreeFallback
        ? fallbackText
        : line
          ? mobileBotRowLineText(line, now, t)
          : '',
    age: lineAt === null ? null : formatTimeAgo(lineAt, now, t),
    unread,
    needsYou,
    activityAt: Math.max(lineAt ?? 0, ...rows.map(agentRowTimeAt))
  }
}

export function groupRow(
  place: Place,
  group: BotGroup,
  bots: readonly PhoneBot[],
  agentOf: (paneKey: string) => RuntimeWorktreeAgentRow | undefined,
  unread: boolean,
  now: number,
  t: Translate
): HomeBotRow {
  const faces = botGroupMemberBots(group, bots).map((bot) => ({
    id: bot.id,
    name: bot.name,
    avatar: mobileBotAvatarSource(bot)
  }))
  const line = mobileBotGroupLine(group, faces.length + (group.remoteMembers?.length ?? 0), t)
  return {
    ...place,
    kind: 'group',
    key: `${place.placeKey}\ngroup:${group.id}`,
    title: group.name,
    group,
    faces,
    dot: botGroupStatusOf(group, agentOf),
    preview: line.text,
    age: line.at === null ? null : formatTimeAgo(line.at, now, t),
    unread,
    needsYou: 0,
    activityAt: line.at ?? 0
  }
}

export function keptRows(
  place: Place,
  answer: Extract<BotComputerAnswer['answer'], { kind: 'bots' }>,
  mode: 'pending' | 'offline',
  groups: readonly BotGroup[],
  lastActivity: Readonly<Record<string, number>>,
  now: number,
  t: Translate
): HomeBotRow[] {
  const offline = mode === 'offline'
  const kept = (key: string, title: string) => {
    const at = lastActivity[key] ?? 0
    return {
      ...place,
      key,
      title,
      preview: offline ? botsOfflineWord(t) : '',
      age: offline && at > 0 ? formatTimeAgo(at, now, t) : null,
      unread: false,
      needsYou: 0,
      activityAt: at,
      ...(offline ? { offline: true as const } : {})
    }
  }
  const bots = answer.bots
  const isRelayed = place.executionHost !== LOCAL_EXECUTION_HOST_ID
  return [
    ...bots.map((bot): HomeBotRow => ({
      ...kept(`${place.placeKey}\nbot:${bot.id}`, bot.name),
      kind: 'bot',
      bot,
      dot: null,
      line: null,
      asking: false,
      upNext: 0,
      placeSource: null,
      activeWorkersCount: 0,
      activeChatsCount: 0,
      isRelayed
    })),
    ...groups.map((group): HomeBotRow => ({
      ...kept(`${place.placeKey}\ngroup:${group.id}`, group.name),
      kind: 'group',
      group,
      faces: botGroupMemberBots(group, bots).map((bot) => ({
        id: bot.id,
        name: bot.name,
        avatar: mobileBotAvatarSource(bot)
      })),
      dot: null
    }))
  ]
}
