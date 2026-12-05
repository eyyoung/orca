// Pure cross-host Global Sessions projection: combines live & cached targets, sorts newest-first, and filters.
import { compareGlobalSessionTimestamps } from '../../../../src/shared/sessions/global-session-scoring'
import type {
  HomeGlobalSessionFilters,
  HomeGlobalSessionItem,
  HomeGlobalSessionsProjection,
  HomeSessionHostOption,
  HomeSessionTarget
} from './home-global-session-types'
import { fromCachedHomeSessionSnapshot, type CachedHomeTargetEntry } from './home-sessions-cache'

export {
  fuseTargetGlobalSessions,
  type FuseTargetGlobalSessionsInput
} from './fuse-home-target-sessions'
export {
  applyHeldSessionOrder,
  buildHomeSessionUndoRestore,
  mergeHomeSessionUndoBatch,
  planHomeSessionsCompleted,
  type HomeSessionCompletionPlan
} from './home-session-completion-plan'

const MAX_SEARCH_QUERY_LENGTH = 256

export type ProjectHomeGlobalSessionsInput = Readonly<{
  targets: readonly Pick<
    HomeSessionTarget,
    | 'targetKey'
    | 'hostId'
    | 'executionHostId'
    | 'hostLabel'
    | 'parentHostLabel'
    | 'isRelayed'
    | 'connected'
  >[]
  liveSessionsByTargetKey: ReadonlyMap<string, readonly HomeGlobalSessionItem[]>
  cachedTargetsByKey: ReadonlyMap<string, CachedHomeTargetEntry>
  getCompletedAt: (targetKey: string, paneKey: string) => number | undefined
  filters?: HomeGlobalSessionFilters
}>

function tokenizeSearchQuery(rawQuery: string | undefined): string[] | null {
  if (!rawQuery) {
    return []
  }
  if (rawQuery.length > MAX_SEARCH_QUERY_LENGTH) {
    return null
  }
  return rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0)
}

function matchesSearchTokens(item: HomeGlobalSessionItem, tokens: readonly string[]): boolean {
  if (tokens.length === 0) {
    return true
  }
  const haystack = [
    item.title,
    item.preview,
    item.repo,
    item.worktreeDisplayName,
    item.branch,
    item.hostLabel,
    item.parentHostLabel ?? '',
    item.agentType,
    item.bot?.name ?? ''
  ]
    .join('\n')
    .toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

/**
 * Projects cross-host active & completed Global Sessions sorted newest-first,
 * substituting cached stale rows per host until each host's first live frame arrives.
 */
export function projectHomeGlobalSessions(
  input: ProjectHomeGlobalSessionsInput
): HomeGlobalSessionsProjection {
  const { targets, liveSessionsByTargetKey, cachedTargetsByKey, getCompletedAt, filters } = input
  const targetMetaByKey = new Map(targets.map((target) => [target.targetKey, target]))
  const pairedHostNames = new Map<string, string>()
  for (const target of targets) {
    if (!target.isRelayed) {
      pairedHostNames.set(target.hostId, target.hostLabel)
    }
  }

  const orderedTargetKeys: string[] = []
  const seenTargetKeys = new Set<string>()
  for (const target of targets) {
    if (!seenTargetKeys.has(target.targetKey)) {
      seenTargetKeys.add(target.targetKey)
      orderedTargetKeys.push(target.targetKey)
    }
  }
  for (const [targetKey, cached] of cachedTargetsByKey) {
    if (!seenTargetKeys.has(targetKey) && pairedHostNames.has(cached.hostId)) {
      seenTargetKeys.add(targetKey)
      orderedTargetKeys.push(targetKey)
    }
  }

  const allSessions: HomeGlobalSessionItem[] = []
  const hostOptions: HomeSessionHostOption[] = []

  for (const targetKey of orderedTargetKeys) {
    const target = targetMetaByKey.get(targetKey)
    const cached = cachedTargetsByKey.get(targetKey)
    const liveSessions = liveSessionsByTargetKey.get(targetKey)

    let targetSessions: HomeGlobalSessionItem[]
    let stale: boolean
    if (liveSessions !== undefined) {
      targetSessions = [...liveSessions]
      stale = false
    } else if (cached) {
      const offline = target ? !target.connected : true
      targetSessions = cached.sessions.map((snap) =>
        fromCachedHomeSessionSnapshot(snap, {
          offline,
          completedAt: getCompletedAt(targetKey, snap.paneKey),
          hostLabelOverride: target?.hostLabel,
          parentHostLabelOverride: target?.parentHostLabel ?? pairedHostNames.get(cached.hostId)
        })
      )
      stale = true
    } else {
      targetSessions = []
      stale = !(target?.connected ?? false)
    }

    allSessions.push(...targetSessions)

    const executionHostId = target?.executionHostId ?? cached?.executionHostId
    const hostId = target?.hostId ?? cached?.hostId
    if (executionHostId && hostId) {
      let activeCount = 0
      let needsAttentionCount = 0
      for (const session of targetSessions) {
        if (!session.isCompleted) {
          activeCount += 1
        }
        if (session.needsAttention) {
          needsAttentionCount += 1
        }
      }
      const parentHostLabel = target?.parentHostLabel ?? cached?.parentHostLabel
      hostOptions.push({
        targetKey,
        hostId,
        executionHostId,
        label: target?.hostLabel ?? cached?.hostLabel ?? hostId,
        ...(parentHostLabel ? { parentHostLabel } : {}),
        isRelayed: target?.isRelayed ?? cached?.isRelayed ?? false,
        connected: target?.connected ?? false,
        stale,
        sessionCount: targetSessions.length,
        activeCount,
        needsAttentionCount
      })
    }
  }

  allSessions.sort((a, b) => compareGlobalSessionTimestamps(a, b, a.key, b.key))

  const showChildAgents = filters?.showChildAgents === true
  const showBotSessions = filters?.showBotSessions === true
  const unreadOnly = filters?.unreadOnly === true
  const hostFilter =
    filters?.hostTargetKey && filters.hostTargetKey !== 'all' ? filters.hostTargetKey : null
  const selectedSessionKey = filters?.selectedSessionKey ?? null
  const searchTokens = tokenizeSearchQuery(filters?.query)

  const activeSessions: HomeGlobalSessionItem[] = []
  const completedSessions: HomeGlobalSessionItem[] = []
  let needsAttentionCount = 0
  let unreadCount = 0

  for (const session of allSessions) {
    if (hostFilter !== null && session.targetKey !== hostFilter && session.hostId !== hostFilter) {
      continue
    }
    if (!showBotSessions && session.isBotSession) {
      continue
    }
    if (
      !showChildAgents &&
      session.isChildAgent &&
      !session.needsAttention &&
      session.status !== 'failed' &&
      session.key !== selectedSessionKey
    ) {
      continue
    }
    if (unreadOnly && !session.unread) {
      continue
    }
    if (searchTokens === null || !matchesSearchTokens(session, searchTokens)) {
      continue
    }
    if (session.needsAttention) {
      needsAttentionCount += 1
    }
    if (session.unread) {
      unreadCount += 1
    }
    if (session.isCompleted) {
      completedSessions.push(session)
    } else {
      activeSessions.push(session)
    }
  }

  return {
    allSessions,
    activeSessions,
    completedSessions,
    hostOptions,
    activeCount: activeSessions.length,
    completedCount: completedSessions.length,
    needsAttentionCount,
    unreadCount
  }
}
