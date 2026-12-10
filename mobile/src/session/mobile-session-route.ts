import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import {
  hostNewWorktreeSessionParams,
  type CreatedWorkspaceWarning
} from '../host-new-worktree-session-route'
import {
  HOST_SESSION_ROUTE,
  STANDALONE_SESSION_PARAM,
  type HostStackRouteTarget
} from '../navigation/host-stack-navigation'
import { nextPaneIntent, SESSION_PANE_INTENT_PARAM } from './session-pane-intent'

export type MobileSessionRouteParams = {
  hostId: string
  worktreeId: string
  paneKey?: string
  botItem?: string
  /** Added once to the bot's Home Chat draft, as its Ask in chat does. */
  homeDraft?: string
  name?: string
  /** Warning surfaced when a newly created workspace is opened directly through openMobileSession. */
  createdWarning?: CreatedWorkspaceWarning
  /** The server a `runtime:` workspace runs on; absent for the desktop's own workspaces. */
  executionHost?: ExecutionHostId
  /** Opens in place of the host's list, so Back returns to the opener. */
  standalone?: boolean
}

// Leave identities raw because the navigator owns parameter encoding.
export function mobileSessionRouteTarget({
  hostId,
  worktreeId,
  name,
  createdWarning,
  paneKey,
  botItem,
  homeDraft,
  executionHost,
  standalone
}: MobileSessionRouteParams): HostStackRouteTarget {
  const createdParams = createdWarning
    ? hostNewWorktreeSessionParams(
        `/h/${encodeURIComponent(hostId)}/session/${encodeURIComponent(worktreeId)}`,
        name ?? '',
        createdWarning
      )
    : undefined
  return {
    name: HOST_SESSION_ROUTE,
    params: {
      hostId,
      worktreeId,
      ...createdParams,
      ...(name ? { name } : {}),
      ...(paneKey ? { paneKey, [SESSION_PANE_INTENT_PARAM]: nextPaneIntent() } : {}),
      ...(botItem ? { botItem } : {}),
      ...(homeDraft ? { homeDraft } : {}),
      ...(executionHost ? { executionHost } : {}),
      ...(standalone ? { [STANDALONE_SESSION_PARAM]: '1' } : {})
    }
  }
}
