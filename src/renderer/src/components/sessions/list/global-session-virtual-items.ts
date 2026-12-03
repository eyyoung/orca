import {
  pendingWorktreeCreationIsVisible,
  type PendingWorktreeCreation
} from '@/lib/workspace/creation/pending-worktree-creation'
import type { GlobalSessionItem, GlobalSessionSection } from '../projection/global-session-types'

export type GlobalSessionPendingCreationRef = {
  creationId: string
  repoId: string
}

export type GlobalSessionVirtualItem =
  | { type: 'pending'; creationId: string; repoId: string }
  | { type: 'session'; session: GlobalSessionItem; section: GlobalSessionSection }
  | { type: 'completed-header'; count: number }

export const GLOBAL_SESSION_PENDING_ROW_ESTIMATE = 54
export const GLOBAL_SESSION_COMPLETED_HEADER_ESTIMATE = 32
export const GLOBAL_SESSION_ROW_COMPACT_ESTIMATE = 58
export const GLOBAL_SESSION_ROW_FULL_ESTIMATE = 82

const EMPTY_PENDING_KEYS: readonly string[] = Object.freeze([])
const EMPTY_PENDING_REFS: readonly GlobalSessionPendingCreationRef[] = Object.freeze([])
const pendingKeysCache = new WeakMap<object, readonly string[]>()

/**
 * Select visible pending creations that belong in the Global Sessions list (agent launches or errored creations),
 * cached per map identity and sorted newest first.
 */
export function selectGlobalSessionPendingCreationKeys(
  pendingWorktreeCreations: Readonly<Record<string, PendingWorktreeCreation>> | undefined
): readonly string[] {
  if (!pendingWorktreeCreations) {
    return EMPTY_PENDING_KEYS
  }
  const cached = pendingKeysCache.get(pendingWorktreeCreations)
  if (cached) {
    return cached
  }
  const visible = Object.values(pendingWorktreeCreations)
    .filter(
      (creation) =>
        pendingWorktreeCreationIsVisible(creation) &&
        (creation.request.agent !== null || creation.status === 'error')
    )
    .sort((a, b) => b.startedAt - a.startedAt)
  const keys =
    visible.length === 0
      ? EMPTY_PENDING_KEYS
      : visible.map((creation) => `${creation.creationId} ${creation.request.repoId}`)
  pendingKeysCache.set(pendingWorktreeCreations, keys)
  return keys
}

export function toGlobalSessionPendingCreationRefs(
  keys: readonly string[]
): readonly GlobalSessionPendingCreationRef[] {
  if (keys.length === 0) {
    return EMPTY_PENDING_REFS
  }
  return keys.map((key) => {
    const separator = key.indexOf(' ')
    return { creationId: key.slice(0, separator), repoId: key.slice(separator + 1) }
  })
}

/**
 * Build the flat virtualized row list:
 * 1. Pending creations at the top;
 * 2. Active sessions flat with no top section header;
 * 3. Collapsible Completed section header (omitted when count === 0) and completed rows when expanded.
 */
export function buildGlobalSessionVirtualItems(args: {
  pendingCreations?: readonly GlobalSessionPendingCreationRef[]
  activeSessions: readonly GlobalSessionItem[]
  completedSessions: readonly GlobalSessionItem[]
  completedCollapsed: boolean
}): GlobalSessionVirtualItem[] {
  const items: GlobalSessionVirtualItem[] = []
  for (const pending of args.pendingCreations ?? []) {
    items.push({ type: 'pending', creationId: pending.creationId, repoId: pending.repoId })
  }
  for (const session of args.activeSessions) {
    items.push({ type: 'session', session, section: 'active' })
  }
  if (args.completedSessions.length > 0) {
    items.push({ type: 'completed-header', count: args.completedSessions.length })
    if (!args.completedCollapsed) {
      for (const session of args.completedSessions) {
        items.push({ type: 'session', session, section: 'completed' })
      }
    }
  }
  return items
}

export function getGlobalSessionVirtualItemKey(item: GlobalSessionVirtualItem): string {
  switch (item.type) {
    case 'pending':
      return `p:${item.creationId}`
    case 'completed-header':
      return 'h:completed'
    case 'session':
      return `s:${item.session.paneKey}`
  }
}

export function estimateGlobalSessionVirtualItemSize(
  item: GlobalSessionVirtualItem | undefined,
  compactMode: boolean
): number {
  if (!item) {
    return GLOBAL_SESSION_ROW_FULL_ESTIMATE
  }
  switch (item.type) {
    case 'pending':
      return GLOBAL_SESSION_PENDING_ROW_ESTIMATE
    case 'completed-header':
      return GLOBAL_SESSION_COMPLETED_HEADER_ESTIMATE
    case 'session':
      return compactMode ? GLOBAL_SESSION_ROW_COMPACT_ESTIMATE : GLOBAL_SESSION_ROW_FULL_ESTIMATE
  }
}

export function findGlobalSessionItemIndex(
  items: readonly GlobalSessionVirtualItem[],
  paneKey: string | null
): number | null {
  if (paneKey === null) {
    return null
  }
  const index = items.findIndex(
    (item) => item.type === 'session' && item.session.paneKey === paneKey
  )
  return index === -1 ? null : index
}

export function getOrderedRenderedSessionPaneKeys(items: readonly GlobalSessionVirtualItem[]): {
  activeKeys: string[]
  completedKeys: string[]
  orderedKeys: string[]
} {
  const activeKeys: string[] = []
  const completedKeys: string[] = []
  const orderedKeys: string[] = []
  for (const item of items) {
    if (item.type !== 'session') {
      continue
    }
    const key = item.session.paneKey
    orderedKeys.push(key)
    if (item.section === 'active') {
      activeKeys.push(key)
    } else {
      completedKeys.push(key)
    }
  }
  return { activeKeys, completedKeys, orderedKeys }
}
