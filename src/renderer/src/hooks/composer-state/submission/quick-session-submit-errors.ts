import { translate } from '@/i18n/i18n'
import type { WorkspaceActivationOutcome } from '@/lib/workspace/activation/worktree-activation-outcome'
import type { WorkspaceCreateErrorDisplay } from '@/lib/workspace/creation/workspace-create-error-format'
import type { QuickSessionHostOfflineInfo } from './quick-session-host-readiness'

export function createQuickSessionError(
  message: string,
  title?: string
): WorkspaceCreateErrorDisplay {
  return {
    title:
      title ??
      translate('components.sessions.composer.launchFailedTitle', 'Could not start session'),
    message
  }
}

export function quickSessionOfflineHostError(
  offline: QuickSessionHostOfflineInfo
): WorkspaceCreateErrorDisplay {
  if (offline.kind === 'wsl-stopped') {
    return createQuickSessionError(
      translate(
        'components.sessions.composer.wslStoppedError',
        'Start the WSL distribution before starting a session on this host.'
      )
    )
  }
  return createQuickSessionError(
    translate(
      'components.sessions.composer.hostOfflineError',
      'Connect the host before starting a session.'
    )
  )
}

export function quickSessionActivationRefusalError(
  outcome: Extract<WorkspaceActivationOutcome, { refused: unknown }>
): WorkspaceCreateErrorDisplay {
  if (outcome.refused.reason === 'path-blocked') {
    return createQuickSessionError(
      translate(
        'components.sessions.composer.pathBlockedError',
        'The project folder is currently unavailable.'
      )
    )
  }
  return createQuickSessionError(
    translate(
      'components.sessions.composer.workspaceMissingError',
      'Could not open the project checkout. Refresh the project or enable Use worktree.'
    )
  )
}

export function quickSessionBareRepoError(): WorkspaceCreateErrorDisplay {
  return createQuickSessionError(
    translate(
      'components.sessions.composer.bareRequiresWorktree',
      'This repository has no main working directory. Enable Use worktree to start a session.'
    )
  )
}
