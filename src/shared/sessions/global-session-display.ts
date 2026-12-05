import type { AgentListStatus } from '../agent-status/presentation/agent-list-status'

export type GlobalSessionWorktreeSubLabelInput = {
  workspaceTitle: string
  branch?: string | null
  isMainWorktree?: boolean
  repo: { displayName: string; isFolder?: boolean } | null
  isBotSession?: boolean
  botName?: string | null
}

export type GlobalSessionPreviewInput = {
  title: string
  preview: string
  status: AgentListStatus
  needsAttention: boolean
  workspaceTitle: string
  repoDisplayName?: string | null
}

export function normalizeSessionDisplayLabel(value: string): string {
  return value.trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ')
}

export function stripSessionInlineMarkdown(value: string): string {
  return value
    .replace(/`|\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function getGlobalSessionWorkspaceTitle(worktree: {
  displayName?: string | null
  branch?: string | null
}): string {
  const displayName = worktree.displayName?.trim()
  if (displayName) {
    return displayName
  }
  return worktree.branch?.trim() || 'Workspace'
}

/**
 * Concise worktree sub-label beside a project chip:
 * - Main Git checkouts stay quiet (project already identifies the checkout).
 * - Non-main worktrees show their displayName / branch so parallel branches stay distinguishable.
 * - Folder repos only show a sub-label when the workspace name differs from the project name.
 */
export function formatGlobalSessionWorktreeSubLabel(
  input: GlobalSessionWorktreeSubLabelInput
): string | null {
  const workspaceLabel = input.workspaceTitle.trim()
  if (input.isBotSession && input.botName) {
    if (
      !workspaceLabel ||
      normalizeSessionDisplayLabel(workspaceLabel) === normalizeSessionDisplayLabel(input.botName)
    ) {
      return null
    }
    return workspaceLabel
  }
  if (!input.repo) {
    return workspaceLabel || null
  }
  if (input.repo.isFolder) {
    return workspaceLabel &&
      normalizeSessionDisplayLabel(workspaceLabel) !==
        normalizeSessionDisplayLabel(input.repo.displayName)
      ? workspaceLabel
      : null
  }
  if (input.isMainWorktree) {
    return null
  }
  if (
    !workspaceLabel ||
    normalizeSessionDisplayLabel(workspaceLabel) ===
      normalizeSessionDisplayLabel(input.repo.displayName)
  ) {
    return input.branch?.trim() || null
  }
  return workspaceLabel
}

/** Clean preview text for a session row, suppressing duplicates of the title/workspace/project. */
export function dedupeGlobalSessionPreview(input: GlobalSessionPreviewInput): string {
  const cleaned = stripSessionInlineMarkdown(input.preview)
  const identities = [input.title, input.workspaceTitle, input.repoDisplayName ?? ''].map(
    normalizeSessionDisplayLabel
  )
  if (
    cleaned &&
    input.status !== 'unverifiable' &&
    !identities.includes(normalizeSessionDisplayLabel(cleaned))
  ) {
    return cleaned
  }
  return ''
}

export function shouldFallbackGlobalSessionPreviewToStatus(
  session: Pick<GlobalSessionPreviewInput, 'status' | 'needsAttention'>
): boolean {
  return (
    session.needsAttention ||
    session.status === 'working' ||
    session.status === 'monitoring' ||
    session.status === 'failed'
  )
}
