// Anti-jitter ordering ported from desktop orderActivityInboxEntries, plus gesture freeze ordering.
import type { AgentDotState } from '../worktree/agent-lineage/agent-row-display'

export type ActivityPartition = 'needs-you' | 'working' | 'recent' | 'collapsed'

export type ActivityCommittedRank = Readonly<{
  timeAt: number
  dotState: AgentDotState
  partition: ActivityPartition
  subRank: number
}>

export type ActivityCommittedRanks = ReadonlyMap<string, ActivityCommittedRank>

export const NO_ACTIVITY_RANKS: ActivityCommittedRanks = new Map()

export type RankableActivityRow = Readonly<{
  key: string
  timeAt: number
  dotState: AgentDotState
  naturalPartition: ActivityPartition
  naturalSubRank: number
}>

const ACTIVE_PARTITIONS: readonly Exclude<ActivityPartition, 'collapsed'>[] = [
  'needs-you',
  'working',
  'recent'
]

/**
 * Visit-scoped rank lock: marking a row read or unread keeps its committed partition and sub-rank
 * as long as its `timeAt` and `dotState` have not changed, so rows never jump out from under the
 * user's thumb. Pull-to-refresh or changing top filter pills resets `committed` to `NO_ACTIVITY_RANKS`.
 */
export function orderActivityRowsWithRankLock<T extends RankableActivityRow>(
  committed: ActivityCommittedRanks,
  rows: readonly T[]
): {
  byPartition: Record<ActivityPartition, T[]>
  ranks: ActivityCommittedRanks
} {
  const ranks = new Map<string, ActivityCommittedRank>()
  const byPartition: Record<ActivityPartition, T[]> = {
    'needs-you': [],
    working: [],
    recent: [],
    collapsed: []
  }

  for (const row of rows) {
    const kept = committed.get(row.key)
    const effective: ActivityCommittedRank =
      kept !== undefined && kept.timeAt === row.timeAt && kept.dotState === row.dotState
        ? kept
        : {
            timeAt: row.timeAt,
            dotState: row.dotState,
            partition: row.naturalPartition,
            subRank: row.naturalSubRank
          }
    ranks.set(row.key, effective)
    byPartition[effective.partition].push(row)
  }

  const compareWithinPartition = (a: T, b: T): number => {
    const rankA = ranks.get(a.key)
    const rankB = ranks.get(b.key)
    return (
      (rankA?.subRank ?? a.naturalSubRank) - (rankB?.subRank ?? b.naturalSubRank) ||
      b.timeAt - a.timeAt ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    )
  }

  for (const partition of ACTIVE_PARTITIONS) {
    byPartition[partition].sort(compareWithinPartition)
  }
  byPartition.collapsed.sort(compareWithinPartition)

  return { byPartition, ranks }
}

/** True when two committed rank maps are identical, avoiding redundant React state commits. */
export function sameActivityRanks(a: ActivityCommittedRanks, b: ActivityCommittedRanks): boolean {
  if (a === b) {
    return true
  }
  if (a.size !== b.size) {
    return false
  }
  for (const [key, rank] of a) {
    const other = b.get(key)
    if (
      other === undefined ||
      other.timeAt !== rank.timeAt ||
      other.dotState !== rank.dotState ||
      other.partition !== rank.partition ||
      other.subRank !== rank.subRank
    ) {
      return false
    }
  }
  return true
}

/**
 * Applies a gesture-frozen key sequence while preserving fresh row content in place.
 * Existing rows keep their exact frozen order; newly arrived rows append at the end until unfrozen.
 */
export function applyFrozenKeyOrder<T extends { key: string }>(
  rows: readonly T[],
  frozenKeys: readonly string[] | undefined
): T[] {
  if (!frozenKeys || frozenKeys.length === 0 || rows.length <= 1) {
    return [...rows]
  }
  const byKey = new Map(rows.map((row) => [row.key, row]))
  const ordered: T[] = []
  const placed = new Set<string>()
  for (const key of frozenKeys) {
    const row = byKey.get(key)
    if (row) {
      ordered.push(row)
      placed.add(key)
    }
  }
  for (const row of rows) {
    if (!placed.has(row.key)) {
      ordered.push(row)
    }
  }
  return ordered
}
