import type {
  AiVaultGroup,
  AiVaultScope,
  AiVaultSession
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSessionProject } from '../../../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import type { AiVaultSessionWorktreeInfo } from '../../../../../../shared/ai-vault/session-display/ai-vault-session-worktree'
import { normalizeRuntimePathSeparators } from '../../../../../../shared/file-access/cross-platform-path'
import { splitWorktreeIdForFilesystem } from '../../../../../../shared/worktree/id'
import { shouldShowAiVaultSessionWorktreeLine } from './ai-vault-session-worktree-affordances'

export type AiVaultSessionRowContextDisplay = {
  worktreeStatus: AiVaultSessionWorktreeInfo['status'] | null
  worktreeId: string | null
  repoId: string | null
  primaryLabel: string
  secondaryLabel: string | null
  isProjectPrimary: boolean
}

export type AiVaultSessionRowContextResolver = (
  session: AiVaultSession,
  worktreeInfo: AiVaultSessionWorktreeInfo | null
) => AiVaultSessionRowContextDisplay | null

function normalizeContextLabel(value: string): string {
  return value.trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ')
}

function isMainBranchLabel(label: string): boolean {
  const normalized = label.trim().toLowerCase()
  return normalized === 'main' || normalized === 'master'
}

function resolveSecondaryWorktreeLabel(
  worktreeInfo: AiVaultSessionWorktreeInfo | null,
  projectLabel: string
): string | null {
  if (!worktreeInfo) {
    return null
  }
  const rawLabel = worktreeInfo.label.trim()
  if (!rawLabel) {
    return null
  }
  const normalizedProject = normalizeContextLabel(projectLabel)
  if (normalizeContextLabel(rawLabel) === normalizedProject) {
    return null
  }
  if (worktreeInfo.isMainWorktree) {
    return null
  }
  if (worktreeInfo.isMainWorktree === undefined && isMainBranchLabel(rawLabel)) {
    return null
  }
  if (worktreeInfo.status === 'unavailable') {
    const segments = normalizeRuntimePathSeparators(rawLabel).split('/').filter(Boolean)
    if (segments.length >= 2) {
      const leaf = segments.at(-1)
      if (leaf && normalizeContextLabel(leaf) === normalizedProject) {
        return null
      }
      if (normalizeContextLabel(segments[0]) === normalizedProject) {
        const rest = segments.slice(1).join('/')
        return rest && !isMainBranchLabel(rest) ? rest : null
      }
    }
  }
  return rawLabel
}

/**
 * Resolve the inline project/worktree chip row for a history session.
 * - Flat views (`group === 'none'` or search results) outside single-workspace scope lead with the
 *   matched project name plus any non-main worktree sub-label, or fall back to folder/worktree text.
 * - Grouped views keep the existing worktree-only chip so project headers are not repeated per row.
 */
export function resolveAiVaultSessionRowContextDisplay(args: {
  sessionProject: AiVaultSessionProject | null
  projectLabelByKey?: ReadonlyMap<string, string>
  worktreeInfo: AiVaultSessionWorktreeInfo | null
  vaultScope: AiVaultScope
  vaultGroup: AiVaultGroup
  searching: boolean
}): AiVaultSessionRowContextDisplay | null {
  const { sessionProject, projectLabelByKey, worktreeInfo, vaultScope, vaultGroup, searching } =
    args
  const worktreeRepoId = worktreeInfo?.worktreeId
    ? (splitWorktreeIdForFilesystem(worktreeInfo.worktreeId)?.repoId ?? null)
    : null
  const matchedRepoId =
    (sessionProject?.kind === 'repo' ? (sessionProject.repoId ?? null) : null) ?? worktreeRepoId

  const showProject = (searching || vaultGroup === 'none') && vaultScope !== 'workspace'
  if (!showProject) {
    if (!shouldShowAiVaultSessionWorktreeLine(worktreeInfo, { vaultScope })) {
      return null
    }
    return {
      worktreeStatus: worktreeInfo.status,
      worktreeId: worktreeInfo.worktreeId ?? null,
      repoId: matchedRepoId,
      primaryLabel: worktreeInfo.label,
      secondaryLabel: null,
      isProjectPrimary: false
    }
  }

  if (sessionProject?.kind === 'repo') {
    const projectLabel = (projectLabelByKey?.get(sessionProject.key) || sessionProject.label).trim()
    if (projectLabel) {
      return {
        worktreeStatus: worktreeInfo?.status ?? null,
        worktreeId: worktreeInfo?.worktreeId ?? null,
        repoId: matchedRepoId,
        primaryLabel: projectLabel,
        secondaryLabel: resolveSecondaryWorktreeLabel(worktreeInfo, projectLabel),
        isProjectPrimary: true
      }
    }
  }

  const worktreeLabel = worktreeInfo?.label.trim() ?? ''
  if (worktreeInfo && worktreeLabel) {
    return {
      worktreeStatus: worktreeInfo.status,
      worktreeId: worktreeInfo.worktreeId ?? null,
      repoId: matchedRepoId,
      primaryLabel: worktreeLabel,
      secondaryLabel: null,
      isProjectPrimary: false
    }
  }

  const fallbackFolderLabel = sessionProject?.kind === 'folder' ? sessionProject.label.trim() : ''
  if (fallbackFolderLabel) {
    return {
      worktreeStatus: null,
      worktreeId: null,
      repoId: null,
      primaryLabel: fallbackFolderLabel,
      secondaryLabel: null,
      isProjectPrimary: false
    }
  }

  return null
}

export function createAiVaultSessionRowContextResolver(args: {
  sessionProjectById: ReadonlyMap<string, AiVaultSessionProject>
  projectLabelByKey?: ReadonlyMap<string, string>
  vaultScope: AiVaultScope
  vaultGroup: AiVaultGroup
  searching: boolean
}): AiVaultSessionRowContextResolver {
  const { sessionProjectById, projectLabelByKey, vaultScope, vaultGroup, searching } = args
  return (session, worktreeInfo) =>
    resolveAiVaultSessionRowContextDisplay({
      sessionProject: sessionProjectById.get(session.id) ?? null,
      projectLabelByKey,
      worktreeInfo,
      vaultScope,
      vaultGroup,
      searching
    })
}
