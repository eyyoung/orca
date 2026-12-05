// Project catalog fusion for HomeQuickSessionSheet (repo.list + folderWorkspace.list + worktree.ps).
import * as z from 'zod'
import { salvagingArray, salvagedOptional } from '../../../../src/shared/validation/zod-salvage'
import { hostRepoCatalogSchema } from '../../host-screen/host-screen-reply-schema'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'

export type QuickSessionProjectOption = Readonly<{
  id: string
  kind: 'repo' | 'folder'
  name: string
  worktreeId: string
  repoId?: string
  branch?: string
  isMainWorktree: boolean
}>

export type QuickSessionRepoWire = Readonly<{
  id: string
  displayName: string
  path?: string
}>

export type QuickSessionFolderWire = Readonly<{
  id: string
  name?: string
  displayName?: string
  folderPath?: string
  botOwned?: boolean
  archived?: boolean
}>

const quickSessionReposRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'repo.list-quick-session-or-skip',
    method: 'repo.list',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('quick-session-repos', hostRepoCatalogSchema)
  })
)

const quickSessionFoldersRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'folderWorkspace.list-quick-session-or-skip',
    method: 'folderWorkspace.list',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'quick-session-folders',
      z
        .looseObject({
          folderWorkspaces: salvagingArray(
            z.looseObject({
              id: z.string(),
              name: salvagedOptional('name', z.string()),
              displayName: salvagedOptional('displayName', z.string()),
              folderPath: salvagedOptional('folderPath', z.string()),
              botOwned: salvagedOptional('botOwned', z.boolean()),
              archived: salvagedOptional('archived', z.boolean())
            })
          )
        })
        .transform((reply) => reply.folderWorkspaces)
    )
  })
)

function folderBasename(folderPath: string | undefined): string {
  if (!folderPath) {
    return ''
  }
  const normalized = folderPath.replace(/[\\/]+$/, '')
  const sep = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return sep >= 0 ? normalized.slice(sep + 1) : normalized
}

/** Fuses repo.list, folderWorkspace.list, and worktree.ps into direct existing workspaces (no new worktree). */
export function buildQuickSessionProjects(args: {
  repos: readonly QuickSessionRepoWire[]
  folders: readonly QuickSessionFolderWire[]
  worktrees: readonly Worktree[]
}): QuickSessionProjectOption[] {
  const activeWorktrees = args.worktrees.filter(
    (wt) => wt.isArchived !== true && !wt.worktreeId.startsWith('folder:bot-')
  )
  const options: QuickSessionProjectOption[] = []
  const usedWorktreeIds = new Set<string>()
  const usedRepoIds = new Set<string>()

  for (const repo of args.repos) {
    const matching = activeWorktrees.filter(
      (wt) =>
        wt.workspaceKind !== 'folder-workspace' &&
        (wt.repoId === repo.id || (!wt.repoId && wt.repo === repo.displayName))
    )
    const primary = matching.find((wt) => wt.isMainWorktree === true) ?? matching[0]
    if (!primary || usedWorktreeIds.has(primary.worktreeId)) {
      continue
    }
    usedWorktreeIds.add(primary.worktreeId)
    usedRepoIds.add(repo.id)
    options.push({
      id: `repo:${repo.id}`,
      kind: 'repo',
      name: repo.displayName || primary.repo || primary.displayName,
      worktreeId: primary.worktreeId,
      repoId: repo.id,
      ...(primary.branch ? { branch: primary.branch } : {}),
      isMainWorktree: primary.isMainWorktree === true
    })
  }

  for (const folder of args.folders) {
    if (folder.botOwned === true || folder.archived === true) {
      continue
    }
    const worktreeId = `folder:${folder.id}`
    if (usedWorktreeIds.has(worktreeId)) {
      continue
    }
    const wt = activeWorktrees.find((candidate) => candidate.worktreeId === worktreeId)
    const name =
      folder.displayName?.trim() ||
      folder.name?.trim() ||
      wt?.displayName?.trim() ||
      folderBasename(folder.folderPath) ||
      folder.id
    usedWorktreeIds.add(worktreeId)
    options.push({
      id: worktreeId,
      kind: 'folder',
      name,
      worktreeId,
      isMainWorktree: false
    })
  }

  const worktreesByRepo = new Map<string, Worktree[]>()
  for (const wt of activeWorktrees) {
    if (usedWorktreeIds.has(wt.worktreeId)) {
      continue
    }
    if (wt.workspaceKind === 'folder-workspace') {
      usedWorktreeIds.add(wt.worktreeId)
      options.push({
        id: wt.worktreeId,
        kind: 'folder',
        name: wt.displayName || wt.repo || wt.worktreeId,
        worktreeId: wt.worktreeId,
        isMainWorktree: false
      })
      continue
    }
    const groupKey = wt.repoId ?? wt.repo
    if (!groupKey || (wt.repoId && usedRepoIds.has(wt.repoId))) {
      continue
    }
    const list = worktreesByRepo.get(groupKey) ?? []
    list.push(wt)
    worktreesByRepo.set(groupKey, list)
  }

  for (const [groupKey, list] of worktreesByRepo) {
    const primary = list.find((wt) => wt.isMainWorktree === true) ?? list[0]
    if (!primary || usedWorktreeIds.has(primary.worktreeId)) {
      continue
    }
    usedWorktreeIds.add(primary.worktreeId)
    options.push({
      id: `repo:${groupKey}`,
      kind: 'repo',
      name: primary.repo || primary.displayName || groupKey,
      worktreeId: primary.worktreeId,
      ...(primary.repoId ? { repoId: primary.repoId } : {}),
      ...(primary.branch ? { branch: primary.branch } : {}),
      isMainWorktree: primary.isMainWorktree === true
    })
  }

  return options.sort((a, b) => a.name.localeCompare(b.name))
}

export async function readQuickSessionProjects(
  client: RpcClient,
  fallbackWorktrees: readonly Worktree[]
): Promise<QuickSessionProjectOption[]> {
  const [reposReply, foldersReply] = await Promise.all([
    quickSessionReposRead.request(client, undefined).catch(() => null),
    quickSessionFoldersRead.request(client, undefined).catch(() => null)
  ])
  const repos = reposReply?.ok
    ? (() => {
        const parsed = quickSessionReposRead.interpret(reposReply)
        return parsed.accepted ? parsed.value : []
      })()
    : []
  const folders = foldersReply?.ok
    ? (() => {
        const parsed = quickSessionFoldersRead.interpret(foldersReply)
        return parsed.accepted ? parsed.value : []
      })()
    : []
  return buildQuickSessionProjects({ repos, folders, worktrees: fallbackWorktrees })
}
