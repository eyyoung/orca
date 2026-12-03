import { getActivityThreadWorkspaceTitle } from '@/lib/workspace/activity/activity-thread-display'
import { agentStateLabel } from '@/components/agent/status/AgentStateDot'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../../../shared/repository/repo-kind'
import type { GlobalSessionItem } from '../projection/global-session-types'

export type GlobalSessionCopyTarget = {
  key: 'path' | 'title'
  label: string
  value: string
}

function normalizeLabel(value: string): string {
  return value.trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ')
}

function stripInlineMarkdown(value: string): string {
  return value
    .replace(/`|\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Concise worktree sub-label beside ProjectChip:
 * - Main Git checkouts stay quiet (ProjectChip already identifies the project).
 * - Non-main worktrees show their displayName / branch so parallel branches stay distinguishable.
 * - Folder repos only show a sub-label when the workspace name differs from the project name.
 */
export function getGlobalSessionWorktreeSubLabel(
  session: Pick<GlobalSessionItem, 'worktree' | 'repo' | 'isBotSession' | 'bot'>
): string | null {
  const workspaceLabel = getActivityThreadWorkspaceTitle(session.worktree).trim()
  if (session.isBotSession && session.bot) {
    if (!workspaceLabel || normalizeLabel(workspaceLabel) === normalizeLabel(session.bot.name)) {
      return null
    }
    return workspaceLabel
  }
  if (!session.repo) {
    return workspaceLabel || null
  }
  if (isFolderRepo(session.repo)) {
    return workspaceLabel &&
      normalizeLabel(workspaceLabel) !== normalizeLabel(session.repo.displayName)
      ? workspaceLabel
      : null
  }
  if (session.worktree.isMainWorktree) {
    return null
  }
  if (
    !workspaceLabel ||
    normalizeLabel(workspaceLabel) === normalizeLabel(session.repo.displayName)
  ) {
    return session.worktree.branch?.trim() || null
  }
  return workspaceLabel
}

/** Remote host label for SSH / WSL / Runtime sessions; local sessions return null. */
export function resolveGlobalSessionRemoteHostLabel(args: {
  executionHostId: ExecutionHostId | undefined
  hostLabelOverrides: ReadonlyMap<string, string>
  runtimeEnvironments: readonly { id: string; name?: string | null }[]
  sshTargetLabels: ReadonlyMap<string, string>
}): string | null {
  const { executionHostId, hostLabelOverrides, runtimeEnvironments, sshTargetLabels } = args
  if (!executionHostId) {
    return null
  }
  const parsed = parseExecutionHostId(executionHostId)
  if (!parsed || parsed.kind === 'local') {
    return null
  }
  const override = hostLabelOverrides.get(executionHostId)
  if (override) {
    return override
  }
  if (parsed.kind === 'runtime') {
    const env = runtimeEnvironments.find((entry) => entry.id === parsed.environmentId)
    if (env?.name) {
      return env.name
    }
  }
  if (parsed.kind === 'ssh') {
    const label = sshTargetLabels.get(parsed.targetId)
    if (label) {
      return label
    }
  }
  return getTranslatedExecutionHostLabel(executionHostId)
}

/** Clean preview line for a session row, suppressing duplicates of the title/workspace/project. */
export function getGlobalSessionPreviewLine(
  session: Pick<
    GlobalSessionItem,
    'title' | 'preview' | 'status' | 'needsAttention' | 'worktree' | 'repo'
  >,
  t: Translate = translate
): string {
  const cleaned = stripInlineMarkdown(session.preview)
  const workspaceLabel = getActivityThreadWorkspaceTitle(session.worktree)
  const identities = [session.title, workspaceLabel, session.repo?.displayName ?? ''].map(
    normalizeLabel
  )
  if (
    cleaned &&
    session.status !== 'unverifiable' &&
    !identities.includes(normalizeLabel(cleaned))
  ) {
    return cleaned
  }
  if (
    session.needsAttention ||
    session.status === 'working' ||
    session.status === 'monitoring' ||
    session.status === 'failed'
  ) {
    return agentStateLabel(session.status, t)
  }
  return ''
}

export function getGlobalSessionCopyTargets(
  session: Pick<GlobalSessionItem, 'title' | 'worktree'>,
  hasWorkspace: boolean,
  t: Translate = translate
): GlobalSessionCopyTarget[] {
  const title: GlobalSessionCopyTarget = {
    key: 'title',
    label: t('auto.components.activity.ActivityThreadContextMenu.copyTitle', 'Copy Title'),
    value: session.title
  }
  if (!hasWorkspace || !session.worktree.path) {
    return [title]
  }
  return [
    {
      key: 'path',
      label: t('auto.components.activity.ActivityThreadContextMenu.copyPath', 'Copy Path'),
      value: session.worktree.path
    },
    title
  ]
}
