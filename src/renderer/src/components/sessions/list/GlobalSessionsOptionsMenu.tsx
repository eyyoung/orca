import React from 'react'
import { ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { OptionsFilterCountBadge } from '@/components/sidebar/worktree-list/controls/options-filter-count-badge'
import { useTranslate } from '@/i18n/use-translate'

export function GlobalSessionsOptionsMenu({
  showSearch,
  onShowSearchChange,
  compactMode,
  onCompactModeChange,
  showChildAgents,
  onShowChildAgentsChange,
  showBotSessions,
  onShowBotSessionsChange,
  completedCount,
  completedCollapsed,
  onToggleCompletedCollapsed,
  activeFilterCount = 0
}: {
  showSearch: boolean
  onShowSearchChange: (show: boolean) => void
  compactMode: boolean
  onCompactModeChange: (compact: boolean) => void
  showChildAgents: boolean
  onShowChildAgentsChange: (show: boolean) => void
  showBotSessions: boolean
  onShowBotSessionsChange: (show: boolean) => void
  completedCount: number
  completedCollapsed: boolean
  onToggleCompletedCollapsed: () => void
  activeFilterCount?: number
}): React.JSX.Element {
  const t = useTranslate()
  const skipCloseAutoFocusRef = React.useRef(false)
  const label = t('components.sessions.options.label', 'Session options')

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              className="relative"
              aria-label={label}
            >
              <SlidersHorizontal className="size-3.5" strokeWidth={2.25} />
              <OptionsFilterCountBadge count={activeFilterCount} />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {label}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        side="right"
        align="start"
        sideOffset={8}
        className="w-60"
        onCloseAutoFocus={(event) => {
          if (skipCloseAutoFocusRef.current) {
            event.preventDefault()
            skipCloseAutoFocusRef.current = false
          }
        }}
      >
        <DropdownMenuLabel>
          {t('auto.components.activity.ActivityPrototypePage.viewSection', 'View')}
        </DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={showSearch}
          onCheckedChange={(checked) => {
            const show = checked === true
            skipCloseAutoFocusRef.current = show
            onShowSearchChange(show)
          }}
        >
          {t('auto.components.activity.ActivityPrototypePage.showSearch', 'Show search')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={compactMode}
          onCheckedChange={(checked) => onCompactModeChange(checked === true)}
          onSelect={(event) => event.preventDefault()}
        >
          {t('auto.components.activity.ActivityPrototypePage.f70e4bec47', 'Compact mode')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>
          {t('components.sessions.options.sessionsSection', 'Sessions')}
        </DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={showChildAgents}
          onCheckedChange={(checked) => onShowChildAgentsChange(checked === true)}
          onSelect={(event) => event.preventDefault()}
        >
          {t('components.sessions.options.showWorkerSubSessions', 'Show worker sub-sessions')}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={showBotSessions}
          onCheckedChange={(checked) => onShowBotSessionsChange(checked === true)}
          onSelect={(event) => event.preventDefault()}
        >
          {t('components.sessions.options.showBotSessions', 'Show bot sessions')}
        </DropdownMenuCheckboxItem>
        {completedCount > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onToggleCompletedCollapsed}>
              {completedCollapsed ? (
                <ChevronRight className="size-3.5 text-muted-foreground" />
              ) : (
                <ChevronDown className="size-3.5 text-muted-foreground" />
              )}
              <span>
                {completedCollapsed
                  ? t('components.sessions.options.expandCompleted', 'Expand completed')
                  : t('components.sessions.options.collapseCompleted', 'Collapse completed')}
              </span>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
