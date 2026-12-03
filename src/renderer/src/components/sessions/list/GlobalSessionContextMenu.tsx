import React from 'react'
import { Bell, BellOff, Check, Copy, ExternalLink, PanelRight, RotateCcw, X } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import { formatClipboardFilePath } from '@/lib/clipboard/clipboard-file-path'
import { getWorktreeRowLocalPathOpenOwner } from '@/lib/workspace/ownership/worktree-row-open-in-owner'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useAppStore } from '@/store/index'
import {
  markSessionsCompleted,
  reopenSessions,
  toggleSessionCompleted
} from '../actions/session-completion-actions'
import {
  canCloseGlobalSessionTab,
  closeGlobalSessionTab
} from '../actions/session-navigation-actions'
import type { GlobalSessionItem } from '../projection/global-session-types'
import {
  getGlobalSessionCopyTargets,
  type GlobalSessionCopyTarget
} from './global-session-presentation'

function formatSessionCopyTarget(
  session: GlobalSessionItem,
  target: GlobalSessionCopyTarget
): string {
  if (target.key !== 'path') {
    return target.value
  }
  const owner = getWorktreeRowLocalPathOpenOwner(
    useAppStore.getState(),
    session.worktree,
    session.repo?.connectionId
  )
  return formatClipboardFilePath(target.value, owner)
}

export function GlobalSessionContextMenu({
  session,
  canJump,
  getTargets,
  onOpen,
  onJumpToWorkspace,
  onMarkRead,
  onMarkUnread,
  children
}: {
  session: GlobalSessionItem
  canJump: boolean
  getTargets: (session: GlobalSessionItem) => readonly GlobalSessionItem[]
  onOpen: (session: GlobalSessionItem) => void
  onJumpToWorkspace: (session: GlobalSessionItem) => void
  onMarkRead: (sessions: readonly GlobalSessionItem[]) => void
  onMarkUnread: (sessions: readonly GlobalSessionItem[]) => void
  children: React.ReactElement
}): React.JSX.Element {
  const t = useTranslate()
  const toggleCompleteShortcut = useOptionalShortcutLabel('session.toggleComplete')
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [targets, setTargets] = React.useState<readonly GlobalSessionItem[]>([session])

  React.useEffect(() => {
    if (!menuOpen) {
      return
    }
    const closeMenu = (): void => setMenuOpen(false)
    window.addEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
    return () => window.removeEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
  }, [menuOpen])

  const handleOpenChange = (open: boolean): void => {
    if (open) {
      window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
      setTargets(getTargets(session))
    }
    setMenuOpen(open)
  }

  return (
    <ContextMenu open={menuOpen} onOpenChange={handleOpenChange}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-56" onCloseAutoFocus={(event) => event.preventDefault()}>
        <ContextMenuLabel>
          {t('components.sessions.contextMenu.sectionLabel', 'Session')}
        </ContextMenuLabel>
        {targets.length > 1 ? (
          <GlobalSessionBulkMenuItems
            targets={targets}
            onMarkRead={onMarkRead}
            onMarkUnread={onMarkUnread}
          />
        ) : (
          <GlobalSessionSingleMenuItems
            session={session}
            canJump={canJump}
            toggleCompleteShortcut={toggleCompleteShortcut}
            onOpen={onOpen}
            onJumpToWorkspace={onJumpToWorkspace}
            onMarkRead={onMarkRead}
            onMarkUnread={onMarkUnread}
          />
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}

function GlobalSessionSingleMenuItems({
  session,
  canJump,
  toggleCompleteShortcut,
  onOpen,
  onJumpToWorkspace,
  onMarkRead,
  onMarkUnread
}: {
  session: GlobalSessionItem
  canJump: boolean
  toggleCompleteShortcut: string | null
  onOpen: (session: GlobalSessionItem) => void
  onJumpToWorkspace: (session: GlobalSessionItem) => void
  onMarkRead: (sessions: readonly GlobalSessionItem[]) => void
  onMarkUnread: (sessions: readonly GlobalSessionItem[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const closable = canCloseGlobalSessionTab(session)
  return (
    <>
      <ContextMenuItem onSelect={() => toggleSessionCompleted(session)}>
        {session.isCompleted ? <RotateCcw className="size-3.5" /> : <Check className="size-3.5" />}
        <span>
          {session.isCompleted
            ? t('components.sessions.contextMenu.moveToActive', 'Move to Active')
            : t('components.sessions.contextMenu.markDone', 'Mark as Done')}
        </span>
        {toggleCompleteShortcut ? (
          <ContextMenuShortcut>{toggleCompleteShortcut}</ContextMenuShortcut>
        ) : null}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => onOpen(session)}>
        <PanelRight className="size-3.5" />
        {t('auto.components.activity.ActivityThreadContextMenu.open', 'Open')}
      </ContextMenuItem>
      {canJump ? (
        <ContextMenuItem onSelect={() => onJumpToWorkspace(session)}>
          <ExternalLink className="size-3.5" />
          {t('auto.components.activity.ActivityThreadContextMenu.goToWorkspace', 'Go to Workspace')}
        </ContextMenuItem>
      ) : null}
      <ContextMenuSeparator />
      <ContextMenuItem
        onSelect={() => (session.unread ? onMarkRead([session]) : onMarkUnread([session]))}
      >
        {session.unread ? <BellOff className="size-3.5" /> : <Bell className="size-3.5" />}
        {session.unread
          ? t('auto.components.activity.ActivityThreadContextMenu.markRead', 'Mark Read')
          : t('auto.components.activity.ActivityThreadContextMenu.markUnread', 'Mark Unread')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {getGlobalSessionCopyTargets(session, canJump, t).map((target) => (
        <ContextMenuItem
          key={target.key}
          onSelect={() =>
            void window.api.ui.writeClipboardText(formatSessionCopyTarget(session, target))
          }
        >
          <Copy className="size-3.5" />
          {target.label}
        </ContextMenuItem>
      ))}
      <ContextMenuSeparator />
      <ContextMenuItem disabled={!closable} onSelect={() => closeGlobalSessionTab(session)}>
        <X className="size-3.5" />
        {t('components.sessions.contextMenu.closeTab', 'Close Tab')}
      </ContextMenuItem>
    </>
  )
}

function GlobalSessionBulkMenuItems({
  targets,
  onMarkRead,
  onMarkUnread
}: {
  targets: readonly GlobalSessionItem[]
  onMarkRead: (sessions: readonly GlobalSessionItem[]) => void
  onMarkUnread: (sessions: readonly GlobalSessionItem[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeTargets = targets.filter((target) => !target.isCompleted)
  const completedTargets = targets.filter((target) => target.isCompleted)
  const unreadTargets = targets.filter((target) => target.unread)
  const readTargets = targets.filter((target) => !target.unread)

  return (
    <>
      {activeTargets.length > 0 ? (
        <ContextMenuItem onSelect={() => markSessionsCompleted(activeTargets)}>
          <Check className="size-3.5" />
          {t('components.sessions.contextMenu.markManyDone', 'Mark {{count}} Sessions Done', {
            count: activeTargets.length,
            defaultValue_one: 'Mark {{count}} Session Done'
          })}
        </ContextMenuItem>
      ) : (
        <ContextMenuItem
          disabled={completedTargets.length === 0}
          onSelect={() => reopenSessions(completedTargets.map((target) => target.paneKey))}
        >
          <RotateCcw className="size-3.5" />
          {t(
            'components.sessions.contextMenu.moveManyToActive',
            'Move {{count}} Sessions to Active',
            {
              count: completedTargets.length,
              defaultValue_one: 'Move {{count}} Session to Active'
            }
          )}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      {unreadTargets.length > 0 ? (
        <ContextMenuItem onSelect={() => onMarkRead(unreadTargets)}>
          <BellOff className="size-3.5" />
          {t('components.sessions.contextMenu.markManyRead', 'Mark {{count}} Sessions Read', {
            count: unreadTargets.length,
            defaultValue_one: 'Mark {{count}} Session Read'
          })}
        </ContextMenuItem>
      ) : (
        <ContextMenuItem
          disabled={readTargets.length === 0}
          onSelect={() => onMarkUnread(readTargets)}
        >
          <Bell className="size-3.5" />
          {t('components.sessions.contextMenu.markManyUnread', 'Mark {{count}} Sessions Unread', {
            count: readTargets.length,
            defaultValue_one: 'Mark {{count}} Session Unread'
          })}
        </ContextMenuItem>
      )}
    </>
  )
}
