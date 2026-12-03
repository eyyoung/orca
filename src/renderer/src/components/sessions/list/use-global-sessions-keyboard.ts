import { useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'
import { planGlobalSessionsKeyAction } from './global-sessions-keyboard-plan'

export const GLOBAL_SESSION_KEY_ATTRIBUTE = 'data-global-session-key'
export const GLOBAL_SESSION_ROW_BUTTON_ATTRIBUTE = 'data-global-session-row-button'

function findSessionRowButton(list: HTMLElement, paneKey: string): HTMLButtonElement | null {
  for (const row of list.querySelectorAll(`[${GLOBAL_SESSION_KEY_ATTRIBUTE}]`)) {
    if (row.getAttribute(GLOBAL_SESSION_KEY_ATTRIBUTE) === paneKey) {
      return row.querySelector<HTMLButtonElement>(`[${GLOBAL_SESSION_ROW_BUTTON_ATTRIBUTE}]`)
    }
  }
  return null
}

/**
 * List-local keyboard interaction for GlobalSessionsList:
 * J/K/ArrowUp/ArrowDown move row focus, Enter opens the focused session, E toggles completion and advances focus.
 */
export function useGlobalSessionsKeyboard({
  listRef,
  fallbackFocusRef,
  activeKeys,
  completedKeys,
  hasSelection,
  onOpenByKey,
  onToggleCompleteByKey,
  onClearSelection
}: {
  listRef: React.RefObject<HTMLElement | null>
  fallbackFocusRef: React.RefObject<HTMLElement | null>
  activeKeys: readonly string[]
  completedKeys: readonly string[]
  hasSelection: boolean
  onOpenByKey: (paneKey: string) => void
  onToggleCompleteByKey: (paneKey: string) => boolean
  onClearSelection: () => void
}): {
  focusedKey: string | null
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
  onFocus: (event: React.FocusEvent<HTMLElement>) => void
} {
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const pendingFocusRef = useRef<string | null>(null)

  useEffect(() => {
    const list = listRef.current
    const pending = pendingFocusRef.current
    if (!list || pending === null || pending !== focusedKey) {
      return
    }
    pendingFocusRef.current = null
    const button = findSessionRowButton(list, pending)
    if (button) {
      button.focus({ preventScroll: false })
    } else {
      fallbackFocusRef.current?.focus({ preventScroll: true })
    }
  }, [listRef, fallbackFocusRef, focusedKey, activeKeys, completedKeys])

  const moveTo = useCallback((paneKey: string) => {
    pendingFocusRef.current = paneKey
    setFocusedKey(paneKey)
  }, [])

  const onFocus = useCallback((event: React.FocusEvent<HTMLElement>) => {
    const target = event.target
    const key =
      target instanceof Element
        ? target
            .closest(`[${GLOBAL_SESSION_KEY_ATTRIBUTE}]`)
            ?.getAttribute(GLOBAL_SESSION_KEY_ATTRIBUTE)
        : null
    if (!key) {
      return
    }
    const keyboardFocus = target instanceof Element && target.matches(':focus-visible')
    setFocusedKey((current) => (keyboardFocus || current === key ? key : null))
  }, [])

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      const target = event.target
      if (
        !(target instanceof Element) ||
        !listRef.current?.contains(target) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        target.closest('input, textarea, [contenteditable="true"]')
      ) {
        return
      }
      const currentPaneKey =
        target
          .closest(`[${GLOBAL_SESSION_KEY_ATTRIBUTE}]`)
          ?.getAttribute(GLOBAL_SESSION_KEY_ATTRIBUTE) ?? null
      const action = planGlobalSessionsKeyAction({
        key: event.key,
        currentPaneKey,
        activeKeys,
        completedKeys,
        hasSelection
      })
      if (!action) {
        return
      }
      switch (action.kind) {
        case 'clear-selection':
          event.preventDefault()
          event.stopPropagation()
          onClearSelection()
          return
        case 'move':
          event.preventDefault()
          moveTo(action.targetKey)
          return
        case 'open':
          event.preventDefault()
          onOpenByKey(action.paneKey)
          return
        case 'toggle-complete':
          event.preventDefault()
          if (onToggleCompleteByKey(action.paneKey)) {
            if (action.nextFocusKey !== null) {
              moveTo(action.nextFocusKey)
            } else {
              setFocusedKey(null)
              fallbackFocusRef.current?.focus({ preventScroll: true })
            }
          }
      }
    },
    [
      listRef,
      fallbackFocusRef,
      activeKeys,
      completedKeys,
      hasSelection,
      onOpenByKey,
      onToggleCompleteByKey,
      onClearSelection,
      moveTo
    ]
  )

  return { focusedKey, onKeyDown, onFocus }
}
