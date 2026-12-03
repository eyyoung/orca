import React, { Suspense, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { SidebarHeaderActions } from './sidebar-header-actions'
import { SidebarSectionHeader } from '../SidebarSectionHeader'
import { PROJECTS_SECTION_GROUP_KEY } from '../../../../../shared/sidebar-list/sections/group-keys'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Bell, MessagesSquare } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { selectAppRailVisible } from '@/components/app-rail/app-rail-layout'
import { formatOptionalPrimaryShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useLatchedOpen } from '@/app-shell/root-surfaces/use-latched-open'

const LazyAgentsSidebarIntroPopoverContent = lazyWithRetry(
  () =>
    import('./AgentsSidebarIntroPopoverContent').then((module) => ({
      default: module.AgentsSidebarIntroPopoverContent
    })),
  { reloadKey: 'agents-sidebar-intro-popover-content' }
)

type SidebarHeaderProps = {
  /** Rail on: Activity opens from the rail, so the header has no bell and is titled Activity while it shows. */
  activityInbox?: boolean
  activityBadgeTarget?: React.Ref<HTMLSpanElement>
  /** Receives the activity summary ("Needs You: 3") while the bell's tooltip is open. */
  activityTooltipTarget?: React.Ref<HTMLSpanElement>
  onWorkspaceBoardMenuOpenChange: (open: boolean) => void
  activityOptionsTarget?: React.Ref<HTMLDivElement>
  sessionOptionsTarget?: React.Ref<HTMLDivElement>
  /** Only with Bots present, so the sidebar never folds down to nothing. */
  collapsible?: boolean
  projectsCollapseTarget?: React.Ref<HTMLDivElement>
}

const SidebarHeader = React.memo(function SidebarHeader({
  activityInbox = false,
  activityBadgeTarget,
  activityTooltipTarget,
  onWorkspaceBoardMenuOpenChange,
  activityOptionsTarget,
  sessionOptionsTarget,
  collapsible = false,
  projectsCollapseTarget
}: SidebarHeaderProps) {
  const t = useTranslate()
  // Subscribe this memoized header to locale changes before using translate().
  useTranslation()
  const sidebarBody = useAppStore((s) => s.sidebarBody ?? 'workspaces')
  const preferredSidebarBody = useAppStore((s) => s.preferredSidebarBody ?? 'workspaces')
  const appRailVisible = useAppStore(selectAppRailVisible)
  const keybindings = useAppStore((s) => s.keybindings)
  const groupBy = useAppStore((s) => s.groupBy)
  const setSidebarBody = useAppStore((s) => s.setSidebarBody)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const agentsViewActive = sidebarBody === 'agents'
  const sessionsViewActive = sidebarBody === 'sessions'
  const activityBadgeId = useId()
  const agentsSidebarIntroShown = useAppStore((s) => s.settings?.agentsSidebarIntroShown === true)
  const migratedFromExperimental = useAppStore(
    (s) => s.settings?.agentsSidebarMigratedFromExperimental === true
  )
  const introTitleId = useId()
  const introDescriptionId = useId()
  // Existing users who opted into the former Experimental Agents view get one explanation.
  const introOpen = migratedFromExperimental && !agentsSidebarIntroShown && !activityInbox
  const hasOpenedIntro = useLatchedOpen(introOpen)
  const acknowledgeIntro = React.useCallback(() => {
    void updateSettings?.({ agentsSidebarIntroShown: true })
  }, [updateSettings])
  const projectsCollapsed = useAppStore(
    (s) => collapsible && s.collapsedGroups.has(PROJECTS_SECTION_GROUP_KEY)
  )
  const toggleCollapsedGroup = useAppStore((s) => s.toggleCollapsedGroup)
  const inboxShowing = activityInbox && agentsViewActive
  const sidebarTitle = sessionsViewActive
    ? t('sidebar.sessions.title', 'Sessions')
    : inboxShowing
      ? t('appRail.activity', 'Activity')
      : groupBy === 'repo'
        ? t('dashboard.sidebar.projects', 'Projects')
        : t('dashboard.sidebar.workspaces', 'Workspaces')
  const activityLabel = t(
    agentsViewActive ? 'dashboard.sidebar.closeActivity' : 'dashboard.sidebar.openActivity',
    agentsViewActive ? 'Turn off activity view' : 'View activity'
  )
  const sessionsLabel = t(
    sessionsViewActive ? 'dashboard.sidebar.closeSessions' : 'dashboard.sidebar.openSessions',
    sessionsViewActive ? 'Turn off sessions view' : 'View sessions'
  )
  const sessionsShortcutLabel = formatOptionalPrimaryShortcutLabel(
    'sidebar.sessions.toggle',
    keybindings
  )

  const fold = collapsible
    ? {
        collapsed: projectsCollapsed,
        label: projectsCollapsed
          ? t('sidebar.projectsSection.expand', 'Expand {{title}}', { title: sidebarTitle })
          : t('sidebar.projectsSection.collapse', 'Collapse {{title}}', {
              title: sidebarTitle
            }),
        onToggle: () => toggleCollapsedGroup(PROJECTS_SECTION_GROUP_KEY)
      }
    : undefined

  return (
    <SidebarSectionHeader
      title={sidebarTitle}
      sectionId={
        sessionsViewActive
          ? 'sessions'
          : inboxShowing
            ? 'activity'
            : groupBy === 'repo'
              ? 'projects'
              : 'workspaces'
      }
      reorderable={collapsible}
      fold={fold}
      tourTarget={
        groupBy === 'repo' && !inboxShowing && !sessionsViewActive
          ? 'projects-collapse-all'
          : undefined
      }
      // WorktreeList portals the collapse-all toggle here; it owns the rendered project rows.
      titleAccessory={
        sessionsViewActive ? null : (
          <div
            ref={projectsCollapseTarget}
            className="relative flex shrink-0 items-center empty:hidden"
          />
        )
      }

      actions={
        <>
          {appRailVisible ? null : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  data-sidebar-sessions-toggle=""
                  className={cn(
                    'relative',
                    sessionsViewActive &&
                      'bg-foreground/10 text-foreground hover:bg-foreground/15 dark:hover:bg-foreground/15'
                  )}
                  aria-label={sessionsLabel}
                  aria-pressed={sessionsViewActive}
                  onClick={() => setSidebarBody?.(sessionsViewActive ? 'workspaces' : 'sessions')}
                >
                  <MessagesSquare className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {sessionsLabel}
                {sessionsShortcutLabel ? (
                  <span className="ml-1.5 text-background/60">{sessionsShortcutLabel}</span>
                ) : null}
              </TooltipContent>
            </Tooltip>
          )}
          {activityInbox ? null : (
            <Popover
              open={introOpen}
              onOpenChange={(open) => {
                if (!open) {
                  acknowledgeIntro()
                }
              }}
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex shrink-0">
                    <PopoverAnchor asChild>
                      <Button
                        type="button"
                        variant="ghost-muted"
                        size="icon-xs"
                        className={cn(
                          'relative',
                          agentsViewActive &&
                            'bg-foreground/10 text-foreground hover:bg-foreground/15 dark:hover:bg-foreground/15'
                        )}
                        aria-label={activityLabel}
                        aria-pressed={agentsViewActive}
                        aria-describedby={activityBadgeId}
                        onClick={() =>
                          setSidebarBody?.(agentsViewActive ? preferredSidebarBody : 'agents')
                        }
                      >
                        <Bell className="size-3.5" />
                        <span
                          id={activityBadgeId}
                          ref={activityBadgeTarget}
                          className="pointer-events-none absolute inset-0"
                        />
                      </Button>
                    </PopoverAnchor>
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {activityLabel}
                  <span ref={activityTooltipTarget} className="block empty:hidden" />
                </TooltipContent>
              </Tooltip>
              {hasOpenedIntro ? (
                <Suspense fallback={null}>
                  <LazyAgentsSidebarIntroPopoverContent
                    introTitleId={introTitleId}
                    introDescriptionId={introDescriptionId}
                    onAcknowledge={acknowledgeIntro}
                  />
                </Suspense>
              ) : null}
            </Popover>
          )}
          <SidebarHeaderActions
            onWorkspaceBoardMenuOpenChange={onWorkspaceBoardMenuOpenChange}
            agentsViewActive={agentsViewActive}
            sessionsViewActive={sessionsViewActive}
            inboxShowing={inboxShowing}
            activityOptionsTarget={activityOptionsTarget}
            sessionOptionsTarget={sessionOptionsTarget}
          />
        </>
      }
    />
  )
})

export default SidebarHeader
