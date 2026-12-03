export type GlobalSessionsKeyAction =
  | { kind: 'move'; targetKey: string }
  | { kind: 'open'; paneKey: string }
  | { kind: 'toggle-complete'; paneKey: string; nextFocusKey: string | null }
  | { kind: 'clear-selection' }

export function resolveNextFocusAfterCompleteToggle(args: {
  paneKey: string
  activeKeys: readonly string[]
  completedKeys: readonly string[]
}): string | null {
  const { paneKey, activeKeys, completedKeys } = args
  const activeIdx = activeKeys.indexOf(paneKey)
  if (activeIdx !== -1) {
    return activeKeys[activeIdx + 1] ?? activeKeys[activeIdx - 1] ?? completedKeys[0] ?? null
  }
  const completedIdx = completedKeys.indexOf(paneKey)
  if (completedIdx !== -1) {
    return (
      completedKeys[completedIdx + 1] ??
      completedKeys[completedIdx - 1] ??
      activeKeys.at(-1) ??
      null
    )
  }
  return null
}

/** Pure keyboard planner for focused Global Sessions list navigation and single-key actions. */
export function planGlobalSessionsKeyAction(args: {
  key: string
  currentPaneKey: string | null
  activeKeys: readonly string[]
  completedKeys: readonly string[]
  hasSelection: boolean
}): GlobalSessionsKeyAction | null {
  const { key, currentPaneKey, activeKeys, completedKeys, hasSelection } = args
  if (key === 'Escape') {
    return hasSelection ? { kind: 'clear-selection' } : null
  }
  const orderedKeys = [...activeKeys, ...completedKeys]
  if (orderedKeys.length === 0) {
    return null
  }
  const lower = key.toLowerCase()
  if (currentPaneKey === null) {
    if (lower === 'j' || lower === 'arrowdown') {
      return { kind: 'move', targetKey: orderedKeys[0] }
    }
    if (lower === 'k' || lower === 'arrowup') {
      const lastKey = orderedKeys.at(-1)
      return lastKey !== undefined ? { kind: 'move', targetKey: lastKey } : null
    }
    return null
  }
  const index = orderedKeys.indexOf(currentPaneKey)
  if (index === -1) {
    return null
  }
  switch (lower) {
    case 'j':
    case 'arrowdown': {
      const targetKey = orderedKeys[index + 1]
      return targetKey !== undefined ? { kind: 'move', targetKey } : null
    }
    case 'k':
    case 'arrowup': {
      const targetKey = orderedKeys[index - 1]
      return targetKey !== undefined ? { kind: 'move', targetKey } : null
    }
    case 'enter':
      return { kind: 'open', paneKey: currentPaneKey }
    case 'e':
      return {
        kind: 'toggle-complete',
        paneKey: currentPaneKey,
        nextFocusKey: resolveNextFocusAfterCompleteToggle({
          paneKey: currentPaneKey,
          activeKeys,
          completedKeys
        })
      }
    default:
      return null
  }
}
