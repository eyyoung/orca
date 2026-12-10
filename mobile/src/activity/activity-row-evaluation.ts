import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import {
  agentListRowKey,
  listedAgentVerdict,
  type AgentActivityChange,
  type ListedAgentVerdict
} from '../agents/agent-list-rows'
import type { HostProfile } from '../host-catalog/host-profile'
import type { ConnectionState } from '../transport/connection/connection-state'
import { agentRowTimeAt, type AgentDotState } from '../worktree/agent-lineage/agent-row-display'
import type { HomeAgentEntry, HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { ActivityBotIndex, ActivityBotResolutionContext } from './activity-bot-resolution'
import {
  extractAgentSessionId,
  filterVisibleActivityEntries,
  mergeBotChatTreeWorkersForHost,
  type HomeBotChatTreeEntry
} from './activity-bot-workers'
import {
  isRowClearedLocally,
  isRowDismissedLocally,
  isSettledClearableState,
  resolveHybridUnread,
  type MobileActivityDismissedSnapshot,
  type MobileActivityMarksSnapshot
} from './activity-marks-rules'
import type { ActivityInterventionReason } from './activity-row-presentation'
import { deriveOverlayStateAndReason } from './activity-state-classification'
import {
  buildHostWorktreeCatalogView,
  isWorktreeMissingFromLiveCatalog
} from './activity-worktree-catalog'

export type ActivityCommandInput = Readonly<{
  hosts: readonly HostProfile[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  now: number
  pendingActivity?: Readonly<Record<string, AgentActivityChange>>
  marks: MobileActivityMarksSnapshot
  dismissedMarks?: MobileActivityDismissedSnapshot
  statusByRowKey: ReadonlyMap<string, AgentSessionStatusSummary>
  lastMessageCache: ReadonlyMap<string, string>
  botIndex?: ActivityBotIndex
  botChatTrees?: readonly HomeBotChatTreeEntry[]
  pendingClosedKeys?: ReadonlySet<string>
  relayedLabels?: ReadonlyMap<string, string>
}>

export type EvaluatedActivityEntry = Readonly<{
  entry: HomeAgentEntry
  key: string
  server: string | undefined
  overlay: AgentSessionStatusSummary | undefined
  liveVerdict: ListedAgentVerdict | undefined
  dotState: AgentDotState
  reason: ActivityInterventionReason
  stopping: boolean
  timeAt: number
  locallyCleared: boolean
  unread: boolean
  clearable: boolean
  worktreeMissing: boolean
}>

export function activityRowKeyForEntry(
  hostId: string,
  server: string | undefined,
  paneKey: string
): string {
  return agentListRowKey(hostId, server ? `${server}:${paneKey}` : paneKey)
}

export function resolveHostMergedEntries(
  input: ActivityCommandInput,
  hostId: string
): { mergedEntries: HomeAgentEntry[]; live: boolean; connected: boolean } {
  const info = input.worktreeInfo[hostId]
  const connected = input.hostStates[hostId] === 'connected'
  const liveAgents = connected && !info?.catalogUnavailable ? info?.agents : undefined
  const live = liveAgents !== undefined
  const rawEntries = liveAgents ?? info?.lastSeenAgents ?? info?.agents ?? []
  const mergedEntries = input.botChatTrees?.length
    ? mergeBotChatTreeWorkersForHost({
        hostId,
        entries: rawEntries,
        chatTrees: input.botChatTrees,
        worktreeInfo: input.worktreeInfo,
        hosts: input.hosts,
        botIndex: input.botIndex,
        now: input.now,
        pendingClosedKeys: input.pendingClosedKeys,
        relayedLabels: input.relayedLabels
      })
    : [...rawEntries]
  return { mergedEntries, live, connected }
}

export function evaluateHostActivityEntries(args: {
  input: ActivityCommandInput
  hostId: string
  botContext: ActivityBotResolutionContext
}): {
  entries: HomeAgentEntry[]
  evaluatedByKey: Map<string, EvaluatedActivityEntry>
  live: boolean
  connected: boolean
} {
  const { input, hostId, botContext } = args
  const info = input.worktreeInfo[hostId]
  const { mergedEntries, live, connected } = resolveHostMergedEntries(input, hostId)
  const visibleEntries = filterVisibleActivityEntries({
    hostId,
    entries: mergedEntries,
    worktreeInfo: input.worktreeInfo,
    statusByRowKey: input.statusByRowKey,
    pendingClosedKeys: input.pendingClosedKeys,
    botIndex: input.botIndex,
    botContext
  })
  const catalogView = buildHostWorktreeCatalogView(connected, info)
  const evaluatedByKey = new Map<string, EvaluatedActivityEntry>()
  const entries: HomeAgentEntry[] = []

  for (const entry of visibleEntries) {
    const server = entry.executionHost?.id
    const key = activityRowKeyForEntry(hostId, server, entry.agent.paneKey)
    const { agent } = entry
    const verdict = listedAgentVerdict(agent)
    const liveVerdict = live && !server ? verdict : undefined
    const sessionId = extractAgentSessionId(agent)
    const canonicalChatKey = sessionId
      ? activityRowKeyForEntry(hostId, server, chatPaneKey(sessionId))
      : null
    const overlay = live
      ? (input.statusByRowKey.get(key) ??
        (canonicalChatKey ? input.statusByRowKey.get(canonicalChatKey) : undefined))
      : undefined
    const mark = input.marks[key]
    const pending = input.pendingActivity?.[key]
    const { dotState, reason, stopping } = deriveOverlayStateAndReason({
      agent,
      overlay,
      verdictStatus: verdict?.status,
      live,
      now: input.now
    })
    const timeAt = overlay?.statusStartedAt ?? verdict?.sortAt ?? agentRowTimeAt(agent)
    if (isRowDismissedLocally(input.dismissedMarks?.[key], timeAt)) {
      continue
    }
    const pendingCleared = pending !== undefined && 'cleared' in pending
    const locallyCleared = live && (pendingCleared || isRowClearedLocally(mark, timeAt, dotState))
    const worktreeMissing = isWorktreeMissingFromLiveCatalog(
      catalogView,
      server ?? LOCAL_EXECUTION_HOST_ID,
      entry.worktreeId
    )
    // A1: Auto-hide cleared or settled orphan rows once their target worktree is proven missing/archived/removing;
    // keep unsettled orphans visible so active interruptions are never silently lost.
    if (worktreeMissing && (locallyCleared || isSettledClearableState(dotState))) {
      continue
    }
    const unread = !live
      ? false
      : pending !== undefined && 'unread' in pending
        ? pending.unread
        : resolveHybridUnread({ dotState, timeAt, serverUnread: liveVerdict?.unread, mark })
    const clearable =
      live &&
      !locallyCleared &&
      (liveVerdict?.clearable === true || isSettledClearableState(dotState))

    entries.push(entry)
    evaluatedByKey.set(key, {
      entry,
      key,
      server,
      overlay,
      liveVerdict,
      dotState,
      reason,
      stopping,
      timeAt,
      locallyCleared,
      unread,
      clearable,
      worktreeMissing
    })
  }
  return { entries, evaluatedByKey, live, connected }
}
