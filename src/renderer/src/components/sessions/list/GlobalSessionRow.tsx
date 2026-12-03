import React from 'react'
import { Check, Moon, RotateCcw } from 'lucide-react'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { AgentStateDot } from '@/components/agent/status/AgentStateDot'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { ProjectChip } from '@/components/repo/project-chip'
import { Button } from '@/components/ui/button'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { cn } from '@/lib/class-names'
import type { ShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import { useNow } from '@/lib/window-activity/use-now'
import { formatAgentTypeLabel } from '../../../../../shared/agent-status/presentation/agent-type-label'
import { formatShortTimeAgo } from '../../../../../shared/time-format/short-time-ago'
import { formatAbsoluteDate } from '../../activity/threads/activity-thread-presentation'
import type { GlobalSessionItem } from '../projection/global-session-types'
import {
  getGlobalSessionPreviewLine,
  getGlobalSessionWorktreeSubLabel
} from './global-session-presentation'
import {
  GLOBAL_SESSION_KEY_ATTRIBUTE,
  GLOBAL_SESSION_ROW_BUTTON_ATTRIBUTE
} from './use-global-sessions-keyboard'
import type { GlobalSessionClickEvent } from './use-global-session-selection'

function SessionRowTime({
  timestamp,
  className
}: {
  timestamp: number
  className?: string
}): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const now = useNow(30_000)
  return (
    <time
      dateTime={timestamp > 0 ? new Date(timestamp).toISOString() : undefined}
      title={timestamp > 0 ? formatAbsoluteDate(timestamp, intlLocale) : undefined}
      className={cn(
        'shrink-0 whitespace-nowrap py-0.5 text-2xs font-medium tabular-nums text-muted-foreground',
        className
      )}
    >
      {timestamp > 0 ? formatShortTimeAgo(timestamp, now) : ''}
    </time>
  )
}

export const GlobalSessionRow = React.memo(function GlobalSessionRow({
  session,
  selected,
  multiSelected = false,
  compactMode,
  remoteHostLabel,
  toggleCompleteShortcut,
  onSelect,
  onToggleComplete
}: {
  session: GlobalSessionItem
  selected: boolean
  multiSelected?: boolean
  compactMode: boolean
  remoteHostLabel: string | null
  toggleCompleteShortcut: ShortcutKeyComboDetails
  onSelect: (session: GlobalSessionItem, event: GlobalSessionClickEvent) => void
  onToggleComplete: (session: GlobalSessionItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()

  const previewLine = getGlobalSessionPreviewLine(session, t)
  const worktreeSubLabel = getGlobalSessionWorktreeSubLabel(session)
  const agentLabel = formatAgentTypeLabel(session.agentType)
  const toggleActionLabel = session.isCompleted
    ? t('components.sessions.row.moveToActive', 'Move back to active')
    : t('components.sessions.row.markDone', 'Mark as done')
  const showPreview = Boolean(previewLine) && (!compactMode || session.needsAttention)

  return (
    <div
      {...{ [GLOBAL_SESSION_KEY_ATTRIBUTE]: session.paneKey }}
      data-current={selected ? 'true' : undefined}
      data-worktree-card-surface="true"
      data-worktree-card-active={selected ? 'primary' : undefined}
      data-worktree-card-selected={multiSelected ? 'true' : undefined}
      data-session-completed={session.isCompleted ? 'true' : undefined}
      role="listitem"
      aria-current={selected ? 'true' : undefined}
      onClick={(event) => onSelect(session, event)}
      className={cn(
        'group/session-row relative flex w-full cursor-pointer flex-col gap-0.5 rounded-lg border border-transparent px-1.5 py-1.5 text-left outline-none select-none worktree-sidebar-card-hover',
        session.isCompleted && 'opacity-80 hover:opacity-100'
      )}
    >
      <div className="flex min-w-0 items-start gap-1.5">
        <span
          className={cn(
            'mt-0.5 inline-flex size-4 shrink-0 items-center justify-center',
            session.sleeping && !session.isCompleted && session.status === 'idle' && 'opacity-60'
          )}
        >
          {session.isCompleted ? (
            <Check className="size-3 text-muted-foreground/70" aria-hidden="true" />
          ) : (
            <AgentStateDot state={session.status} size="md" unread={session.unread} />
          )}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-start gap-1.5">
            <button
              type="button"
              {...{ [GLOBAL_SESSION_ROW_BUTTON_ATTRIBUTE]: '' }}
              aria-label={session.title}
              aria-current={selected ? 'true' : undefined}
              onClick={(event) => {
                event.stopPropagation()
                onSelect(session, event)
              }}
              className={cn(
                'block min-w-0 flex-1 cursor-pointer rounded-sm text-left text-[13px] leading-5 outline-none focus-visible:ring-1 focus-visible:ring-ring',
                compactMode ? 'truncate' : 'line-clamp-2 break-words',
                session.isCompleted
                  ? 'font-normal text-muted-foreground'
                  : session.unread
                    ? 'font-semibold text-foreground'
                    : 'font-medium text-foreground'
              )}
            >
              {session.title}
            </button>
            <div className="relative flex shrink-0 items-center justify-end gap-1">
              <SessionRowTime
                timestamp={session.sortAt}
                className="can-hover:transition-opacity can-hover:group-hover/session-row:opacity-0 can-hover:group-focus-within/session-row:opacity-0"
              />
              <Tooltip>
                <span className="inline-flex shrink-0 can-hover:pointer-events-none can-hover:absolute can-hover:right-0 can-hover:opacity-0 can-hover:transition-opacity can-hover:group-hover/session-row:pointer-events-auto can-hover:group-hover/session-row:opacity-100 can-hover:group-focus-within/session-row:pointer-events-auto can-hover:group-focus-within/session-row:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost-muted"
                      size="icon-xs"
                      data-global-session-complete-toggle=""
                      className="size-5 shrink-0"
                      aria-label={toggleActionLabel}
                      onClick={(event) => {
                        event.stopPropagation()
                        onToggleComplete(session)
                      }}
                      onMouseDown={(event) => event.stopPropagation()}
                    >
                      {session.isCompleted ? (
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Check className="size-3.5" aria-hidden="true" />
                      )}
                    </Button>
                  </TooltipTrigger>
                </span>
                <TooltipContent side="top" sideOffset={4}>
                  <span className="flex items-center gap-1.5">
                    <span>{toggleActionLabel}</span>
                    {toggleCompleteShortcut.keys.length > 0 ? (
                      <ShortcutKeyCombo
                        keys={toggleCompleteShortcut.keys}
                        doubleTap={toggleCompleteShortcut.doubleTap}
                        size="compact"
                      />
                    ) : null}
                  </span>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>

          {showPreview ? (
            <div
              className={cn(
                'min-w-0 break-words text-xs leading-4',
                compactMode ? 'truncate' : 'line-clamp-1',
                session.needsAttention && !session.isCompleted
                  ? 'text-agent-question-text'
                  : session.isCompleted
                    ? 'text-muted-foreground/70'
                    : 'text-muted-foreground'
              )}
            >
              {previewLine}
            </div>
          ) : null}

          <div className="flex min-w-0 items-center gap-1.5 pt-0.5 text-2xs text-muted-foreground">
            <span className="inline-flex shrink-0" title={agentLabel}>
              <AgentTypeIcon agentType={session.agentType} size={12} />
            </span>
            {session.isBotSession && session.bot ? (
              <span className="inline-flex min-w-0 shrink-0 items-center gap-1">
                <BotAvatar bot={session.bot} className="size-3.5 rounded-full" />
                <span className="max-w-24 truncate font-medium">{session.bot.name}</span>
              </span>
            ) : session.repo ? (
              <ProjectChip
                repo={session.repo}
                className={worktreeSubLabel || remoteHostLabel ? 'max-w-28' : 'max-w-full'}
              />
            ) : null}
            {worktreeSubLabel ? (
              <span className="min-w-0 truncate" title={worktreeSubLabel}>
                {worktreeSubLabel}
              </span>
            ) : null}
            {remoteHostLabel ? (
              <span className="inline-flex min-w-0 shrink items-center gap-1">
                {worktreeSubLabel || session.repo || session.bot ? (
                  <span className="text-muted-foreground/45" aria-hidden="true">
                    ·
                  </span>
                ) : null}
                <span className="min-w-0 truncate" title={remoteHostLabel}>
                  {remoteHostLabel}
                </span>
              </span>
            ) : null}
            {session.sleeping ? (
              <span
                className="ml-auto inline-flex shrink-0 items-center text-muted-foreground/70"
                title={t('components.sessions.row.sleeping', 'Sleeping')}
              >
                <Moon className="size-2.5" aria-hidden="true" />
              </span>
            ) : null}
            {!session.isCompleted && session.unread ? (
              <span
                className={cn(
                  'inline-flex size-1.5 shrink-0 rounded-full bg-foreground/75',
                  !session.sleeping && 'ml-auto'
                )}
                aria-label={t('activityInbox.rowUnread', 'Unread')}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
})
