import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { GlobalSessionItem } from '@/components/sessions/projection/global-session-types'

export type ConcurrentCheckoutSessionCounts = {
  activeCount: number
  workingCount: number
}

export function countConcurrentActiveSessionsInWorkspace(
  sessions: readonly Pick<
    GlobalSessionItem,
    | 'worktreeId'
    | 'executionHostId'
    | 'isCompleted'
    | 'isChildAgent'
    | 'isBotSession'
    | 'status'
    | 'liveState'
  >[],
  targetWorktreeId: string | null,
  targetExecutionHostId?: ExecutionHostId | null
): ConcurrentCheckoutSessionCounts {
  if (!targetWorktreeId) {
    return { activeCount: 0, workingCount: 0 }
  }
  let activeCount = 0
  let workingCount = 0
  for (const session of sessions) {
    if (
      session.isCompleted ||
      session.isChildAgent ||
      session.isBotSession ||
      session.worktreeId !== targetWorktreeId
    ) {
      continue
    }
    if (targetExecutionHostId) {
      const sessionHostId = session.executionHostId ?? LOCAL_EXECUTION_HOST_ID
      if (sessionHostId !== targetExecutionHostId) {
        continue
      }
    }
    activeCount += 1
    if (session.status === 'working' || session.liveState === 'working') {
      workingCount += 1
    }
  }
  return { activeCount, workingCount }
}
