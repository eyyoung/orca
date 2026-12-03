import React from 'react'
import { AlertTriangle, Loader2, X } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useRepoById } from '@/store/repos/use-repository-catalog'
import { ProjectChip } from '@/components/repo/project-chip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { getCreationProgressLabel } from '@/lib/workspace/creation/pending-worktree-creation'

/** Pending worktree/session creation row pinned at the top of GlobalSessionsList until handoff. */
export const GlobalSessionPendingRow = React.memo(function GlobalSessionPendingRow({
  creationId,
  repoId
}: {
  creationId: string
  repoId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  useUiLanguageRevision()
  const entry = useAppStore((s) => s.pendingWorktreeCreations[creationId])
  const active = useAppStore((s) => s.activePendingCreationId === creationId)
  const repo = useRepoById(repoId)

  if (!entry) {
    return null
  }

  const isError = entry.status === 'error'
  const detail = isError
    ? (entry.error ??
      t('auto.components.sidebar.PendingWorktreeRow.creationFailed', 'Creation failed'))
    : getCreationProgressLabel(entry, t)

  return (
    <div
      data-global-session-pending={creationId}
      className={cn(
        'group flex w-full items-center gap-1 rounded-lg border transition-colors',
        active
          ? 'border-worktree-sidebar-ring/35 bg-worktree-sidebar-accent/70 ring-1 ring-worktree-sidebar-ring/30'
          : 'border-transparent hover:bg-worktree-sidebar-accent/60'
      )}
    >
      <button
        type="button"
        onClick={() => {
          const store = useAppStore.getState()
          store.setActivePendingWorktreeCreation(creationId)
          store.updatePendingWorktreeCreation(creationId, { loaderVisible: true })
          store.setActiveView('terminal')
        }}
        className="flex min-w-0 flex-1 items-start gap-1.5 px-1.5 py-1.5 text-left"
      >
        <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center">
          {isError ? (
            <AlertTriangle className="size-3.5 text-destructive" aria-hidden="true" />
          ) : (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden="true" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="block truncate text-[13px] font-medium leading-5 text-foreground">
            {entry.request.displayName || entry.request.name}
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-2xs">
            {repo ? <ProjectChip repo={repo} className="max-w-24" /> : null}
            <span
              className={cn(
                'min-w-0 truncate tabular-nums',
                isError ? 'text-destructive/90' : 'text-muted-foreground'
              )}
            >
              {detail}
            </span>
          </span>
        </span>
      </button>
      <button
        type="button"
        title={t('auto.components.sidebar.PendingWorktreeRow.188f6922a0', 'Cancel')}
        aria-label={t(
          'auto.components.sidebar.PendingWorktreeRow.af21e953d1',
          'Cancel worktree creation'
        )}
        onClick={(event) => {
          event.stopPropagation()
          useAppStore.getState().removePendingWorktreeCreation(creationId)
        }}
        className={cn(
          'mr-1 flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-worktree-sidebar-accent hover:text-foreground focus-visible:opacity-100',
          isError ? 'opacity-100' : 'can-hover:opacity-0 group-hover:opacity-100'
        )}
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  )
})
