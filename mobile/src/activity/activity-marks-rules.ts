import type { AgentListStatus } from '../../../src/shared/agent-status/presentation/agent-list-status'

export const MAX_ACTIVITY_MARKS = 500

export type MobileActivityMarkEntry = Readonly<{
  readAt?: number
  clearedAt?: number
  manualUnreadAt?: number
  touchedAt: number
}>

export type MobileActivityMarksSnapshot = Readonly<Record<string, MobileActivityMarkEntry>>

const SETTLED_CLEARABLE_STATES: ReadonlySet<AgentListStatus> = new Set([
  'done',
  'failed',
  'unconfirmed',
  'interrupted',
  'unverifiable',
  'idle'
])

const NOTIFIABLE_STATES: ReadonlySet<AgentListStatus> = new Set([
  'waiting',
  'blocked',
  'permission',
  'failed',
  'unconfirmed',
  'done'
])

export function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function sanitizeActivityMarkEntry(raw: unknown): MobileActivityMarkEntry | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const readAt = 'readAt' in raw && isFiniteNonNegative(raw.readAt) ? raw.readAt : undefined
  const clearedAt =
    'clearedAt' in raw && isFiniteNonNegative(raw.clearedAt) ? raw.clearedAt : undefined
  const manualUnreadAt =
    'manualUnreadAt' in raw && isFiniteNonNegative(raw.manualUnreadAt)
      ? raw.manualUnreadAt
      : undefined
  if (readAt === undefined && clearedAt === undefined && manualUnreadAt === undefined) {
    return null
  }
  const touchedAt =
    'touchedAt' in raw && isFiniteNonNegative(raw.touchedAt)
      ? raw.touchedAt
      : Math.max(readAt ?? 0, clearedAt ?? 0, manualUnreadAt ?? 0)
  return {
    ...(readAt !== undefined ? { readAt } : {}),
    ...(clearedAt !== undefined ? { clearedAt } : {}),
    ...(manualUnreadAt !== undefined ? { manualUnreadAt } : {}),
    touchedAt
  }
}

/** Keeps at most `limit` most recently touched marks, preventing unbounded AsyncStorage growth. */
export function pruneActivityMarks(
  marks: MobileActivityMarksSnapshot,
  limit = MAX_ACTIVITY_MARKS
): MobileActivityMarksSnapshot {
  const entries = Object.entries(marks)
  if (entries.length <= limit) {
    return marks
  }
  entries.sort((a, b) => b[1].touchedAt - a[1].touchedAt || (a[0] < b[0] ? -1 : 1))
  return Object.fromEntries(entries.slice(0, limit))
}

export function mergeActivityMarkEntry(
  disk: MobileActivityMarkEntry,
  live: MobileActivityMarkEntry | undefined
): MobileActivityMarkEntry {
  if (!live) {
    return disk
  }
  const readAt =
    disk.readAt !== undefined || live.readAt !== undefined
      ? Math.max(disk.readAt ?? 0, live.readAt ?? 0)
      : undefined
  const clearedAt =
    disk.clearedAt !== undefined || live.clearedAt !== undefined
      ? Math.max(disk.clearedAt ?? 0, live.clearedAt ?? 0)
      : undefined
  const manualUnreadAt =
    live.manualUnreadAt !== undefined
      ? live.manualUnreadAt
      : disk.manualUnreadAt !== undefined && (readAt === undefined || disk.manualUnreadAt > readAt)
        ? disk.manualUnreadAt
        : undefined
  return {
    ...(readAt !== undefined ? { readAt } : {}),
    ...(clearedAt !== undefined ? { clearedAt } : {}),
    ...(manualUnreadAt !== undefined ? { manualUnreadAt } : {}),
    touchedAt: Math.max(disk.touchedAt, live.touchedAt)
  }
}

export function isSettledClearableState(dotState: AgentListStatus): boolean {
  return SETTLED_CLEARABLE_STATES.has(dotState)
}

export function isRowClearedLocally(
  mark: MobileActivityMarkEntry | undefined,
  timeAt: number,
  dotState: AgentListStatus
): boolean {
  return (
    mark?.clearedAt !== undefined && timeAt <= mark.clearedAt && isSettledClearableState(dotState)
  )
}

/**
 * Resolves effective unread state: desktop verdict wins when present (unless overridden by a newer
 * local manual unread), while headless hosts and relayed sub-hosts fall back seamlessly to local marks.
 */
export function resolveHybridUnread(args: {
  dotState: AgentListStatus
  timeAt: number
  serverUnread: boolean | undefined
  mark: MobileActivityMarkEntry | undefined
}): boolean {
  const { dotState, timeAt, serverUnread, mark } = args
  const hasManualUnread =
    mark?.manualUnreadAt !== undefined &&
    mark.manualUnreadAt >= timeAt &&
    mark.manualUnreadAt > (mark.readAt ?? 0)
  if (serverUnread !== undefined) {
    return hasManualUnread ? true : serverUnread
  }
  if (hasManualUnread) {
    return true
  }
  if (mark?.readAt !== undefined && mark.readAt >= timeAt) {
    return false
  }
  if (mark?.clearedAt !== undefined && mark.clearedAt >= timeAt) {
    return false
  }
  return NOTIFIABLE_STATES.has(dotState)
}
