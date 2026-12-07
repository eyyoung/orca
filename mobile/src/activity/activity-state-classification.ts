import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import { agentDotState, type AgentDotState } from '../worktree/agent-lineage/agent-row-display'
import type { ActivityPartition } from './activity-rank-lock'
import type { ActivityInterventionReason } from './activity-row-presentation'

export function deriveOverlayStateAndReason(args: {
  agent: HomeAgentEntry['agent']
  overlay: AgentSessionStatusSummary | undefined
  verdictStatus: AgentDotState | undefined
  live: boolean
  now: number
}): { dotState: AgentDotState; reason: ActivityInterventionReason; stopping: boolean } {
  const { agent, overlay, verdictStatus, live, now } = args
  if (!live) {
    return { dotState: 'idle', reason: null, stopping: false }
  }
  if (overlay && overlay.status !== null) {
    if (overlay.status === 'attention') {
      if (overlay.awaitsApproval) {
        return { dotState: 'blocked', reason: 'approval', stopping: false }
      }
      if (overlay.awaitsBlockingQuestion || overlay.attentionAsksOnlyQuestions) {
        return { dotState: 'waiting', reason: 'question', stopping: false }
      }
      return { dotState: 'blocked', reason: 'approval', stopping: false }
    }
    if (overlay.awaitsAnswer || overlay.awaitsQuestion) {
      return { dotState: 'waiting', reason: 'question', stopping: false }
    }
    if (
      overlay.usageLimitContinue &&
      (overlay.usageLimitContinue.state === 'scheduled' ||
        overlay.usageLimitContinue.state === 'failed')
    ) {
      return {
        dotState: verdictStatus ?? agentDotState(agent, now),
        reason: 'usage-limit',
        stopping: false
      }
    }
    if (overlay.status === 'working') {
      return {
        dotState: agent.workingMode === 'monitoring' ? 'monitoring' : 'working',
        reason: null,
        stopping: overlay.stopping === true || agent.mainAgent?.stopping === true
      }
    }
    if (overlay.turnOutcome === 'failure' || overlay.turnOutcome === 'interruption') {
      return { dotState: 'failed', reason: 'failed', stopping: false }
    }
    if (overlay.turnOutcome === 'unconfirmed') {
      return { dotState: 'unconfirmed', reason: 'failed', stopping: false }
    }
    if (overlay.turnOutcome === 'cancellation' || overlay.turnOutcome === 'superseded') {
      return { dotState: 'interrupted', reason: null, stopping: false }
    }
    if (overlay.turnOutcome === 'success') {
      return { dotState: 'done', reason: null, stopping: false }
    }
  }
  const dotState = verdictStatus ?? agentDotState(agent, now)
  const stopping = dotState === 'working' && agent.mainAgent?.stopping === true
  const reason: ActivityInterventionReason =
    dotState === 'blocked'
      ? 'approval'
      : dotState === 'waiting' || dotState === 'permission'
        ? 'question'
        : dotState === 'failed' || dotState === 'unconfirmed'
          ? 'failed'
          : null
  return { dotState, reason, stopping }
}

export function classifyActivityPartition(args: {
  dotState: AgentDotState
  reason: ActivityInterventionReason
  unread: boolean
  stopping: boolean
  stale: boolean
  locallyCleared: boolean
}): { naturalPartition: ActivityPartition; naturalSubRank: number } {
  const { dotState, reason, unread, stopping, stale, locallyCleared } = args
  if (stale) {
    return { naturalPartition: 'collapsed', naturalSubRank: 2 }
  }
  if (locallyCleared) {
    return { naturalPartition: 'collapsed', naturalSubRank: 1 }
  }
  if (reason === 'approval') {
    return { naturalPartition: 'needs-you', naturalSubRank: 0 }
  }
  if (reason === 'question') {
    return { naturalPartition: 'needs-you', naturalSubRank: 1 }
  }
  if ((dotState === 'failed' || dotState === 'unconfirmed') && unread) {
    return { naturalPartition: 'needs-you', naturalSubRank: 2 }
  }
  if (reason === 'usage-limit') {
    return { naturalPartition: 'needs-you', naturalSubRank: 3 }
  }
  if (dotState === 'working' && !stopping) {
    return { naturalPartition: 'working', naturalSubRank: 0 }
  }
  if (dotState === 'monitoring') {
    return { naturalPartition: 'working', naturalSubRank: 1 }
  }
  if (dotState === 'working' && stopping) {
    return { naturalPartition: 'working', naturalSubRank: 2 }
  }
  if (dotState === 'idle') {
    return { naturalPartition: 'collapsed', naturalSubRank: 0 }
  }
  const topRecent =
    (dotState === 'done' && unread) ||
    ((dotState === 'failed' || dotState === 'unconfirmed') && !unread)
  return { naturalPartition: 'recent', naturalSubRank: topRecent ? 0 : 1 }
}
