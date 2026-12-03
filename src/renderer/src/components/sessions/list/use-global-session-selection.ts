import { useCallback, useEffect, useMemo, useRef } from 'react'
import type React from 'react'
import { useListMultiSelection } from '@/lib/list-interaction/use-list-multi-selection'
import type { GlobalSessionItem } from '../projection/global-session-types'
import type { GlobalSessionVirtualItem } from './global-session-virtual-items'

const getSessionPaneKey = (session: GlobalSessionItem): string => session.paneKey

export type GlobalSessionClickEvent = Pick<React.MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey'>

/** Click / Cmd / Shift multi-selection over currently rendered Global Sessions rows in visual order. */
export function useGlobalSessionSelection({
  virtualItems,
  scrollContainerRef,
  onOpenSession
}: {
  virtualItems: readonly GlobalSessionVirtualItem[]
  scrollContainerRef: React.RefObject<HTMLDivElement | null>
  onOpenSession: (session: GlobalSessionItem) => void
}): {
  selectedKeys: ReadonlySet<string>
  clearSelection: () => void
  handleSelectSession: (session: GlobalSessionItem, event: GlobalSessionClickEvent) => void
  getContextMenuTargets: (session: GlobalSessionItem) => readonly GlobalSessionItem[]
} {
  const renderedSessions = useMemo(
    () => virtualItems.flatMap((item) => (item.type === 'session' ? [item.session] : [])),
    [virtualItems]
  )
  const getScope = useCallback(() => scrollContainerRef.current, [scrollContainerRef])
  const selection = useListMultiSelection({
    items: renderedSessions,
    getKey: getSessionPaneKey,
    getScope
  })

  const selectionRef = useRef(selection)
  const onOpenSessionRef = useRef(onOpenSession)
  useEffect(() => {
    selectionRef.current = selection
    onOpenSessionRef.current = onOpenSession
  }, [selection, onOpenSession])

  const handleSelectSession = useCallback(
    (session: GlobalSessionItem, event: GlobalSessionClickEvent): void => {
      // Why: macOS Ctrl-click opens the context menu instead of selecting.
      if (navigator.userAgent.includes('Mac') && event.ctrlKey && !event.metaKey) {
        return
      }
      if (selectionRef.current.updateSelectionForGesture(event, session)) {
        return
      }
      onOpenSessionRef.current(session)
    },
    []
  )

  const getContextMenuTargets = useCallback(
    (session: GlobalSessionItem) => selectionRef.current.selectForContextMenu(session),
    []
  )

  return {
    selectedKeys: selection.selectedKeys,
    clearSelection: selection.clearSelection,
    handleSelectSession,
    getContextMenuTargets
  }
}
