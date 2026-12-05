// Tests Stage 4 Global Sessions routing (direct + relayed), Agents Tab grouping, and Done/Undo/Reopen flows.
import { describe, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { groupGlobalSessionsForAgentsTab } from './global-sessions-agent-groups'
import {
  homeGlobalSessionKey,
  homeSessionTargetKey,
  type HomeGlobalSessionItem
} from './home-global-session-types'
import {
  applyHeldSessionOrder,
  buildHomeSessionUndoRestore,
  mergeHomeSessionUndoBatch,
  planHomeSessionsCompleted
} from './home-session-completion-plan'
import {
  buildHomeSessionRouteParams,
  toHomeSessionCompletionTarget
} from './home-session-navigation'

function makeSession(
  overrides: Partial<HomeGlobalSessionItem> & {
    hostId: string
    paneKey: string
    title: string
  }
): HomeGlobalSessionItem {
  const executionHostId = overrides.executionHostId ?? LOCAL_EXECUTION_HOST_ID
  const targetKey = overrides.targetKey ?? homeSessionTargetKey(overrides.hostId, executionHostId)
  const key = overrides.key ?? homeGlobalSessionKey(targetKey, overrides.paneKey)
  return {
    key,
    targetKey,
    paneKey: overrides.paneKey,
    hostId: overrides.hostId,
    executionHostId,
    hostLabel: overrides.hostLabel ?? 'MacBook',
    isRelayed: overrides.isRelayed ?? executionHostId !== LOCAL_EXECUTION_HOST_ID,
    kind: overrides.kind ?? 'agent-session',
    sessionId: overrides.sessionId ?? 'sess-1',
    tabId: overrides.tabId ?? 'tab-1',
    leafId: overrides.leafId ?? null,
    worktreeId: overrides.worktreeId ?? 'wt-main',
    worktreeDisplayName: overrides.worktreeDisplayName ?? 'orca',
    repo: overrides.repo ?? 'orca',
    branch: overrides.branch ?? 'main',
    isMainWorktree: overrides.isMainWorktree ?? true,
    isFolderWorkspace: overrides.isFolderWorkspace ?? false,
    worktreeSubLabel: overrides.worktreeSubLabel ?? 'orca · main',
    agentType: overrides.agentType ?? 'claude',
    title: overrides.title,
    preview: overrides.preview ?? 'Working on task',
    forked: overrides.forked ?? false,
    status: overrides.status ?? 'working',
    needsAttention: overrides.needsAttention ?? false,
    unread: overrides.unread ?? false,
    sleeping: overrides.sleeping ?? false,
    isChildAgent: overrides.isChildAgent ?? false,
    isBotSession: overrides.isBotSession ?? false,
    bot: overrides.bot ?? null,
    parentPaneKey: overrides.parentPaneKey ?? null,
    createdAt: overrides.createdAt ?? 1000,
    sortAt: overrides.sortAt ?? 5000,
    reopenActivityAt: overrides.reopenActivityAt ?? 5000,
    completedAt: overrides.completedAt ?? null,
    isCompleted: overrides.isCompleted ?? false,
    stale: overrides.stale ?? false,
    offline: overrides.offline ?? false
  }
}

describe('Stage 4 Global Sessions navigation, Agents Tab grouping, and Done/Undo', () => {
  it('routes direct and relayed sessions with accurate executionHost and standalone params', () => {
    const direct = makeSession({
      hostId: 'mac-1',
      paneKey: 'structured-agent-session-s1:leaf',
      title: 'Fix auth',
      worktreeId: 'wt-1',
      worktreeDisplayName: 'auth-fix'
    })
    const relayed = makeSession({
      hostId: 'mac-1',
      executionHostId: 'runtime:wsl2',
      isRelayed: true,
      paneKey: 'tab-9:leaf-9',
      title: 'Linux build',
      worktreeId: 'wt-wsl',
      worktreeDisplayName: 'orca-linux'
    })

    expect(buildHomeSessionRouteParams(direct, true)).toEqual({
      hostId: 'mac-1',
      worktreeId: 'wt-1',
      name: 'auth-fix',
      standalone: true,
      paneKey: 'structured-agent-session-s1:leaf'
    })

    expect(buildHomeSessionRouteParams(relayed, true)).toEqual({
      hostId: 'mac-1',
      executionHost: 'runtime:wsl2',
      worktreeId: 'wt-wsl',
      name: 'orca-linux',
      standalone: true,
      paneKey: 'tab-9:leaf-9'
    })
    expect(buildHomeSessionRouteParams(relayed, false)).toEqual({
      hostId: 'mac-1',
      executionHost: 'runtime:wsl2',
      worktreeId: 'wt-wsl',
      name: 'orca-linux',
      standalone: true
    })
  })

  it('groups unified cross-host + relayed sessions across Group-By modes and separates Completed', () => {
    const items = [
      makeSession({
        hostId: 'mac-1',
        paneKey: 'p-ask',
        title: 'Approve migration',
        status: 'permission',
        needsAttention: true,
        sortAt: 9000
      }),
      makeSession({
        hostId: 'mac-1',
        executionHostId: 'runtime:wsl2',
        hostLabel: 'WSL2',
        paneKey: 'p-wsl',
        title: 'Compile kernel',
        status: 'working',
        sortAt: 8000,
        agentType: 'codex'
      }),
      makeSession({
        hostId: 'mac-1',
        paneKey: 'p-idle',
        title: 'Idle terminal',
        status: 'idle',
        sortAt: 7000
      }),
      makeSession({
        hostId: 'mac-1',
        paneKey: 'p-worker-quiet',
        title: 'Quiet worker',
        status: 'working',
        isChildAgent: true,
        sortAt: 6000
      }),
      makeSession({
        hostId: 'mac-1',
        paneKey: 'p-worker-failed',
        title: 'Failed worker',
        status: 'failed',
        isChildAgent: true,
        sortAt: 6500
      }),
      makeSession({
        hostId: 'mac-1',
        paneKey: 'p-bot',
        title: 'Bot chat',
        isBotSession: true,
        sortAt: 9500
      }),
      makeSession({
        hostId: 'mac-1',
        paneKey: 'p-done',
        title: 'Completed task',
        status: 'done',
        completedAt: 7500,
        isCompleted: true,
        sortAt: 5000
      })
    ]

    const byStatus = groupGlobalSessionsForAgentsTab({
      allSessions: items,
      view: { groupBy: 'status', showWorkers: false, unreadOnly: false },
      hostFilter: null,
      query: '',
      multiHost: true
    })

    expect(byStatus.sections.map((s) => s.kind)).toEqual(['needs-you', 'failed', 'working'])
    expect(byStatus.sections[0]?.rows.map((r) => r.paneKey)).toEqual(['p-ask'])
    expect(byStatus.sections[1]?.rows.map((r) => r.paneKey)).toEqual(['p-worker-failed'])
    expect(byStatus.sections[2]?.rows.map((r) => r.paneKey)).toEqual(['p-wsl'])
    expect(byStatus.sections[2]?.idleRows?.map((r) => r.paneKey)).toEqual(['p-idle'])
    expect(byStatus.completedSessions.map((r) => r.paneKey)).toEqual(['p-done'])

    const byDesktop = groupGlobalSessionsForAgentsTab({
      allSessions: items,
      view: { groupBy: 'desktop', showWorkers: true, unreadOnly: false },
      hostFilter: null,
      query: '',
      multiHost: true
    })
    expect(byDesktop.sections.map((s) => s.title)).toEqual(['MacBook', 'WSL2'])
  })

  it('marks done, merges 5s Undo batch, restores idempotently, and holds order while locked', () => {
    const s1 = makeSession({
      hostId: 'mac-1',
      paneKey: 'p1',
      title: 'Session 1',
      sortAt: 5000,
      reopenActivityAt: 5000
    })
    const s2 = makeSession({
      hostId: 'mac-1',
      paneKey: 'p2',
      title: 'Session 2',
      sortAt: 4000,
      reopenActivityAt: 4000
    })

    const held = applyHeldSessionOrder(
      [s1.key, s2.key],
      [
        { ...s2, sortAt: 9000 },
        { ...s1, sortAt: 5000 }
      ],
      true
    )
    expect(held.orderedSessions.map((item) => item.paneKey)).toEqual(['p1', 'p2'])

    const plan = planHomeSessionsCompleted(
      [toHomeSessionCompletionTarget(s1)],
      () => undefined,
      10_000
    )
    expect(plan.targets).toHaveLength(1)
    expect(plan.stampedAtByKey[s1.key]).toBe(10_000)

    const batch = mergeHomeSessionUndoBatch(null, plan, 10_000)
    expect(batch.expiresAt).toBe(15_000)

    const restored = buildHomeSessionUndoRestore(batch, () => 10_000)
    expect(restored).toHaveLength(1)
    expect(restored[0]?.restoreAt).toBeNull()
  })
})
