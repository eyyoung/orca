// Pure navigation and completion-target builders for Home Global Sessions rows (direct + relayed hosts).
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import type { MobileSessionRouteParams } from '../../session/mobile-session-route'
import type {
  HomeGlobalSessionItem,
  HomeSessionCompletionTarget
} from './home-global-session-types'

export function buildHomeSessionRouteParams(
  item: Pick<
    HomeGlobalSessionItem,
    | 'hostId'
    | 'executionHostId'
    | 'isRelayed'
    | 'worktreeId'
    | 'worktreeDisplayName'
    | 'title'
    | 'paneKey'
  >,
  withPane: boolean
): MobileSessionRouteParams {
  return {
    hostId: item.hostId,
    worktreeId: item.worktreeId,
    name: item.worktreeDisplayName || item.title,
    standalone: true,
    ...(withPane ? { paneKey: item.paneKey } : {}),
    ...(item.isRelayed && item.executionHostId !== LOCAL_EXECUTION_HOST_ID
      ? { executionHost: item.executionHostId }
      : {})
  }
}

export function toHomeSessionCompletionTarget(
  item: Pick<
    HomeGlobalSessionItem,
    'key' | 'paneKey' | 'targetKey' | 'hostId' | 'executionHostId' | 'title' | 'reopenActivityAt'
  >
): HomeSessionCompletionTarget {
  return {
    key: item.key,
    paneKey: item.paneKey,
    targetKey: item.targetKey,
    hostId: item.hostId,
    executionHostId: item.executionHostId,
    title: item.title,
    reopenActivityAt: item.reopenActivityAt
  }
}
