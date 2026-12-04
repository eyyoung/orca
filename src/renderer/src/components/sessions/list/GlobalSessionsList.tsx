import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { History } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import {
  defaultRangeExtractor,
  measureElement as measureVirtualElementSize,
  observeElementRect,
  type Range
} from '@tanstack/react-virtual'
import { useSidebarRowsVirtualizer } from '@/components/sidebar/worktree-list/viewport/use-virtualizer'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { useShortcutKeyDetails } from '@/lib/keyboard/useShortcutLabel'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { getHostDisplayLabelOverrides } from '../../../../../shared/execution-host/host-setting-overrides'
import { PROJECTS_SECTION_GROUP_KEY } from '../../../../../shared/sidebar-list/sections/group-keys'
import { getFocusedGlobalSessionPaneKey } from '../actions/focused-session-target'
import { toggleSessionCompleted } from '../actions/session-completion-actions'
import {
  jumpToGlobalSessionWorkspace,
  markGlobalSessionsRead,
  markGlobalSessionsUnread,
  openGlobalSession,
  openGlobalSessionHistory
} from '../actions/session-navigation-actions'
import type { GlobalSessionItem } from '../projection/global-session-types'
import { useGlobalSessions } from '../projection/use-global-sessions'
import { GlobalSessionsOptionsMenu } from './GlobalSessionsOptionsMenu'
import { GlobalSessionsEmpty, GlobalSessionVirtualRow } from './GlobalSessionVirtualRow'
import { resolveGlobalSessionRemoteHostLabel } from './global-session-presentation'
import {
  buildGlobalSessionVirtualItems,
  estimateGlobalSessionVirtualItemSize,
  findGlobalSessionItemIndex,
  getGlobalSessionVirtualItemKey,
  getOrderedRenderedSessionPaneKeys,
  selectGlobalSessionPendingCreationKeys,
  toGlobalSessionPendingCreationRefs
} from './global-session-virtual-items'
import { useGlobalSessionSelection } from './use-global-session-selection'
import { useGlobalSessionsKeyboard } from './use-global-sessions-keyboard'

const ZERO_RECT_FALLBACK_VIEWPORT = { width: 320, height: 600 }
const observeSessionsListRect: typeof observeElementRect = (instance, cb) =>
  observeElementRect(instance, (rect) => {
    cb(rect.height > 0 ? rect : ZERO_RECT_FALLBACK_VIEWPORT)
  })

export type GlobalSessionsListProps = {
  optionsTarget?: HTMLElement | null
  scrollTopRef?: React.MutableRefObject<number>
}

export default function GlobalSessionsList({
  optionsTarget,
  scrollTopRef
}: GlobalSessionsListProps): React.JSX.Element {
  const t = useTranslate()
  const [showSearch, setShowSearch] = useState(false)
  const [query, setQuery] = useState('')
  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const compactMode = useAppStore((s) => s.sessionsCompactMode)
  const setCompactMode = useAppStore((s) => s.setSessionsCompactMode)
  const showChildAgents = useAppStore((s) => s.sessionsShowChildAgents)
  const setShowChildAgents = useAppStore((s) => s.setSessionsShowChildAgents)
  const showBotSessions = useAppStore((s) => s.sessionsShowBotSessions)
  const setShowBotSessions = useAppStore((s) => s.setSessionsShowBotSessions)
  const completedCollapsed = useAppStore((s) => s.sessionsCompletedSectionCollapsed)
  const toggleCompletedCollapsed = useAppStore((s) => s.toggleSessionsCompletedSectionCollapsed)
  const selectedPaneKey = useAppStore((s) =>
    s.activeView === 'terminal' && s.activeWorktreeId
      ? getFocusedGlobalSessionPaneKey(s, s.activeWorktreeId)
      : null
  )
  const pendingCreationKeys = useAppStore(
    useShallow((s) => selectGlobalSessionPendingCreationKeys(s.pendingWorktreeCreations))
  )
  const pendingCreations = useMemo(
    () => toGlobalSessionPendingCreationRefs(pendingCreationKeys),
    [pendingCreationKeys]
  )
  const settings = useAppStore((s) => s.settings)
  const sshTargetLabels = useAppStore((s) => s.sshTargetLabels)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const hostLabelOverrides = useMemo(() => getHostDisplayLabelOverrides(settings), [settings])
  const toggleCompleteShortcut = useShortcutKeyDetails('session.toggleComplete')

  const { activeSessions, completedSessions } = useGlobalSessions({
    query,
    selectedPaneKey,
    showChildAgents,
    showBotSessions
  })

  const virtualItems = useMemo(
    () =>
      buildGlobalSessionVirtualItems({
        pendingCreations,
        activeSessions,
        completedSessions,
        completedCollapsed
      }),
    [pendingCreations, activeSessions, completedSessions, completedCollapsed]
  )
  const sessionByPaneKey = useMemo(() => {
    const map = new Map<string, GlobalSessionItem>()
    for (const session of activeSessions) {
      map.set(session.paneKey, session)
    }
    for (const session of completedSessions) {
      map.set(session.paneKey, session)
    }
    return map
  }, [activeSessions, completedSessions])
  const { activeKeys, completedKeys } = useMemo(
    () => getOrderedRenderedSessionPaneKeys(virtualItems),
    [virtualItems]
  )

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)

  const handleOpenSession = useCallback((session: GlobalSessionItem) => {
    openGlobalSession(session)
  }, [])
  const handleToggleComplete = useCallback((session: GlobalSessionItem) => {
    toggleSessionCompleted(session)
  }, [])
  const handleJumpToWorkspace = useCallback((session: GlobalSessionItem) => {
    jumpToGlobalSessionWorkspace(session)
  }, [])
  const handleMarkRead = useCallback((sessions: readonly GlobalSessionItem[]) => {
    markGlobalSessionsRead(sessions)
  }, [])
  const handleMarkUnread = useCallback((sessions: readonly GlobalSessionItem[]) => {
    markGlobalSessionsUnread(sessions)
  }, [])
  const resolveRemoteHostLabel = useCallback(
    (executionHostId: ExecutionHostId | undefined) =>
      resolveGlobalSessionRemoteHostLabel({
        executionHostId,
        hostLabelOverrides,
        runtimeEnvironments,
        sshTargetLabels
      }),
    [hostLabelOverrides, runtimeEnvironments, sshTargetLabels]
  )

  const { selectedKeys, clearSelection, handleSelectSession, getContextMenuTargets } =
    useGlobalSessionSelection({
      virtualItems,
      scrollContainerRef,
      onOpenSession: handleOpenSession
    })

  const handleOpenByKey = useCallback(
    (paneKey: string) => {
      const target = sessionByPaneKey.get(paneKey)
      if (target) {
        openGlobalSession(target)
      }
    },
    [sessionByPaneKey]
  )
  const handleToggleCompleteByKey = useCallback(
    (paneKey: string): boolean => {
      const target = sessionByPaneKey.get(paneKey)
      return target ? toggleSessionCompleted(target) : false
    },
    [sessionByPaneKey]
  )

  const keyboard = useGlobalSessionsKeyboard({
    listRef,
    fallbackFocusRef: scrollContainerRef,
    activeKeys,
    completedKeys,
    hasSelection: selectedKeys.size > 0,
    onOpenByKey: handleOpenByKey,
    onToggleCompleteByKey: handleToggleCompleteByKey,
    onClearSelection: clearSelection
  })

  const selectedItemIndex = useMemo(
    () => findGlobalSessionItemIndex(virtualItems, selectedPaneKey),
    [virtualItems, selectedPaneKey]
  )
  const focusedItemIndex = useMemo(
    () => findGlobalSessionItemIndex(virtualItems, keyboard.focusedKey),
    [virtualItems, keyboard.focusedKey]
  )

  const getItemKey = useCallback(
    (index: number) => {
      const item = virtualItems[index]
      return item ? getGlobalSessionVirtualItemKey(item) : `__stale_${index}`
    },
    [virtualItems]
  )
  const { virtualizer, totalSize, virtualRows } = useSidebarRowsVirtualizer<HTMLDivElement>({
    count: virtualItems.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: (index) => estimateGlobalSessionVirtualItemSize(virtualItems[index], compactMode),
    getItemKey,
    measureElement: (element, entry, instance) => {
      const measured = measureVirtualElementSize(element, entry, instance)
      if (measured > 0) {
        return measured
      }
      const index = Number.parseInt(element.getAttribute('data-index') ?? '', 10)
      return estimateGlobalSessionVirtualItemSize(
        Number.isNaN(index) ? undefined : virtualItems[index],
        compactMode
      )
    },
    rangeExtractor: useCallback(
      (range: Range) => {
        const indexSet = new Set(defaultRangeExtractor(range))
        if (selectedItemIndex !== null && selectedItemIndex >= 0) {
          indexSet.add(selectedItemIndex)
        }
        if (focusedItemIndex !== null && focusedItemIndex >= 0) {
          indexSet.add(focusedItemIndex)
        }
        return Array.from(indexSet).sort((a, b) => a - b)
      },
      [selectedItemIndex, focusedItemIndex]
    ),
    overscan: 8,
    observeElementRect: observeSessionsListRect,
    useFlushSync: false
  })

  const measuredCompactModeRef = useRef(compactMode)
  useEffect(() => {
    if (measuredCompactModeRef.current === compactMode) {
      return
    }
    measuredCompactModeRef.current = compactMode
    virtualizer.measure()
  }, [virtualizer, compactMode])

  const hasRestoredScrollRef = useRef(false)
  useEffect(() => {
    if (!scrollTopRef || hasRestoredScrollRef.current) {
      return
    }
    const container = scrollContainerRef.current
    if (!container) {
      return
    }
    const maxScrollTop = Math.max(0, totalSize - container.clientHeight)
    if (scrollTopRef.current > maxScrollTop) {
      return
    }
    container.scrollTop = scrollTopRef.current
    hasRestoredScrollRef.current = true
  }, [scrollTopRef, totalSize])

  const handleScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      if (!scrollTopRef) {
        return
      }
      const scrollTop = event.currentTarget.scrollTop
      if (!hasRestoredScrollRef.current && scrollTop === 0) {
        return
      }
      hasRestoredScrollRef.current = true
      scrollTopRef.current = scrollTop
    },
    [scrollTopRef]
  )

  const handleShowSearchChange = useCallback((visible: boolean) => {
    setShowSearch(visible)
    if (!visible) {
      setQuery('')
      return
    }
    const store = useAppStore.getState()
    if (store.collapsedGroups.has(PROJECTS_SECTION_GROUP_KEY)) {
      store.toggleCollapsedGroup(PROJECTS_SECTION_GROUP_KEY)
    }
    requestAnimationFrame(() => searchInputRef.current?.focus())
  }, [])

  const isFiltered = query.trim().length > 0

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {showSearch ? (
        <div className="shrink-0 border-b border-border px-2 py-1.5">
          <Input
            ref={searchInputRef}
            value={query}
            density="compact"
            focusFeedback="quiet"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                handleShowSearchChange(false)
              }
            }}
            placeholder={t('components.sessions.search.placeholder', 'Filter sessions…')}
            aria-label={t('components.sessions.search.ariaLabel', 'Filter sessions')}
          />
        </div>
      ) : null}

      <div
        ref={scrollContainerRef}
        data-global-sessions-list=""
        tabIndex={-1}
        onScroll={scrollTopRef ? handleScroll : undefined}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-1.5 pt-1 pb-2 outline-none scrollbar-sleek"
      >
        {virtualItems.length > 0 ? (
          <div
            ref={listRef}
            role="list"
            aria-label={t('sidebar.sessions.title', 'Sessions')}
            onKeyDown={keyboard.onKeyDown}
            onFocus={keyboard.onFocus}
            className="relative w-full"
            style={{ height: totalSize }}
          >
            {virtualRows.map((virtualRow) => {
              const item = virtualItems[virtualRow.index]
              if (!item) {
                return null
              }
              return (
                <div
                  key={virtualRow.key}
                  ref={virtualizer.measureElement}
                  data-index={virtualRow.index}
                  className="absolute top-0 right-0 left-0 w-full pb-0.5"
                  style={{ transform: `translateY(${virtualRow.start}px)` }}
                >
                  <GlobalSessionVirtualRow
                    item={item}
                    completedCollapsed={completedCollapsed}
                    onToggleCompletedCollapsed={toggleCompletedCollapsed}
                    selectedPaneKey={selectedPaneKey}
                    multiSelectedKeys={selectedKeys}
                    compactMode={compactMode}
                    resolveRemoteHostLabel={resolveRemoteHostLabel}
                    toggleCompleteShortcut={toggleCompleteShortcut}
                    getContextMenuTargets={getContextMenuTargets}
                    onSelectSession={handleSelectSession}
                    onOpenSession={handleOpenSession}
                    onToggleComplete={handleToggleComplete}
                    onJumpToWorkspace={handleJumpToWorkspace}
                    onMarkRead={handleMarkRead}
                    onMarkUnread={handleMarkUnread}
                  />
                </div>
              )
            })}
          </div>
        ) : (
          <GlobalSessionsEmpty filtered={isFiltered} onClearFilter={() => setQuery('')} />
        )}
      </div>

      <button
        type="button"
        data-global-sessions-history-link=""
        onClick={openGlobalSessionHistory}
        className="flex w-full shrink-0 cursor-pointer items-center gap-2 border-t border-worktree-sidebar-border/60 px-3 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-worktree-sidebar-foreground/6 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <History className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">
          {t('components.sessions.footer.history', 'History')}
        </span>
      </button>

      {optionsTarget
        ? createPortal(
            <GlobalSessionsOptionsMenu
              showSearch={showSearch}
              onShowSearchChange={handleShowSearchChange}
              compactMode={compactMode}
              onCompactModeChange={setCompactMode}
              showChildAgents={showChildAgents}
              onShowChildAgentsChange={setShowChildAgents}
              showBotSessions={showBotSessions}
              onShowBotSessionsChange={setShowBotSessions}
              completedCount={completedSessions.length}
              completedCollapsed={completedCollapsed}
              onToggleCompletedCollapsed={toggleCompletedCollapsed}
              activeFilterCount={isFiltered ? 1 : 0}
            />,
            optionsTarget
          )
        : null}
    </div>
  )
}
