import React from 'react'
import { ChevronDown, ChevronRight, MessagesSquare, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  hasGlobalSessionWorkspace,
  openNewSessionComposer
} from '../actions/session-navigation-actions'
import type { GlobalSessionItem } from '../projection/global-session-types'
import { GlobalSessionContextMenu } from './GlobalSessionContextMenu'
import { GlobalSessionPendingRow } from './GlobalSessionPendingRow'
import { GlobalSessionRow } from './GlobalSessionRow'
import type { GlobalSessionVirtualItem } from './global-session-virtual-items'
import type { GlobalSessionClickEvent } from './use-global-session-selection'

function CompletedSectionHeader({
  count,
  collapsed,
  onToggle
}: {
  count: number
  collapsed: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      data-global-sessions-completed-toggle=""
      aria-expanded={!collapsed}
      onClick={onToggle}
      className="group mt-1 flex h-7 w-full cursor-pointer select-none items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-muted-foreground transition-colors hover:bg-worktree-sidebar-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {collapsed ? (
        <ChevronRight
          className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground"
          aria-hidden="true"
        />
      ) : (
        <ChevronDown
          className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground"
          aria-hidden="true"
        />
      )}
      <span className="min-w-0 flex-1 truncate text-2xs font-semibold uppercase tracking-wider text-muted-foreground group-hover:text-foreground">
        {t('components.sessions.completedSection.title', 'Completed')}
      </span>
      <span className="rounded-full border border-border/80 bg-muted/80 px-1.5 py-0.5 text-3xs font-semibold tabular-nums leading-none text-muted-foreground">
        {count}
      </span>
    </button>
  )
}

export function GlobalSessionsEmpty({
  filtered,
  onClearFilter
}: {
  filtered: boolean
  onClearFilter: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
      <MessagesSquare className="size-5 text-muted-foreground" aria-hidden="true" />
      <span className="text-[13px] font-medium text-foreground">
        {filtered
          ? t('components.sessions.empty.noMatches', 'No matching sessions')
          : t('components.sessions.empty.title', 'No open sessions')}
      </span>
      {filtered ? (
        <Button type="button" variant="link" size="inlineText" onClick={onClearFilter}>
          {t('components.sessions.empty.clearFilter', 'Clear filter')}
        </Button>
      ) : (
        <>
          <span className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'components.sessions.empty.description',
              'Open chats and running agents across your projects appear here, ordered by recent activity.'
            )}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-1"
            onClick={openNewSessionComposer}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {t('components.sessions.empty.newSession', 'New session')}
          </Button>
        </>
      )}
    </div>
  )
}

export function GlobalSessionVirtualRow({
  item,
  completedCollapsed,
  onToggleCompletedCollapsed,
  selectedPaneKey,
  multiSelectedKeys,
  compactMode,
  resolveRemoteHostLabel,
  toggleCompleteShortcut,
  getContextMenuTargets,
  onSelectSession,
  onOpenSession,
  onToggleComplete,
  onJumpToWorkspace,
  onMarkRead,
  onMarkUnread
}: {
  item: GlobalSessionVirtualItem
  completedCollapsed: boolean
  onToggleCompletedCollapsed: () => void
  selectedPaneKey: string | null
  multiSelectedKeys: ReadonlySet<string>
  compactMode: boolean
  resolveRemoteHostLabel: (hostId: ExecutionHostId | undefined) => string | null
  toggleCompleteShortcut: ShortcutKeyComboDetails
  getContextMenuTargets: (session: GlobalSessionItem) => readonly GlobalSessionItem[]
  onSelectSession: (session: GlobalSessionItem, event: GlobalSessionClickEvent) => void
  onOpenSession: (session: GlobalSessionItem) => void
  onToggleComplete: (session: GlobalSessionItem) => void
  onJumpToWorkspace: (session: GlobalSessionItem) => void
  onMarkRead: (sessions: readonly GlobalSessionItem[]) => void
  onMarkUnread: (sessions: readonly GlobalSessionItem[]) => void
}): React.JSX.Element {
  if (item.type === 'pending') {
    return <GlobalSessionPendingRow creationId={item.creationId} repoId={item.repoId} />
  }
  if (item.type === 'completed-header') {
    return (
      <CompletedSectionHeader
        count={item.count}
        collapsed={completedCollapsed}
        onToggle={onToggleCompletedCollapsed}
      />
    )
  }
  return (
    <GlobalSessionContextMenu
      session={item.session}
      canJump={hasGlobalSessionWorkspace(item.session)}
      getTargets={getContextMenuTargets}
      onOpen={onOpenSession}
      onJumpToWorkspace={onJumpToWorkspace}
      onMarkRead={onMarkRead}
      onMarkUnread={onMarkUnread}
    >
      <GlobalSessionRow
        session={item.session}
        selected={item.session.paneKey === selectedPaneKey}
        multiSelected={multiSelectedKeys.has(item.session.paneKey)}
        compactMode={compactMode}
        remoteHostLabel={resolveRemoteHostLabel(item.session.executionHostId)}
        toggleCompleteShortcut={toggleCompleteShortcut}
        onSelect={onSelectSession}
        onToggleComplete={onToggleComplete}
      />
    </GlobalSessionContextMenu>
  )
}
