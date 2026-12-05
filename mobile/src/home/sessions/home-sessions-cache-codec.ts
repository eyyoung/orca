// Serialization, schema validation, and stale-safe rehydration for Home Global Sessions offline cache.
import * as z from 'zod'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import {
  formatGlobalSessionWorktreeSubLabel,
  getGlobalSessionWorkspaceTitle
} from '../../../../src/shared/sessions/global-session-display'
import {
  homeGlobalSessionKey,
  homeSessionTargetKey,
  type CachedHomeSessionSnapshot,
  type HomeGlobalSessionItem
} from './home-global-session-types'

const executionHostIdSchema = z.custom<ExecutionHostId>(
  (value) => typeof value === 'string' && parseExecutionHostId(value) !== null
)

const cachedBotSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    avatar: z.string().nullable()
  })
  .nullable()

const cachedSessionSchema = z.object({
  paneKey: z.string().min(1),
  hostId: z.string().min(1),
  executionHostId: executionHostIdSchema,
  hostLabel: z.string(),
  parentHostLabel: z.string().optional(),
  isRelayed: z.boolean(),
  kind: z.enum(['agent-session', 'terminal']),
  sessionId: z.string().nullable(),
  tabId: z.string(),
  leafId: z.string().nullable(),
  worktreeId: z.string(),
  worktreeDisplayName: z.string(),
  repo: z.string(),
  branch: z.string(),
  isMainWorktree: z.boolean(),
  isFolderWorkspace: z.boolean().catch(false),
  agentType: z.string(),
  title: z.string(),
  preview: z.string(),
  forked: z.boolean().catch(false),
  sleeping: z.boolean().catch(false),
  isChildAgent: z.boolean().catch(false),
  isBotSession: z.boolean().catch(false),
  bot: cachedBotSchema.catch(null),
  parentPaneKey: z.string().nullable().catch(null),
  createdAt: z.number().finite().catch(0),
  sortAt: z.number().finite().catch(0),
  reopenActivityAt: z.number().finite().catch(0),
  completedAt: z.number().finite().nullable().catch(null)
})

const cachedHostFileSchema = z.object({
  version: z.literal(1),
  savedAt: z.number().finite().catch(0),
  targets: z.record(
    z.string(),
    z.object({
      hostLabel: z.string(),
      parentHostLabel: z.string().optional(),
      executionHostId: executionHostIdSchema,
      isRelayed: z.boolean(),
      savedAt: z.number().finite().catch(0),
      sessions: z.array(cachedSessionSchema)
    })
  )
})

export type PersistedHomeSessionsFile = z.output<typeof cachedHostFileSchema>

export type CachedHomeTargetEntry = Readonly<{
  targetKey: string
  hostId: string
  executionHostId: ExecutionHostId
  hostLabel: string
  parentHostLabel?: string
  isRelayed: boolean
  savedAt: number
  sessions: readonly CachedHomeSessionSnapshot[]
}>

export function toCachedHomeSessionSnapshot(
  item: HomeGlobalSessionItem
): CachedHomeSessionSnapshot {
  return {
    paneKey: item.paneKey,
    hostId: item.hostId,
    executionHostId: item.executionHostId,
    hostLabel: item.hostLabel,
    ...(item.parentHostLabel ? { parentHostLabel: item.parentHostLabel } : {}),
    isRelayed: item.isRelayed,
    kind: item.kind,
    sessionId: item.sessionId,
    tabId: item.tabId,
    leafId: item.leafId,
    worktreeId: item.worktreeId,
    worktreeDisplayName: item.worktreeDisplayName,
    repo: item.repo,
    branch: item.branch,
    isMainWorktree: item.isMainWorktree,
    isFolderWorkspace: item.isFolderWorkspace,
    agentType: item.agentType,
    title: item.title,
    preview: item.preview,
    forked: item.forked,
    sleeping: item.sleeping,
    isChildAgent: item.isChildAgent,
    isBotSession: item.isBotSession,
    bot: item.bot,
    parentPaneKey: item.parentPaneKey,
    createdAt: item.createdAt,
    sortAt: item.sortAt,
    reopenActivityAt: item.reopenActivityAt,
    completedAt: item.completedAt
  }
}

/** Rehydrates a cached snapshot as stale:true with quiet status and no fake live attention/unread. */
export function fromCachedHomeSessionSnapshot(
  snapshot: CachedHomeSessionSnapshot,
  args: {
    offline: boolean
    completedAt: number | undefined
    hostLabelOverride?: string
    parentHostLabelOverride?: string
  }
): HomeGlobalSessionItem {
  const targetKey = homeSessionTargetKey(snapshot.hostId, snapshot.executionHostId)
  const resolvedCompletedAt =
    args.completedAt !== undefined ? args.completedAt : (snapshot.completedAt ?? undefined)
  const isCompleted =
    resolvedCompletedAt !== undefined &&
    Number.isFinite(resolvedCompletedAt) &&
    resolvedCompletedAt > 0 &&
    snapshot.reopenActivityAt <= resolvedCompletedAt
  const workspaceTitle = getGlobalSessionWorkspaceTitle({
    displayName: snapshot.worktreeDisplayName,
    branch: snapshot.branch
  })
  const worktreeSubLabel = formatGlobalSessionWorktreeSubLabel({
    workspaceTitle,
    branch: snapshot.branch,
    isMainWorktree: snapshot.isMainWorktree,
    repo: snapshot.repo
      ? { displayName: snapshot.repo, isFolder: snapshot.isFolderWorkspace }
      : null,
    isBotSession: snapshot.isBotSession,
    botName: snapshot.bot?.name ?? null
  })
  const parentHostLabel = args.parentHostLabelOverride ?? snapshot.parentHostLabel
  return {
    key: homeGlobalSessionKey(targetKey, snapshot.paneKey),
    paneKey: snapshot.paneKey,
    targetKey,
    hostId: snapshot.hostId,
    executionHostId: snapshot.executionHostId,
    hostLabel: args.hostLabelOverride ?? snapshot.hostLabel,
    ...(parentHostLabel ? { parentHostLabel } : {}),
    isRelayed: snapshot.isRelayed,
    kind: snapshot.kind,
    sessionId: snapshot.sessionId,
    tabId: snapshot.tabId,
    leafId: snapshot.leafId,
    worktreeId: snapshot.worktreeId,
    worktreeDisplayName: snapshot.worktreeDisplayName,
    repo: snapshot.repo,
    branch: snapshot.branch,
    isMainWorktree: snapshot.isMainWorktree,
    isFolderWorkspace: snapshot.isFolderWorkspace,
    worktreeSubLabel,
    agentType: snapshot.agentType,
    title: snapshot.title,
    preview: snapshot.preview,
    forked: snapshot.forked,
    status: 'idle',
    needsAttention: false,
    unread: false,
    sleeping: snapshot.sleeping,
    stale: true,
    offline: args.offline,
    isChildAgent: snapshot.isChildAgent,
    isBotSession: snapshot.isBotSession,
    bot: snapshot.bot,
    parentPaneKey: snapshot.parentPaneKey,
    createdAt: snapshot.createdAt,
    sortAt: snapshot.sortAt,
    reopenActivityAt: snapshot.reopenActivityAt,
    completedAt: isCompleted ? (resolvedCompletedAt ?? null) : null,
    isCompleted
  }
}

export function parsePersistedHomeSessionsFile(raw: string): PersistedHomeSessionsFile | null {
  try {
    const parsed = cachedHostFileSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function sameCachedTargetContent(
  a: CachedHomeTargetEntry,
  b: CachedHomeTargetEntry
): boolean {
  if (
    a.hostLabel !== b.hostLabel ||
    a.parentHostLabel !== b.parentHostLabel ||
    a.sessions.length !== b.sessions.length
  ) {
    return false
  }
  return JSON.stringify(a.sessions) === JSON.stringify(b.sessions)
}
