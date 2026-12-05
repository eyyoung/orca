// Worktree metadata lookup (with identity/prior-id/basename fallbacks) and row meta-line formatting for mobile Global Sessions.
import {
  formatGlobalSessionWorktreeSubLabel,
  getGlobalSessionWorkspaceTitle,
  normalizeSessionDisplayLabel
} from '../../../../src/shared/sessions/global-session-display'
import {
  getWorktreePathBasenameFromId,
  worktreeIdentityKey
} from '../../../../src/shared/worktree/id'
import type { HomeAgentBot } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeGlobalSessionItem } from './home-global-session-types'
import type { HomeTargetLineageSnapshot } from './home-session-targets'
import { resolveBotForWorktree } from './home-target-session-fields'

export type WorktreeMetaLookupContext = Readonly<{
  worktreesById: ReadonlyMap<string, Worktree>
  worktreesByIdentityKey?: ReadonlyMap<string, Worktree>
  lineage?: HomeTargetLineageSnapshot | null
  botByHomeWorktreeId: ReadonlyMap<string, HomeAgentBot>
}>

export function buildWorktreeMeta(
  ctx: WorktreeMetaLookupContext,
  worktreeId: string,
  fallbackWorktree?: Worktree
) {
  const wt =
    ctx.worktreesById.get(worktreeId) ??
    ctx.worktreesByIdentityKey?.get(worktreeIdentityKey(worktreeId)) ??
    fallbackWorktree
  const worktreeDisplayName = wt
    ? (wt.displayName ?? '')
    : (getWorktreePathBasenameFromId(worktreeId) ?? '')
  const repo = wt?.repo ?? ''
  const branch = wt?.branch ?? ''
  const isMainWorktree = wt?.isMainWorktree === true
  const isFolderWorkspace = wt?.workspaceKind === 'folder-workspace'
  const workspaceTitle = getGlobalSessionWorkspaceTitle({
    displayName: worktreeDisplayName,
    branch
  })
  const { isBotSession, bot } = resolveBotForWorktree(
    wt?.worktreeId ?? worktreeId,
    ctx.worktreesById,
    ctx.botByHomeWorktreeId,
    ctx.lineage
  )
  return {
    worktreeDisplayName,
    repo,
    branch,
    isMainWorktree,
    isFolderWorkspace,
    workspaceTitle,
    isBotSession,
    bot,
    worktreeSubLabel: formatGlobalSessionWorktreeSubLabel({
      workspaceTitle,
      branch,
      isMainWorktree,
      repo: repo ? { displayName: repo, isFolder: isFolderWorkspace } : null,
      isBotSession,
      botName: bot?.name ?? null
    }),
    worktreeCreatedAt: wt?.createdAt ?? 0
  }
}

export type MobileSessionMetaParts = Readonly<{
  ownerLabel: string | null
  trailingText: string
  fullText: string
}>

export function formatMobileSessionMeta(
  item: Pick<
    HomeGlobalSessionItem,
    'isBotSession' | 'bot' | 'repo' | 'worktreeSubLabel' | 'hostLabel'
  >,
  options: { showProject?: boolean; showHost: boolean }
): MobileSessionMetaParts {
  const showProject = options.showProject !== false
  const rawOwner = showProject ? (item.isBotSession && item.bot ? item.bot.name : item.repo) : ''
  const ownerLabel = rawOwner.trim() || null
  const rawSub = item.worktreeSubLabel?.trim() || null
  const subLabel =
    rawSub &&
    (!ownerLabel ||
      normalizeSessionDisplayLabel(rawSub) !== normalizeSessionDisplayLabel(ownerLabel))
      ? rawSub
      : null
  const hostLabel = options.showHost ? item.hostLabel.trim() || null : null
  const trailingParts = [subLabel, hostLabel].filter((part): part is string => Boolean(part))
  const trailingText = trailingParts.join(' · ')
  const fullParts = [ownerLabel, ...trailingParts].filter((part): part is string => Boolean(part))
  return {
    ownerLabel,
    trailingText,
    fullText: fullParts.join(' · ')
  }
}
