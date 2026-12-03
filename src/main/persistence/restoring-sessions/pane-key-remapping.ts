import type { PersistedState } from '../../../shared/orca-profiles/persisted-state-types'
import {
  isTerminalLeafId,
  makePaneKey,
  parsePaneKey
} from '../../../shared/workspace-layout/stable-pane-id'

type PaneLeafRemap = Map<string, Map<string, string>>

function resolveRemappedPaneKey(
  paneKey: string,
  leafIdByInputLeafIdByTabId: PaneLeafRemap
): string | null {
  if (parsePaneKey(paneKey)) {
    return null
  }
  const delimiter = paneKey.indexOf(':')
  if (delimiter <= 0 || delimiter === paneKey.length - 1) {
    return null
  }
  const tabId = paneKey.slice(0, delimiter)
  const remappedLeafId = leafIdByInputLeafIdByTabId.get(tabId)?.get(paneKey.slice(delimiter + 1))
  // makePaneKey cannot throw here: tabId is non-empty and colon-free by construction.
  return remappedLeafId && isTerminalLeafId(remappedLeafId)
    ? makePaneKey(tabId, remappedLeafId)
    : null
}

function remapPaneKeys<T extends number>(
  values: Record<string, T> | undefined,
  leafIdByInputLeafIdByTabId: PaneLeafRemap
): { values: Record<string, T> | undefined; changed: boolean } {
  // Classify first to avoid rebuilding large unchanged maps on every session write.
  if (
    !values ||
    !Object.keys(values).some(
      (paneKey) => resolveRemappedPaneKey(paneKey, leafIdByInputLeafIdByTabId) !== null
    )
  ) {
    return { values, changed: false }
  }

  const next: Record<string, T> = {}
  for (const [paneKey, value] of Object.entries(values)) {
    // Promoted UUID keys retain the largest value on collision.
    const target = resolveRemappedPaneKey(paneKey, leafIdByInputLeafIdByTabId) ?? paneKey
    const existing = next[target]
    next[target] = existing === undefined ? value : (Math.max(existing, value) as T)
  }
  return { values: next, changed: true }
}

export function remapAcknowledgedAgentPaneKeys(
  acknowledgements: PersistedState['ui']['acknowledgedAgentsByPaneKey'],
  leafIdByInputLeafIdByTabId: PaneLeafRemap
): { acknowledgements: PersistedState['ui']['acknowledgedAgentsByPaneKey']; changed: boolean } {
  const result = remapPaneKeys(acknowledgements, leafIdByInputLeafIdByTabId)
  return { acknowledgements: result.values, changed: result.changed }
}

export function remapManuallyUnreadTurnPaneKeys(
  turns: PersistedState['ui']['manuallyUnreadTurnsByPaneKey'],
  leafIdByInputLeafIdByTabId: PaneLeafRemap
): { turns: PersistedState['ui']['manuallyUnreadTurnsByPaneKey']; changed: boolean } {
  const result = remapPaneKeys(turns, leafIdByInputLeafIdByTabId)
  return { turns: result.values, changed: result.changed }
}

export function remapActivityClearedAtPaneKeys(
  cutoffs: PersistedState['ui']['activityClearedAtByPaneKey'],
  leafIdByInputLeafIdByTabId: PaneLeafRemap
): { cutoffs: PersistedState['ui']['activityClearedAtByPaneKey']; changed: boolean } {
  const result = remapPaneKeys(cutoffs, leafIdByInputLeafIdByTabId)
  return { cutoffs: result.values, changed: result.changed }
}

export function remapSessionCompletedAtPaneKeys(
  completedAt: PersistedState['ui']['sessionCompletedAtByPaneKey'],
  leafIdByInputLeafIdByTabId: PaneLeafRemap
): { completedAt: PersistedState['ui']['sessionCompletedAtByPaneKey']; changed: boolean } {
  const result = remapPaneKeys(completedAt, leafIdByInputLeafIdByTabId)
  return { completedAt: result.values, changed: result.changed }
}

export function remapUiPaneKeyMarks(
  ui: PersistedState['ui'] | undefined,
  leafIdByInputLeafIdByTabId: PaneLeafRemap
): { patch: Partial<PersistedState['ui']>; changed: boolean } {
  const ack = remapAcknowledgedAgentPaneKeys(
    ui?.acknowledgedAgentsByPaneKey,
    leafIdByInputLeafIdByTabId
  )
  const cleared = remapActivityClearedAtPaneKeys(
    ui?.activityClearedAtByPaneKey,
    leafIdByInputLeafIdByTabId
  )
  const unread = remapManuallyUnreadTurnPaneKeys(
    ui?.manuallyUnreadTurnsByPaneKey,
    leafIdByInputLeafIdByTabId
  )
  const completed = remapSessionCompletedAtPaneKeys(
    ui?.sessionCompletedAtByPaneKey,
    leafIdByInputLeafIdByTabId
  )
  const changed = ack.changed || cleared.changed || unread.changed || completed.changed
  if (!changed) {
    return { patch: {}, changed: false }
  }
  return {
    changed: true,
    patch: {
      ...(ack.changed ? { acknowledgedAgentsByPaneKey: ack.acknowledgements } : {}),
      ...(cleared.changed ? { activityClearedAtByPaneKey: cleared.cutoffs } : {}),
      ...(unread.changed ? { manuallyUnreadTurnsByPaneKey: unread.turns } : {}),
      ...(completed.changed ? { sessionCompletedAtByPaneKey: completed.completedAt } : {})
    }
  }
}
