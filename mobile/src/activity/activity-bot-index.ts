import type { Bot } from '../../../src/shared/bot-types'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../src/shared/execution-host/execution-host'
import { botHomeWorktreeId, hostBotsKey } from '../bots/host-bots-read'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import type { HomeAgentBot } from '../worktree/catalog/home-worktree-info'

export type ActivityBotRole = 'home' | 'worker'

/** Pure JSON-serializable bot identity stored on ActivityCommandRow (safe for structural equality). */
export type ActivityRowBot = Readonly<{
  id?: string
  name: string
  avatar: string | null
  avatarColor?: Bot['avatarColor']
  avatarOutfit?: Bot['avatarOutfit']
}>

export type ActivityComputerBots = Readonly<{
  key: string
  pairedHostId: string
  executionHost: ExecutionHostId
  installationId?: string
  enabled: boolean
  byHomeWorktreeId: ReadonlyMap<string, ActivityRowBot>
  homeAgentsByWorktreeId: ReadonlyMap<string, HomeAgentBot>
  byHomeChatPaneKey: ReadonlyMap<string, ActivityRowBot>
  homeChatPaneKeys: ReadonlySet<string>
  homeChatSessionIds: ReadonlySet<string>
  byNameExact: ReadonlyMap<string, ActivityRowBot>
  byNameLower: ReadonlyMap<string, ActivityRowBot>
}>

export type ActivityBotIndex = Readonly<{
  byHostKey: ReadonlyMap<string, ActivityComputerBots>
  byInstallationId: ReadonlyMap<string, ActivityComputerBots>
}>

export const EMPTY_ACTIVITY_BOT_INDEX: ActivityBotIndex = {
  byHostKey: new Map(),
  byInstallationId: new Map()
}

export function toActivityRowBot(
  bot: Pick<Bot, 'name' | 'avatar' | 'avatarColor' | 'avatarOutfit'> & { id?: string }
): ActivityRowBot {
  return {
    ...(bot.id ? { id: bot.id } : {}),
    name: bot.name,
    avatar: bot.avatar,
    ...(bot.avatarColor != null ? { avatarColor: bot.avatarColor } : {}),
    ...(bot.avatarOutfit != null ? { avatarOutfit: bot.avatarOutfit } : {})
  }
}

export function toHomeAgentBot(
  bot: Pick<Bot, 'name' | 'avatar' | 'avatarColor' | 'avatarOutfit'> & { id: string }
): HomeAgentBot {
  return {
    id: bot.id,
    name: bot.name,
    avatar: bot.avatar,
    ...(bot.avatarColor != null ? { avatarColor: bot.avatarColor } : {}),
    ...(bot.avatarOutfit != null ? { avatarOutfit: bot.avatarOutfit } : {})
  }
}

/** Builds a read-only multi-host bot index from `useHomeBots()` computers (direct + relayed + kept cache). */
export function buildActivityBotIndex(computers: readonly HomeComputerEntry[]): ActivityBotIndex {
  if (computers.length === 0) {
    return EMPTY_ACTIVITY_BOT_INDEX
  }
  const byHostKey = new Map<string, ActivityComputerBots>()
  const byInstallationId = new Map<string, ActivityComputerBots>()

  for (const computer of computers) {
    if (computer.answer.kind !== 'bots') {
      continue
    }
    const byHomeWorktreeId = new Map<string, ActivityRowBot>()
    const homeAgentsByWorktreeId = new Map<string, HomeAgentBot>()
    const byHomeChatPaneKey = new Map<string, ActivityRowBot>()
    const homeChatPaneKeys = new Set<string>()
    const homeChatSessionIds = new Set<string>()
    const byNameExact = new Map<string, ActivityRowBot>()
    const byNameLower = new Map<string, ActivityRowBot>()

    if (computer.answer.enabled) {
      for (const phoneBot of computer.answer.bots) {
        const rowBot = toActivityRowBot(phoneBot)
        const homeWorktreeId = botHomeWorktreeId(phoneBot)
        byHomeWorktreeId.set(homeWorktreeId, rowBot)
        homeAgentsByWorktreeId.set(homeWorktreeId, toHomeAgentBot(phoneBot))
        if (phoneBot.chatSessionId) {
          const paneKey = chatPaneKey(phoneBot.chatSessionId)
          homeChatSessionIds.add(phoneBot.chatSessionId)
          homeChatPaneKeys.add(paneKey)
          byHomeChatPaneKey.set(paneKey, rowBot)
        }
        const trimmed = phoneBot.name.trim()
        if (trimmed) {
          if (!byNameExact.has(trimmed)) {
            byNameExact.set(trimmed, rowBot)
          }
          const lower = trimmed.toLowerCase()
          if (!byNameLower.has(lower)) {
            byNameLower.set(lower, rowBot)
          }
        }
      }
    }

    const bucket: ActivityComputerBots = {
      key: computer.key,
      pairedHostId: computer.pairedHostId,
      executionHost: computer.executionHost,
      ...(computer.installationId ? { installationId: computer.installationId } : {}),
      enabled: computer.answer.enabled,
      byHomeWorktreeId,
      homeAgentsByWorktreeId,
      byHomeChatPaneKey,
      homeChatPaneKeys,
      homeChatSessionIds,
      byNameExact,
      byNameLower
    }

    byHostKey.set(computer.key, bucket)
    if (computer.installationId) {
      const existing = byInstallationId.get(computer.installationId)
      if (!existing || (!existing.enabled && bucket.enabled)) {
        byInstallationId.set(computer.installationId, bucket)
      }
    }
  }

  return { byHostKey, byInstallationId }
}

export function lookupActivityComputerBots(
  botIndex: ActivityBotIndex | undefined,
  pairedHostId: string,
  executionHostId: ExecutionHostId,
  installationId?: string
): ActivityComputerBots | undefined {
  if (!botIndex) {
    return undefined
  }
  const direct = botIndex.byHostKey.get(hostBotsKey(pairedHostId, executionHostId))
  if (direct) {
    return direct
  }
  if (installationId) {
    const byInstall = botIndex.byInstallationId.get(installationId)
    if (byInstall) {
      return byInstall
    }
  }
  // A paired desktop's Bots switch off hides its relayed servers unless another enabled desktop relays them.
  if (executionHostId !== LOCAL_EXECUTION_HOST_ID) {
    const parentDesktop = botIndex.byHostKey.get(hostBotsKey(pairedHostId))
    if (parentDesktop?.enabled === false) {
      return parentDesktop
    }
  }
  return undefined
}

export function lookupActivityBotByName(
  computer: ActivityComputerBots | undefined,
  rawName: string
): ActivityRowBot | undefined {
  if (!computer?.enabled) {
    return undefined
  }
  return computer.byNameExact.get(rawName) ?? computer.byNameLower.get(rawName.toLowerCase())
}
