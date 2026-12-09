import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../src/shared/execution-host/execution-host'
import type {
  CrossStoreWorkspaceLineage,
  WorkspaceLineageEdge
} from '../../../src/shared/worktree/lineage-types'
import {
  normalizeWorkspaceSessionKeyToWorkspaceId,
  workspaceKeyOfRow
} from '../../../src/shared/workspace/identity/workspace-scope'
import { hostBotsKey } from '../bots/host-bots-read'
import type {
  HomeAgentBot,
  HomeAgentEntry,
  HostWorktreeInfo
} from '../worktree/catalog/home-worktree-info'
import {
  lookupActivityBotByName,
  lookupActivityComputerBots,
  toActivityRowBot,
  type ActivityBotIndex,
  type ActivityBotRole,
  type ActivityRowBot
} from './activity-bot-index'

export {
  buildActivityBotIndex,
  EMPTY_ACTIVITY_BOT_INDEX,
  type ActivityBotIndex,
  type ActivityBotRole,
  type ActivityComputerBots,
  type ActivityRowBot
} from './activity-bot-index'

export type ActivityResolvedBot = Readonly<{ bot: ActivityRowBot; botRole: ActivityBotRole }>

type LineageWorktreeNode = {
  worktreeId: string
  entryBot?: HomeAgentBot
  bot?: string
  botHome?: true
  workspaceLineage?: WorkspaceLineageEdge | null
  parentWorktreeId?: string | null
  crossStoreParent?: CrossStoreWorkspaceLineage
}

export type ActivityBotResolutionContext = Readonly<{
  botIndex?: ActivityBotIndex
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  nodesByHostKey: Map<string, Map<string, LineageWorktreeNode>>
}>

const MAX_LINEAGE_HOPS = 16

export function createActivityBotResolutionContext(
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>,
  botIndex?: ActivityBotIndex
): ActivityBotResolutionContext {
  return { botIndex, worktreeInfo, nodesByHostKey: new Map() }
}

function mergeNode(
  map: Map<string, LineageWorktreeNode>,
  worktreeId: string,
  patch: Omit<LineageWorktreeNode, 'worktreeId'>
): void {
  const existing = map.get(worktreeId)
  if (!existing) {
    map.set(worktreeId, { worktreeId, ...patch })
    return
  }
  existing.entryBot ??= patch.entryBot
  existing.bot ??= patch.bot
  existing.botHome ??= patch.botHome
  existing.workspaceLineage ??= patch.workspaceLineage
  existing.parentWorktreeId ??= patch.parentWorktreeId
  existing.crossStoreParent ??= patch.crossStoreParent
}

function getHostLineageNodes(
  context: ActivityBotResolutionContext,
  pairedHostId: string,
  executionHostId: ExecutionHostId
): Map<string, LineageWorktreeNode> {
  const cacheKey = hostBotsKey(pairedHostId, executionHostId)
  const cached = context.nodesByHostKey.get(cacheKey)
  if (cached) {
    return cached
  }
  const map = new Map<string, LineageWorktreeNode>()
  const info = context.worktreeInfo[pairedHostId]
  if (info) {
    const catalogRows =
      executionHostId === LOCAL_EXECUTION_HOST_ID
        ? info.rows?.filter((row) => !row.hostId || row.hostId === LOCAL_EXECUTION_HOST_ID)
        : info.relayedRows?.[executionHostId]
    for (const row of catalogRows ?? []) {
      mergeNode(map, row.worktreeId, {
        bot: row.bot,
        botHome: row.botHome,
        workspaceLineage: row.workspaceLineage,
        parentWorktreeId: row.parentWorktreeId,
        crossStoreParent: row.crossStoreParent
      })
    }
    for (const list of [info.agents, info.lastSeenAgents]) {
      for (const item of list ?? []) {
        if ((item.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID) !== executionHostId) {
          continue
        }
        mergeNode(map, item.worktreeId, {
          entryBot: item.bot,
          bot: item.worktreeBot,
          botHome: item.worktreeBotHome,
          workspaceLineage: item.workspaceLineage,
          parentWorktreeId: item.parentWorktreeId,
          crossStoreParent: item.crossStoreParent
        })
      }
    }
  }
  context.nodesByHostKey.set(cacheKey, map)
  return map
}

type Hop = {
  pairedHostId: string
  executionHostId: ExecutionHostId
  installationId?: string
  worktreeId: string
  isStart: boolean
}

function resolveFromLineage(
  context: ActivityBotResolutionContext,
  hostId: string,
  executionHostId: ExecutionHostId,
  installationId: string | undefined,
  entry: HomeAgentEntry
): { resolved: ActivityResolvedBot | null; degraded: ActivityRowBot | null } {
  const queue: Hop[] = [
    {
      pairedHostId: hostId,
      executionHostId,
      installationId,
      worktreeId: entry.worktreeId,
      isStart: true
    }
  ]
  const visited = new Set<string>()
  let degraded: ActivityRowBot | null = null
  let hops = 0

  while (queue.length > 0 && hops < MAX_LINEAGE_HOPS) {
    const hop = queue.shift()!
    const visitKey = `${hostBotsKey(hop.pairedHostId, hop.executionHostId)}\n${hop.worktreeId}`
    if (visited.has(visitKey)) {
      continue
    }
    visited.add(visitKey)
    hops += 1

    const hopComputer = lookupActivityComputerBots(
      context.botIndex,
      hop.pairedHostId,
      hop.executionHostId,
      hop.installationId
    )
    const hopDisabled = hopComputer?.enabled === false
    const catalogNode = getHostLineageNodes(context, hop.pairedHostId, hop.executionHostId).get(
      hop.worktreeId
    )
    const node: LineageWorktreeNode | undefined = hop.isStart
      ? {
          worktreeId: entry.worktreeId,
          entryBot: entry.bot ?? catalogNode?.entryBot,
          bot: entry.worktreeBot ?? catalogNode?.bot,
          botHome: entry.worktreeBotHome ?? catalogNode?.botHome,
          workspaceLineage: entry.workspaceLineage ?? catalogNode?.workspaceLineage,
          parentWorktreeId: entry.parentWorktreeId ?? catalogNode?.parentWorktreeId,
          crossStoreParent: entry.crossStoreParent ?? catalogNode?.crossStoreParent
        }
      : catalogNode

    if (!hop.isStart && !hopDisabled) {
      const homeBot = hopComputer?.byHomeWorktreeId.get(hop.worktreeId)
      if (homeBot) {
        return { resolved: { bot: homeBot, botRole: 'worker' }, degraded }
      }
      if (node?.entryBot) {
        return { resolved: { bot: toActivityRowBot(node.entryBot), botRole: 'worker' }, degraded }
      }
      const ancestorName = node?.bot?.trim()
      if (ancestorName) {
        const matched = lookupActivityBotByName(hopComputer, ancestorName)
        if (matched) {
          return { resolved: { bot: matched, botRole: 'worker' }, degraded }
        }
        degraded ??= { name: ancestorName, avatar: null }
      }
    }

    if (!hopDisabled) {
      const folderEdgeKey =
        node?.workspaceLineage?.parentWorkspaceKey ??
        (hop.executionHostId === LOCAL_EXECUTION_HOST_ID
          ? context.worktreeInfo[hop.pairedHostId]?.workspaceLineage?.[
              workspaceKeyOfRow(hop.worktreeId)
            ]?.parentWorkspaceKey
          : undefined)
      const parentIds = [
        folderEdgeKey ? normalizeWorkspaceSessionKeyToWorkspaceId(folderEdgeKey) : null,
        node?.parentWorktreeId ?? null
      ]
      for (const parentWorktreeId of parentIds) {
        if (parentWorktreeId) {
          queue.push({ ...hop, worktreeId: parentWorktreeId, isStart: false })
        }
      }
    }

    const crossParent = node?.crossStoreParent?.parent
    if (crossParent?.installationId && crossParent.workspaceKey) {
      const parentComputer = context.botIndex?.byInstallationId.get(crossParent.installationId)
      if (parentComputer?.enabled) {
        const parentWorktreeId = normalizeWorkspaceSessionKeyToWorkspaceId(crossParent.workspaceKey)
        const homeBot = parentComputer.byHomeWorktreeId.get(parentWorktreeId)
        if (homeBot) {
          return { resolved: { bot: homeBot, botRole: 'worker' }, degraded }
        }
        queue.push({
          pairedHostId: parentComputer.pairedHostId,
          executionHostId: parentComputer.executionHost,
          installationId: crossParent.installationId,
          worktreeId: parentWorktreeId,
          isStart: false
        })
      }
    }
  }
  return { resolved: null, degraded }
}

/** Resolves levels 1-3 of bot attribution (exact Home -> worktree.bot -> lineage / crossStoreParent). */
export function resolveActivityEntryBot(
  context: ActivityBotResolutionContext,
  hostId: string,
  entry: HomeAgentEntry
): ActivityResolvedBot | null {
  const executionHostId = entry.executionHost?.id ?? LOCAL_EXECUTION_HOST_ID
  const installationId = entry.executionHost?.installationId
  const computer = lookupActivityComputerBots(
    context.botIndex,
    hostId,
    executionHostId,
    installationId
  )
  const localBotsDisabled = computer?.enabled === false

  if (!localBotsDisabled) {
    if (entry.workerBot) {
      return { bot: toActivityRowBot(entry.workerBot), botRole: 'worker' }
    }
    const homeBot = computer?.byHomeWorktreeId.get(entry.worktreeId)
    if (homeBot) {
      return { bot: homeBot, botRole: 'home' }
    }
    if (entry.bot) {
      return { bot: toActivityRowBot(entry.bot), botRole: 'home' }
    }
  }

  const rawBotName = entry.worktreeBot?.trim()
  if (!localBotsDisabled && rawBotName) {
    const matched = lookupActivityBotByName(computer, rawBotName)
    if (matched) {
      return { bot: matched, botRole: entry.worktreeBotHome === true ? 'home' : 'worker' }
    }
    if (entry.worktreeBotHome === true) {
      return { bot: { name: rawBotName, avatar: null }, botRole: 'home' }
    }
  }

  const lineage = resolveFromLineage(context, hostId, executionHostId, installationId, entry)
  if (lineage.resolved) {
    return lineage.resolved
  }
  if (!localBotsDisabled && entry.agent.parentPaneKey) {
    const parentHomeBot = computer?.byHomeChatPaneKey.get(entry.agent.parentPaneKey)
    if (parentHomeBot) {
      return { bot: parentHomeBot, botRole: 'worker' }
    }
  }
  if (!localBotsDisabled && rawBotName) {
    return {
      bot: { name: rawBotName, avatar: null },
      botRole: entry.worktreeBotHome === true ? 'home' : 'worker'
    }
  }
  return lineage.degraded ? { bot: lineage.degraded, botRole: 'worker' } : null
}
