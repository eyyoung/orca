import { readCachedRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import type { AppState } from '@/store/types'
import { getAgentPaneExecutionHost } from '@/store/slices/agent-status/pane-authority/agent-pane-execution-host'
import { getStructuredAgentSessionTabsByPaneKey } from '@/components/native-chat/session/status/structured-agent-session-tabs'
import {
  ACTIVITY_MARK_FIELDS,
  ACTIVITY_MARK_V1_FIELDS,
  type ActivityMarkField,
  type ActivityMarkPatch,
  type ActivityMarks
} from '../../../../shared/agent-status/activity-marks/activity-mark-patch'
import {
  AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY,
  AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
} from '../../../../shared/remote-runtime/protocol/activity-marks-runtime-capabilities'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { chatPaneKeySessionId } from '../../../../shared/agent-session/view/chat-pane-address'
import { parsePaneKey } from '../../../../shared/workspace-layout/stable-pane-id'

export type HostActivityMarkSeedKind = 'host' | 'host-v2'

export function hostSupportsActivityMarks(environmentId: string): boolean {
  return (
    readCachedRuntimeEnvironmentCapability(
      environmentId,
      AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY
    ) !== false
  )
}

/** Strict positive negotiation: never send v2 fields unless the host explicitly advertised v2. */
export function hostSupportsActivityMarksV2(environmentId: string): boolean {
  return (
    readCachedRuntimeEnvironmentCapability(
      environmentId,
      AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
    ) === true
  )
}

export function activityMarkFieldsForHost(environmentId: string): readonly ActivityMarkField[] {
  return hostSupportsActivityMarksV2(environmentId) ? ACTIVITY_MARK_FIELDS : ACTIVITY_MARK_V1_FIELDS
}

export function readStoreActivityMarks(state: AppState): ActivityMarks {
  return {
    acknowledgedAgentsByPaneKey: state.acknowledgedAgentsByPaneKey,
    activityClearedAtByPaneKey: state.activityClearedAtByPaneKey,
    manuallyUnreadTurnsByPaneKey: state.manuallyUnreadTurnsByPaneKey,
    sessionCompletedAtByPaneKey: state.sessionCompletedAtByPaneKey
  }
}

function isOpenSessionPane(state: AppState, paneKey: string): boolean {
  if (chatPaneKeySessionId(paneKey) !== null) {
    return getStructuredAgentSessionTabsByPaneKey(state.unifiedTabsByWorktree).has(paneKey)
  }
  const parsed = parsePaneKey(paneKey)
  return parsed !== null && state.terminalLayoutsByTabId[parsed.tabId] !== undefined
}

/** The paired host that runs this live pane, if any; panes of this computer (and SSH panes it runs) have none. */
export function activityMarkHostOfPane(
  state: AppState,
  paneKey: string,
  field?: ActivityMarkField
): string | null {
  const entry = state.agentStatusByPaneKey.get(paneKey)
  if (!entry && (field !== 'sessionCompletedAtByPaneKey' || !isOpenSessionPane(state, paneKey))) {
    return null
  }
  // Chat rows and hosted terminals may carry no connection id; the pane's owner names their host.
  const owner = parseExecutionHostId(getAgentPaneExecutionHost(state, paneKey, entry))
  const environmentId = owner?.kind === 'runtime' ? owner.environmentId : entry?.connectionId
  return environmentId && readRuntimeStatuses().has(environmentId) ? environmentId : null
}

export function applyExactActivityMarks(
  marks: ActivityMarks,
  patch: ActivityMarkPatch
): ActivityMarks {
  const next = { ...marks }
  for (const field of ACTIVITY_MARK_FIELDS) {
    const changes = patch[field]
    if (!changes || Object.keys(changes).length === 0) {
      continue
    }
    const record = { ...next[field] }
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) {
        delete record[key]
      } else {
        record[key] = value
      }
    }
    next[field] = record
  }
  return next
}
