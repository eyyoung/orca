import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../src/shared/workspace/identity/workspace-scope'
import { worktreeIdentityKey, worktreeIdsEqual } from '../../../src/shared/worktree/id'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'

type ExecutionHostWorktreeBucket = Readonly<{
  activeRows: readonly Worktree[]
  presentRows: readonly Worktree[]
  activeKeys: ReadonlySet<string>
  presentKeys: ReadonlySet<string>
}>

export type HostWorktreeCatalogView = Readonly<{
  bucketsByExecHost: ReadonlyMap<string, ExecutionHostWorktreeBucket>
}>

function addWorktreeAliases(keys: Set<string>, worktreeId: string): void {
  if (!worktreeId) {
    return
  }
  keys.add(worktreeIdentityKey(worktreeId))
  if (worktreeId.startsWith('folder:')) {
    const bare = worktreeId.slice('folder:'.length)
    if (bare && !bare.includes('::')) {
      keys.add(bare)
    }
    return
  }
  if (!worktreeId.includes('::') && !worktreeId.startsWith('worktree:')) {
    keys.add(folderWorkspaceKey(worktreeId))
  }
}

function buildBucket(rows: readonly Worktree[]): ExecutionHostWorktreeBucket {
  const activeRows: Worktree[] = []
  const presentRows: Worktree[] = []
  const activeKeys = new Set<string>()
  const presentKeys = new Set<string>()
  for (const row of rows) {
    if (!row.worktreeId) {
      continue
    }
    presentRows.push(row)
    addWorktreeAliases(presentKeys, row.worktreeId)
    if (row.isArchived !== true && row.removing !== true) {
      activeRows.push(row)
      addWorktreeAliases(activeKeys, row.worktreeId)
    }
  }
  return { activeRows, presentRows, activeKeys, presentKeys }
}

function matchesBucket(
  rows: readonly Worktree[],
  keys: ReadonlySet<string>,
  targetWorktreeId: string
): boolean {
  const targetIdentity = worktreeIdentityKey(targetWorktreeId)
  if (keys.has(targetIdentity)) {
    return true
  }
  if (targetWorktreeId.startsWith('folder:')) {
    const bare = targetWorktreeId.slice('folder:'.length)
    if (bare && !bare.includes('::') && keys.has(bare)) {
      return true
    }
  } else if (
    !targetWorktreeId.includes('::') &&
    !targetWorktreeId.startsWith('worktree:') &&
    keys.has(folderWorkspaceKey(targetWorktreeId))
  ) {
    return true
  }
  return rows.some((row) => worktreeIdsEqual(row.worktreeId, targetWorktreeId))
}

/**
 * Builds per-execution-host surviving worktree sets strictly when the host is connected and its
 * catalog snapshot is live and complete (`!catalogUnavailable` and `Array.isArray(rows)`).
 */
export function buildHostWorktreeCatalogView(
  connected: boolean,
  info: HostWorktreeInfo | undefined
): HostWorktreeCatalogView {
  const bucketsByExecHost = new Map<string, ExecutionHostWorktreeBucket>()
  if (!connected || !info || info.catalogUnavailable) {
    return { bucketsByExecHost }
  }
  if (Array.isArray(info.rows)) {
    const localRows = info.rows.filter(
      (row) => !row.hostId || row.hostId === LOCAL_EXECUTION_HOST_ID
    )
    bucketsByExecHost.set(LOCAL_EXECUTION_HOST_ID, buildBucket(localRows))
  }
  for (const [execId, relayedRows] of Object.entries(info.relayedRows ?? {})) {
    if (Array.isArray(relayedRows)) {
      bucketsByExecHost.set(execId, buildBucket(relayedRows))
    }
  }
  return { bucketsByExecHost }
}

/** True only when the target execution host has a live known catalog and `worktreeId` is absent, archived, or removing. */
export function isWorktreeMissingFromLiveCatalog(
  view: HostWorktreeCatalogView,
  executionHostId: string,
  worktreeId: string
): boolean {
  if (!worktreeId) {
    return false
  }
  const bucket = view.bucketsByExecHost.get(executionHostId)
  if (!bucket) {
    return false
  }
  return !matchesBucket(bucket.activeRows, bucket.activeKeys, worktreeId)
}

/** True only when the target execution host has a live known catalog and `worktreeId` is completely absent (deleted). */
export function isWorktreeDeletedFromLiveCatalog(
  view: HostWorktreeCatalogView,
  executionHostId: string,
  worktreeId: string
): boolean {
  if (!worktreeId) {
    return false
  }
  const bucket = view.bucketsByExecHost.get(executionHostId)
  if (!bucket) {
    return false
  }
  return !matchesBucket(bucket.presentRows, bucket.presentKeys, worktreeId)
}
