import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import type { AgentSessionStatusSnapshot } from '../../../src/shared/agent-session/view/agent-session-status-snapshot-fold'
import {
  chatPaneKey,
  chatPaneKeySessionId
} from '../../../src/shared/agent-session/view/chat-pane-address'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import { agentListRowKey } from '../agents/agent-list-rows'
import type { HomeRelayedHostPick } from '../home/home-wsl-host-agents'
import { mobileStructuredSessionStatusFeed } from '../session/native-chat/agent-session/mobile-structured-session-status-feed'
import type { ConnectionState } from '../transport/connection/connection-state'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import { scopeRpcClientToExecutionHost } from '../worktree/execution-hosts/execution-host-scoped-rpc-client'
import { lookupActivityComputerBots, type ActivityBotIndex } from './activity-bot-index'
import { denoiseAssistantMessage } from './activity-row-presentation'

const MAX_MESSAGE_CACHE = 500

export type StructuredStatusOverlayTarget = Readonly<{
  hostId: string
  executionHostId?: ExecutionHostId
  client: RpcClient
}>

export function activityOverlayRowKey(
  hostId: string,
  executionHostId: ExecutionHostId | undefined,
  paneKey: string
): string {
  return agentListRowKey(hostId, executionHostId ? `${executionHostId}:${paneKey}` : paneKey)
}

/** Projects raw `agentSession.subscribeStatus` snapshots onto unified Home row keys via `chatPaneKey(sessionId)`. */
export function projectStructuredStatusOverlay(
  snapshots: readonly {
    hostId: string
    executionHostId?: ExecutionHostId
    snapshot: AgentSessionStatusSnapshot
  }[]
): ReadonlyMap<string, AgentSessionStatusSummary> {
  const byRowKey = new Map<string, AgentSessionStatusSummary>()
  for (const { hostId, executionHostId, snapshot } of snapshots) {
    for (const summary of snapshot.values()) {
      const paneKey = chatPaneKey(summary.sessionId)
      const rowKey = activityOverlayRowKey(hostId, executionHostId, paneKey)
      byRowKey.set(rowKey, summary)
    }
  }
  return byRowKey
}

/** True when a relayed sub-host currently has at least one live structured native-chat session. */
export function relayedHostHasStructuredSession(
  info: HostWorktreeInfo | undefined,
  executionHostId: ExecutionHostId
): boolean {
  if (!info?.agents) {
    return false
  }
  return info.agents.some(
    (entry) =>
      entry.executionHost?.id === executionHostId &&
      (chatPaneKeySessionId(entry.agent.paneKey) !== null ||
        entry.agent.structuredHostOwned === true ||
        entry.agent.address?.startsWith('orca_session_id:') === true)
  )
}

/** Updates an immutable in-memory cache of the most recent non-empty denoised assistant reply per row key. */
export function updateLastAssistantMessageCache(
  previous: ReadonlyMap<string, string>,
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>,
  statusByRowKey: ReadonlyMap<string, AgentSessionStatusSummary>,
  limit = MAX_MESSAGE_CACHE
): ReadonlyMap<string, string> {
  const next = new Map(previous)
  let changed = false
  const record = (rowKey: string, raw: string | null | undefined, prompt?: string | null) => {
    const clean = denoiseAssistantMessage(raw, prompt)
    if (!clean) {
      return
    }
    if (next.get(rowKey) === clean) {
      return
    }
    changed = true
    next.delete(rowKey)
    next.set(rowKey, clean)
  }

  for (const [hostId, info] of Object.entries(worktreeInfo)) {
    const list = info.agents ?? info.lastSeenAgents ?? []
    for (const entry of list) {
      const rowKey = activityOverlayRowKey(hostId, entry.executionHost?.id, entry.agent.paneKey)
      record(rowKey, entry.agent.lastAssistantMessage, entry.agent.prompt)
    }
  }
  for (const [rowKey, summary] of statusByRowKey) {
    record(rowKey, summary.lastAssistantMessage, summary.latestPrompt)
  }

  if (!changed) {
    return previous
  }
  if (next.size > limit) {
    return new Map([...next.entries()].slice(next.size - limit))
  }
  return next
}

function attachStructuredOverlayFeeds(
  activeTargets: readonly StructuredStatusOverlayTarget[],
  onSnapshot: (next: ReadonlyMap<string, AgentSessionStatusSummary>) => void
): () => void {
  const feeds = activeTargets.map((target) => ({
    target,
    feed: mobileStructuredSessionStatusFeed(target.client)
  }))
  const sync = () => {
    onSnapshot(
      projectStructuredStatusOverlay(
        feeds.map(({ target, feed }) => ({
          hostId: target.hostId,
          executionHostId: target.executionHostId,
          snapshot: feed.getSnapshot()
        }))
      )
    )
  }
  const disposers = feeds.map(({ feed }) => feed.subscribe(sync))
  sync()
  return () => {
    for (const dispose of disposers) {
      dispose()
    }
  }
}

export type HomeStructuredStatusOverlay = Readonly<{
  statusByRowKey: ReadonlyMap<string, AgentSessionStatusSummary>
  lastMessageCache: ReadonlyMap<string, string>
}>

const EMPTY_STATUS_MAP: ReadonlyMap<string, AgentSessionStatusSummary> = new Map()
const EMPTY_MESSAGE_CACHE: ReadonlyMap<string, string> = new Map()

/**
 * Subscribes to `mobileStructuredSessionStatusFeed` (`agentSession.subscribeStatus`) while Home is
 * focused, covering connected direct hosts plus relayed sub-hosts that have active structured chats.
 */
export function useHomeStructuredStatusOverlay(args: {
  clients: readonly { hostId: string; client: RpcClient }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  relayedPicks: readonly HomeRelayedHostPick[]
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  botIndex?: ActivityBotIndex
  homeFocused: boolean
}): HomeStructuredStatusOverlay {
  const { clients, hostStates, relayedPicks, worktreeInfo, botIndex, homeFocused } = args

  const targets = useMemo((): StructuredStatusOverlayTarget[] => {
    if (!homeFocused) {
      return []
    }
    const list: StructuredStatusOverlayTarget[] = []
    const clientByHost = new Map<string, RpcClient>()
    for (const entry of clients) {
      if (hostStates[entry.hostId] === 'connected') {
        clientByHost.set(entry.hostId, entry.client)
        list.push({ hostId: entry.hostId, client: entry.client })
      }
    }
    for (const pick of relayedPicks) {
      const desktopClient = clientByHost.get(pick.desktopHostId)
      if (!desktopClient) {
        continue
      }
      const computer = lookupActivityComputerBots(
        botIndex,
        pick.desktopHostId,
        pick.host.hostId,
        pick.host.installationId
      )
      const hasNonWslBots =
        !pick.host.wsl && computer?.enabled === true && computer.homeAgentsByWorktreeId.size > 0
      if (
        !relayedHostHasStructuredSession(worktreeInfo[pick.desktopHostId], pick.host.hostId) &&
        !hasNonWslBots
      ) {
        continue
      }
      list.push({
        hostId: pick.desktopHostId,
        executionHostId: pick.host.hostId,
        client: scopeRpcClientToExecutionHost(desktopClient, pick.host.hostId)
      })
    }
    return list
  }, [clients, hostStates, relayedPicks, worktreeInfo, botIndex, homeFocused])

  const targetSignature = targets
    .map((target) => `${target.hostId}\0${target.executionHostId ?? ''}`)
    .join('\n')
  const targetsRef = useRef(targets)
  useEffect(() => {
    targetsRef.current = targets
  }, [targets])

  const [statusByRowKey, setStatusByRowKey] =
    useState<ReadonlyMap<string, AgentSessionStatusSummary>>(EMPTY_STATUS_MAP)
  const lastMessageCacheRef = useRef<ReadonlyMap<string, string>>(EMPTY_MESSAGE_CACHE)
  const [lastMessageCache, setLastMessageCache] =
    useState<ReadonlyMap<string, string>>(EMPTY_MESSAGE_CACHE)

  useEffect(() => {
    if (!homeFocused || targetsRef.current.length === 0) {
      return undefined
    }
    return attachStructuredOverlayFeeds(targetsRef.current, setStatusByRowKey)
  }, [homeFocused, targetSignature])

  useEffect(() => {
    const next = updateLastAssistantMessageCache(
      lastMessageCacheRef.current,
      worktreeInfo,
      statusByRowKey
    )
    if (next !== lastMessageCacheRef.current) {
      lastMessageCacheRef.current = next
      setLastMessageCache(next)
    }
  }, [worktreeInfo, statusByRowKey])

  return useMemo(() => ({ statusByRowKey, lastMessageCache }), [statusByRowKey, lastMessageCache])
}
