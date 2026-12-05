// Prepares bot maps, activity mark target descriptors, and per-target live fusion maps for useHomeGlobalSessions.
import { botHomeWorktreeId } from '../../bots/host-bots-read'
import { mobileStructuredSessionStatusFeed } from '../../session/native-chat/agent-session/mobile-structured-session-status-feed'
import type { HomeAgentBot, HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeComputerBots } from '../bots/home-bots-query'
import type { HomeActivityMarkTargetDescriptor } from './home-activity-marks-sync'
import {
  homeSessionTargetKey,
  type HomeGlobalSessionItem,
  type HomeSessionTarget
} from './home-global-session-types'
import { homeSessionTabsFeed, type HomeTargetLineageSnapshot } from './home-session-tabs-feed'
import { fuseTargetGlobalSessions } from './project-home-global-sessions'
import type { HostCapsInfo } from './use-home-session-target-feeds'

export function buildHomeActivityMarkDescriptors(
  targets: readonly HomeSessionTarget[],
  pairedCapsByHostId: ReadonlyMap<string, HostCapsInfo>,
  childCapsByTargetKey: ReadonlyMap<string, HostCapsInfo>
): HomeActivityMarkTargetDescriptor[] {
  return targets.map((target) => {
    const parentCaps = pairedCapsByHostId.get(target.hostId)?.capabilities ?? null
    const targetCaps = target.isRelayed
      ? (childCapsByTargetKey.get(target.targetKey)?.capabilities ?? null)
      : parentCaps
    return {
      targetKey: target.targetKey,
      hostId: target.hostId,
      executionHostId: target.executionHostId,
      isRelayed: target.isRelayed,
      client: target.connected ? target.client : null,
      parentClient: target.parentClient ?? null,
      targetCapabilities: targetCaps,
      parentCapabilities: parentCaps
    }
  })
}

export function buildHomeBotsByTargetKey(
  botsByHost: Readonly<Record<string, HomeComputerBots | undefined>> | undefined
): Map<string, Map<string, HomeAgentBot>> {
  const byTarget = new Map<string, Map<string, HomeAgentBot>>()
  if (!botsByHost) {
    return byTarget
  }
  for (const [pairedHostId, computerBots] of Object.entries(botsByHost)) {
    if (!computerBots) {
      continue
    }
    for (const entry of computerBots.answers) {
      if (entry.answer.kind !== 'bots') {
        continue
      }
      const targetKey = homeSessionTargetKey(pairedHostId, entry.executionHost)
      let botMap = byTarget.get(targetKey)
      if (!botMap) {
        botMap = new Map()
        byTarget.set(targetKey, botMap)
      }
      for (const bot of entry.answer.bots) {
        botMap.set(botHomeWorktreeId(bot), {
          id: bot.id,
          name: bot.name,
          avatar: bot.avatar
        })
      }
    }
  }
  return byTarget
}

export function hasLoadedTargetWorktrees(args: {
  target: Pick<HomeSessionTarget, 'targetKey' | 'hostId' | 'isRelayed'>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  relayedWorktreesByTargetKey: ReadonlyMap<string, readonly Worktree[]>
}): boolean {
  return args.target.isRelayed
    ? args.relayedWorktreesByTargetKey.has(args.target.targetKey)
    : args.worktreeInfo[args.target.hostId]?.rows !== undefined
}

export function fuseAllLiveTargetGlobalSessions(args: {
  targets: readonly HomeSessionTarget[]
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  relayedWorktreesByTargetKey: ReadonlyMap<string, readonly Worktree[]>
  lineageByTargetKey: ReadonlyMap<string, HomeTargetLineageSnapshot>
  botsByTargetKey: ReadonlyMap<string, ReadonlyMap<string, HomeAgentBot>>
  getCompletedAt: (targetKey: string, paneKey: string) => number | undefined
  localLastSentAtByKey: ReadonlyMap<string, number>
  now: number
}): Map<string, readonly HomeGlobalSessionItem[]> {
  const byTarget = new Map<string, readonly HomeGlobalSessionItem[]>()
  for (const target of args.targets) {
    if (!target.connected || !target.client) {
      continue
    }
    const tabsSnapshot = homeSessionTabsFeed(target.client).getSnapshot()
    const statusFeed = mobileStructuredSessionStatusFeed(target.client)
    const worktrees = target.isRelayed
      ? args.relayedWorktreesByTargetKey.get(target.targetKey)
      : args.worktreeInfo[target.hostId]?.rows
    if (!tabsSnapshot.ready && !(tabsSnapshot.unavailable && worktrees !== undefined)) {
      continue
    }
    const fallbackWorkspaceLineage = !target.isRelayed
      ? args.worktreeInfo[target.hostId]?.workspaceLineage
      : undefined
    const lineage =
      args.lineageByTargetKey.get(target.targetKey) ??
      (fallbackWorkspaceLineage
        ? { lineage: {}, workspaceLineage: fallbackWorkspaceLineage }
        : null)

    byTarget.set(
      target.targetKey,
      fuseTargetGlobalSessions({
        target,
        tabsSnapshot,
        structuredStatusBySessionId: statusFeed.getSnapshot(),
        structuredNamesBySessionId: statusFeed.getNamingSnapshot(),
        worktrees: worktrees ?? [],
        lineage,
        botByHomeWorktreeId: args.botsByTargetKey.get(target.targetKey),
        getCompletedAt: args.getCompletedAt,
        localLastSentAtByKey: args.localLastSentAtByKey,
        now: args.now
      })
    )
  }
  return byTarget
}
