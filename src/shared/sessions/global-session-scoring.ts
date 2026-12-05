import type { AgentStatusState } from '../agent-status/contracts/agent-status-types'

export type GlobalSessionStatusTimestamps = {
  state: AgentStatusState
  stateStartedAt: number
  turnStartedAt?: number
  turnEndedAt?: number
  evidenceObservedAt?: number
  sessionBoundary?: boolean
  restoredUnconfirmed?: boolean
}

export type GlobalSessionTimestampInputs = {
  entry: GlobalSessionStatusTimestamps | null
  tab: { createdAt?: number }
  localLastSentAt?: number
  hostLastMessageAt?: number
}

/** Sort timestamp (desc); intentionally excludes tab.lastFocusedAt and reconnect-restamped entry.updatedAt. */
export function computeSessionSortAt(s: GlobalSessionTimestampInputs): number {
  const statusAt = s.entry
    ? Math.max(
        s.entry.turnEndedAt ?? 0,
        s.entry.stateStartedAt ?? 0,
        s.entry.turnStartedAt ?? 0,
        s.entry.sessionBoundary ? 0 : (s.entry.evidenceObservedAt ?? 0)
      )
    : 0
  return Math.max(s.localLastSentAt ?? 0, s.hostLastMessageAt ?? 0, statusAt, s.tab.createdAt ?? 0)
}

/** Real conversation/status edge that warrants moving a completed session back to active. */
export function computeReopenActivityAt(s: GlobalSessionTimestampInputs): number {
  let agentEdgeAt = 0
  const e = s.entry
  if (e && !e.restoredUnconfirmed) {
    if (e.state === 'blocked' || e.state === 'waiting') {
      agentEdgeAt = e.stateStartedAt
    } else if (e.state === 'working') {
      agentEdgeAt = Math.max(e.turnStartedAt ?? 0, e.stateStartedAt)
    } else if (e.state === 'done' && e.sessionBoundary !== true) {
      agentEdgeAt = Math.max(e.turnEndedAt ?? 0, e.stateStartedAt)
    }
  }
  return Math.max(s.localLastSentAt ?? 0, s.hostLastMessageAt ?? 0, agentEdgeAt)
}

export function isSessionCompleted(
  s: GlobalSessionTimestampInputs,
  completedAt: number | undefined
): boolean {
  if (!completedAt || !Number.isFinite(completedAt) || completedAt <= 0) {
    return false
  }
  return computeReopenActivityAt(s) <= completedAt
}

export function compareGlobalSessionTimestamps(
  a: { sortAt: number; createdAt: number },
  b: { sortAt: number; createdAt: number },
  keyA: string,
  keyB: string
): number {
  if (b.sortAt !== a.sortAt) {
    return b.sortAt - a.sortAt
  }
  if (b.createdAt !== a.createdAt) {
    return b.createdAt - a.createdAt
  }
  return keyA < keyB ? -1 : keyA > keyB ? 1 : 0
}
