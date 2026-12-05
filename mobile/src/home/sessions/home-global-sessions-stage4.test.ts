// Tests Stage 4 Global Sessions routing (direct + relayed), Agents Tab grouping, and Done/Undo/Reopen flows.
import { describe, expect, it } from 'vitest'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { fuseTargetGlobalSessions } from './fuse-home-target-sessions'
import { groupGlobalSessionsForAgentsTab } from './global-sessions-agent-groups'
import {
  homeGlobalSessionKey,
  homeSessionTargetKey,
  type HomeGlobalSessionItem
} from './home-global-session-types'
import { hasLoadedTargetWorktrees } from './home-global-sessions-inputs'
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
import type { HomeSessionTabsFeedSnapshot } from './home-session-tabs-feed'
import { formatMobileSessionMeta } from './home-session-worktree-meta'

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
    worktreeSubLabel: 'worktreeSubLabel' in overrides ? (overrides.worktreeSubLabel ?? null) : null,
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

  it('formats row metadata with project/bot owner across git main, secondary worktree, folder, unindexed, and project-grouped rows', () => {
    const gitMain = makeSession({
      hostId: 'mac-1',
      hostLabel: 'MacBook',
      paneKey: 'p-main',
      title: 'Main task',
      repo: 'orca',
      isMainWorktree: true,
      worktreeSubLabel: null
    })
    expect(formatMobileSessionMeta(gitMain, { showHost: true })).toEqual({
      ownerLabel: 'orca',
      trailingText: 'MacBook',
      fullText: 'orca · MacBook'
    })
    expect(formatMobileSessionMeta(gitMain, { showHost: false })).toEqual({
      ownerLabel: 'orca',
      trailingText: '',
      fullText: 'orca'
    })
    expect(formatMobileSessionMeta(gitMain, { showProject: false, showHost: false })).toEqual({
      ownerLabel: null,
      trailingText: '',
      fullText: ''
    })

    const gitSecondary = makeSession({
      hostId: 'mac-1',
      hostLabel: 'MacBook',
      paneKey: 'p-wt',
      title: 'Feature task',
      repo: 'orca',
      worktreeDisplayName: 'inspect-sidebar-session',
      isMainWorktree: false,
      worktreeSubLabel: 'inspect-sidebar-session'
    })
    expect(formatMobileSessionMeta(gitSecondary, { showHost: true })).toEqual({
      ownerLabel: 'orca',
      trailingText: 'inspect-sidebar-session · MacBook',
      fullText: 'orca · inspect-sidebar-session · MacBook'
    })
    expect(formatMobileSessionMeta(gitSecondary, { showHost: false })).toEqual({
      ownerLabel: 'orca',
      trailingText: 'inspect-sidebar-session',
      fullText: 'orca · inspect-sidebar-session'
    })
    expect(formatMobileSessionMeta(gitSecondary, { showProject: false, showHost: false })).toEqual({
      ownerLabel: null,
      trailingText: 'inspect-sidebar-session',
      fullText: 'inspect-sidebar-session'
    })

    const folderSameName = makeSession({
      hostId: 'mac-1',
      hostLabel: 'MacBook',
      paneKey: 'p-folder-same',
      title: 'Docs chat',
      repo: 'Docs',
      worktreeDisplayName: 'Docs',
      isMainWorktree: false,
      isFolderWorkspace: true,
      worktreeSubLabel: null
    })
    expect(formatMobileSessionMeta(folderSameName, { showHost: true })).toEqual({
      ownerLabel: 'Docs',
      trailingText: 'MacBook',
      fullText: 'Docs · MacBook'
    })

    const folderDiffName = makeSession({
      hostId: 'mac-1',
      hostLabel: 'MacBook',
      paneKey: 'p-folder-diff',
      title: 'Notes chat',
      repo: 'Docs',
      worktreeDisplayName: 'notes',
      isMainWorktree: false,
      isFolderWorkspace: true,
      worktreeSubLabel: 'notes'
    })
    expect(formatMobileSessionMeta(folderDiffName, { showHost: true })).toEqual({
      ownerLabel: 'Docs',
      trailingText: 'notes · MacBook',
      fullText: 'Docs · notes · MacBook'
    })

    const unindexedPath = makeSession({
      hostId: 'mac-1',
      hostLabel: 'MacBook',
      paneKey: 'p-unindexed',
      title: 'Orphan chat',
      repo: '',
      worktreeDisplayName: 'my-repo',
      isMainWorktree: false,
      worktreeSubLabel: 'my-repo'
    })
    expect(formatMobileSessionMeta(unindexedPath, { showHost: true })).toEqual({
      ownerLabel: null,
      trailingText: 'my-repo · MacBook',
      fullText: 'my-repo · MacBook'
    })

    const botSession = makeSession({
      hostId: 'mac-1',
      hostLabel: 'MacBook',
      paneKey: 'p-bot',
      title: 'Bot thread',
      repo: 'orca',
      isBotSession: true,
      bot: { id: 'b-1', name: 'Ops Bot', avatar: null },
      worktreeSubLabel: 'ops-bot'
    })
    // Normalizes and deduplicates sub-label matching owner label.
    expect(formatMobileSessionMeta(botSession, { showHost: true })).toEqual({
      ownerLabel: 'Ops Bot',
      trailingText: 'MacBook',
      fullText: 'Ops Bot · MacBook'
    })
    const botChildWorktree = makeSession({
      ...botSession,
      paneKey: 'p-bot-wt',
      worktreeSubLabel: 'bot-fix'
    })
    expect(formatMobileSessionMeta(botChildWorktree, { showHost: true })).toEqual({
      ownerLabel: 'Ops Bot',
      trailingText: 'bot-fix · MacBook',
      fullText: 'Ops Bot · bot-fix · MacBook'
    })
  })

  it('joins worktree metadata via identity key, priorWorktreeIds, archived rows, basename fallback, and guards cache persistence', () => {
    const localHost: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
    const hostTarget = {
      targetKey: homeSessionTargetKey('host-join', localHost),
      hostId: 'host-join',
      executionHostId: localHost,
      hostLabel: 'Workstation',
      isRelayed: false,
      connected: true
    }
    const makeWorktree = (overrides: Partial<Worktree> = {}): Worktree => ({
      worktreeId: 'wt-1',
      repoId: 'repo-1',
      repo: 'orca',
      branch: 'main',
      displayName: 'orca',
      path: '/repo/orca',
      liveTerminalCount: 1,
      hasAttachedPty: true,
      unread: false,
      isPinned: false,
      linkedPR: null,
      isMainWorktree: true,
      isArchived: false,
      agents: [],
      ...overrides
    })
    const makeAgentRow = (
      overrides: Partial<RuntimeWorktreeAgentRow> = {}
    ): RuntimeWorktreeAgentRow => ({
      paneKey: 'tab-1:11111111-1111-4111-8111-111111111111',
      parentPaneKey: null,
      state: 'done',
      agentType: 'claude',
      prompt: 'Task',
      taskTitle: null,
      displayName: null,
      lastAssistantMessage: 'Done',
      toolName: null,
      toolInput: null,
      interrupted: false,
      stateStartedAt: 5_000,
      updatedAt: 5_000,
      ...overrides
    })
    const chatSnap = (worktree: string, id: string, sessionId: string) =>
      [
        worktree,
        {
          worktree,
          snapshotVersion: 1,
          activeTabId: id,
          tabs: [
            {
              type: 'agent-session' as const,
              id,
              title: sessionId,
              sessionId,
              agent: 'claude' as const,
              isActive: true
            }
          ]
        }
      ] as const

    const nfdPath = '/Users/dev/cafe\u0301-app'
    const nfcPath = '/Users/dev/caf\u00e9-app'
    const tabsSnapshot: HomeSessionTabsFeedSnapshot = {
      ready: true,
      authoritative: false,
      unavailable: false,
      connectionEpoch: '1:2000',
      snapshotsByWorktree: new Map([
        chatSnap('repo-win::c:/users/dev/orca/', 't-win', 'sess-win'),
        chatSnap(`repo-mac::${nfdPath}`, 't-mac', 'sess-mac'),
        chatSnap('repo-1::/repos/orca-old-wt', 't-prior', 'sess-prior'),
        chatSnap('repo-1::/repos/orca-archived', 't-arch', 'sess-arch'),
        chatSnap('repo-missing::/home/young/projects/unindexed-repo', 't-miss', 'sess-miss-path'),
        chatSnap('global-floating-terminal', 't-float', 'sess-float')
      ])
    }

    const worktrees: Worktree[] = [
      makeWorktree({
        worktreeId: 'repo-win::C:\\Users\\Dev\\Orca',
        repo: 'orca-win',
        displayName: 'orca-win',
        branch: 'main',
        isMainWorktree: true
      }),
      makeWorktree({
        worktreeId: `repo-mac::${nfcPath}`,
        repo: 'cafe-app',
        displayName: 'feat-ui',
        branch: 'feat/ui',
        isMainWorktree: false
      }),
      makeWorktree({
        worktreeId: 'repo-1::/repos/orca-renamed-wt',
        priorWorktreeIds: ['repo-1::/repos/orca-old-wt'],
        repo: 'orca',
        displayName: 'orca-renamed-wt',
        branch: 'feat/rename',
        isMainWorktree: false
      }),
      makeWorktree({
        worktreeId: 'repo-1::/repos/orca-archived',
        repo: 'orca-legacy',
        displayName: 'old-branch',
        branch: 'old/branch',
        isMainWorktree: false,
        isArchived: true,
        agents: [
          makeAgentRow({ paneKey: 'archived-fallback-tab:11111111-1111-4111-8111-111111111111' })
        ]
      })
    ]

    const fused = fuseTargetGlobalSessions({
      target: hostTarget,
      tabsSnapshot,
      structuredStatusBySessionId: new Map(),
      worktrees,
      getCompletedAt: () => undefined,
      now: 10_000
    })

    const bySession = new Map(fused.map((item) => [item.sessionId, item]))
    // Archived worktree agents must not emit fallback rows.
    expect(fused.some((item) => item.paneKey.startsWith('archived-fallback-tab:'))).toBe(false)
    expect(bySession.get('sess-win')).toMatchObject({
      repo: 'orca-win',
      isMainWorktree: true,
      worktreeSubLabel: null
    })
    expect(bySession.get('sess-mac')).toMatchObject({
      repo: 'cafe-app',
      worktreeDisplayName: 'feat-ui',
      worktreeSubLabel: 'feat-ui'
    })
    expect(bySession.get('sess-prior')).toMatchObject({
      repo: 'orca',
      worktreeDisplayName: 'orca-renamed-wt',
      worktreeSubLabel: 'orca-renamed-wt'
    })
    expect(bySession.get('sess-arch')).toMatchObject({
      repo: 'orca-legacy',
      worktreeDisplayName: 'old-branch',
      worktreeSubLabel: 'old-branch'
    })
    expect(bySession.get('sess-miss-path')).toMatchObject({
      repo: '',
      worktreeDisplayName: 'unindexed-repo',
      worktreeSubLabel: 'unindexed-repo'
    })
    expect(bySession.get('sess-float')).toMatchObject({
      repo: '',
      worktreeDisplayName: '',
      worktreeSubLabel: 'Workspace'
    })

    const directTarget = {
      targetKey: homeSessionTargetKey('host-1', localHost),
      hostId: 'host-1',
      isRelayed: false
    }
    const relayedTarget = {
      targetKey: homeSessionTargetKey('host-1', 'runtime:wsl2'),
      hostId: 'host-1',
      isRelayed: true
    }
    expect(
      hasLoadedTargetWorktrees({
        target: directTarget,
        worktreeInfo: {},
        relayedWorktreesByTargetKey: new Map()
      })
    ).toBe(false)
    expect(
      hasLoadedTargetWorktrees({
        target: directTarget,
        worktreeInfo: {
          'host-1': { hostId: 'host-1', totalWorktrees: 0, activeCount: 0, rows: [] }
        },
        relayedWorktreesByTargetKey: new Map()
      })
    ).toBe(true)
    expect(
      hasLoadedTargetWorktrees({
        target: relayedTarget,
        worktreeInfo: {},
        relayedWorktreesByTargetKey: new Map()
      })
    ).toBe(false)
    expect(
      hasLoadedTargetWorktrees({
        target: relayedTarget,
        worktreeInfo: {},
        relayedWorktreesByTargetKey: new Map([[relayedTarget.targetKey, []]])
      })
    ).toBe(true)
  })
})
