import { ArchiveRestore, LoaderCircle } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'

export function SessionLoadingState({
  showLabel = true
}: {
  showLabel?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="px-3 py-3" aria-busy="true">
      {showLabel ? (
        <div className="mb-3 flex items-center gap-2 text-[11px] text-muted-foreground">
          <LoaderCircle className="size-3.5 shrink-0 animate-spin" />
          <span>
            {t(
              'auto.components.right.sidebar.AiVaultPanelControls.scanningSessions',
              'Scanning sessions'
            )}
          </span>
        </div>
      ) : null}
      <div className="space-y-3">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="flex items-start gap-2">
            <div className="mt-1 size-4 rounded-full bg-sidebar-accent" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="h-3 w-4/5 rounded-sm bg-sidebar-accent" />
              <div className="h-2.5 w-3/5 rounded-sm bg-sidebar-accent/75" />
              <div className="h-2.5 w-2/5 rounded-sm bg-sidebar-accent/60" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  description
}: {
  title: string
  description?: string
}): React.JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center px-4 text-center text-muted-foreground">
      <ArchiveRestore className="mb-3 size-7 opacity-50" />
      <p className="text-sm font-medium">{title}</p>
      {description ? <p className="mt-1.5 max-w-60 text-xs">{description}</p> : null}
    </div>
  )
}

export function AiVaultSessionListStatus({
  loading,
  scopePending,
  scanProgressShown,
  sessionsCount,
  filteredSessionsCount,
  hiddenBySubagentFilter,
  noAgentsSelected,
  error
}: {
  loading: boolean
  scopePending: boolean
  scanProgressShown: boolean
  sessionsCount: number
  filteredSessionsCount: number
  hiddenBySubagentFilter: boolean
  noAgentsSelected: boolean
  error: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  if (
    (loading && sessionsCount === 0) ||
    (scopePending && filteredSessionsCount === 0 && !noAgentsSelected)
  ) {
    return <SessionLoadingState showLabel={!scanProgressShown} />
  }
  if (!loading && sessionsCount === 0 && !error) {
    return (
      <EmptyState
        title={t(
          'auto.components.right.sidebar.AiVaultPanel.noAgentSessionsFound',
          'No agent sessions found'
        )}
      />
    )
  }
  if (sessionsCount > 0 && filteredSessionsCount === 0 && (!scopePending || noAgentsSelected)) {
    return (
      <EmptyState
        title={
          noAgentsSelected
            ? t('auto.components.right.sidebar.AiVaultPanel.noAgentsSelected', 'No agents selected')
            : t(
                'auto.components.right.sidebar.AiVaultPanel.noSessionsMatchFilters',
                'No sessions match the current filters'
              )
        }
        description={
          !noAgentsSelected && hiddenBySubagentFilter
            ? t(
                'auto.components.right.sidebar.AiVaultPanel.hiddenSubagentsHint',
                'Subagents, workers, and bot background runs are hidden. Enable "Show subagents & workers" in View options to see them.'
              )
            : undefined
        }
      />
    )
  }
  return null
}
