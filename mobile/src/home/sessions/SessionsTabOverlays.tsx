import type { ReactNode } from 'react'
import type { TransientToastAction } from '../../components/feedback/toast-content'
import { TransientToast } from '../../components/feedback/TransientToast'
import type { useOpenMobileSession } from '../../session/use-open-mobile-session'
import type { MobileHomeData } from '../use-mobile-home-data'
import { ProjectQuickActionSheet } from './ProjectQuickActionSheet'
import {
  SessionsNewWorktreeModal,
  type SessionsNewWorktreeRequest
} from './SessionsNewWorktreeModal'
import type {
  AggregatedProjectGroup,
  AggregatedProjectInstance,
  SessionsHostFilter
} from './sessions-grouping-types'

export function SessionsTabOverlays(
  props: Readonly<{
    data: MobileHomeData
    newGroupSheets: ReactNode
    quickActionProject: AggregatedProjectGroup | null
    hostFilter: SessionsHostFilter
    lastHostByProject: Readonly<Record<string, string>>
    newWorktreeRequest: SessionsNewWorktreeRequest | null
    openMobileSession: ReturnType<typeof useOpenMobileSession>
    bottomCovered: number
    toastMessage: string | null
    toastAction: TransientToastAction | null
    onCloseQuickAction: () => void
    onRememberHost: (mergeKey: string, targetKey: string) => void
    onNavigateSession: (
      instance: AggregatedProjectInstance,
      worktreeId: string,
      displayName: string,
      paneKey?: string,
      fallbackToast?: boolean
    ) => void
    onOpenNewWorktree: (instance: AggregatedProjectInstance) => void
    onCloseNewWorktree: () => void
  }>
) {
  const {
    data,
    newGroupSheets,
    quickActionProject,
    hostFilter,
    lastHostByProject,
    newWorktreeRequest,
    openMobileSession,
    bottomCovered,
    toastMessage,
    toastAction,
    onCloseQuickAction,
    onRememberHost,
    onNavigateSession,
    onOpenNewWorktree,
    onCloseNewWorktree
  } = props

  return (
    <>
      {newGroupSheets}

      <ProjectQuickActionSheet
        project={quickActionProject}
        hostFilter={hostFilter}
        lastHostByProject={lastHostByProject}
        worktreeInfo={data.worktreeInfo}
        allClients={data.allClients}
        onClose={onCloseQuickAction}
        onRememberHost={onRememberHost}
        onNavigateSession={onNavigateSession}
        onOpenNewWorktree={onOpenNewWorktree}
      />

      <SessionsNewWorktreeModal
        request={newWorktreeRequest}
        allClients={data.allClients}
        worktreeInfo={data.worktreeInfo}
        relayedPicks={data.relayedPicks}
        router={data.router}
        openMobileSession={openMobileSession}
        onClose={onCloseNewWorktree}
      />

      <TransientToast bottomInset={bottomCovered} message={toastMessage} action={toastAction} />
    </>
  )
}
