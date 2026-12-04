import { describe, expect, it } from 'vitest'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import { BotSchema, type Bot } from '../../../../../shared/bot-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type {
  TerminalLayoutSnapshot,
  TerminalTab
} from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import { createUIStore } from '@/store/slices/ui/ui-slice-test-harness'
import {
  buildSessionCompletionUndoPatch,
  mergeSessionCompletionUndoBatch,
  planMarkSessionsCompleted
} from '../actions/session-completion-actions'
import {
  buildGlobalSessions,
  computeReopenActivityAt,
  computeSessionSortAt,
  isSessionCompleted
} from './build-global-sessions'
import type { BuildGlobalSessionsArgs } from './global-session-types'

const LEAF_A = '11111111-1111-4111-8111-111111111111'
const LEAF_B = '22222222-2222-4222-8222-222222222222'
const LEAF_C = '33333333-3333-4333-8333-333333333333'

const REPO: Repo = {
  id: 'repo-1',
  path: '/tmp/repo-1',
  displayName: 'Orca',
  badgeColor: '#3b82f6',
  addedAt: 1
}

const WORKTREE: Worktree = {
  id: 'repo-1::/tmp/repo-1',
  repoId: 'repo-1',
  path: '/tmp/repo-1',
  head: 'abc123',
  branch: 'main',
  isBare: false,
  isMainWorktree: true,
  displayName: 'main',
  comment: '',
  linkedIssue: null,
  linkedLinearIssue: null,
  linkedPR: null,
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  lastActivityAt: 1000
}

function makeChatTab(sessionId: string, overrides: Partial<Tab> = {}): Tab {
  return {
    id: `tab-${sessionId}`,
    entityId: sessionId,
    groupId: 'group-1',
    worktreeId: WORKTREE.id,
    contentType: 'agent-session',
    label: `Chat ${sessionId}`,
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1_000,
    agentSessionAgent: 'claude',
    ...overrides
  }
}

function makeTerminalTab(id: string, overrides: Partial<TerminalTab> = {}): TerminalTab {
  return {
    id,
    ptyId: `pty-${id}`,
    worktreeId: WORKTREE.id,
    title: `Terminal ${id}`,
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 1_000,
    ...overrides
  }
}

function makeLayout(leafId: string): TerminalLayoutSnapshot {
  return {
    root: { type: 'leaf', leafId },
    activeLeafId: leafId,
    expandedLeafId: null
  }
}

function makeEntry(paneKey: string, overrides: Partial<AgentStatusEntry> = {}): AgentStatusEntry {
  return {
    state: 'done',
    prompt: 'Fix sidebar sorting',
    updatedAt: 2_000,
    stateStartedAt: 2_000,
    paneKey,
    agentType: 'claude',
    stateHistory: [],
    ...overrides
  }
}

function baseArgs(overrides: Partial<BuildGlobalSessionsArgs> = {}): BuildGlobalSessionsArgs {
  return {
    agentStatusByPaneKey: new Map(),
    tabsByWorktree: {},
    terminalLayoutsByTabId: {},
    unifiedTabsByWorktree: {},
    repos: [REPO],
    repoMap: new Map([[REPO.id, REPO]]),
    worktreeMap: new Map([[WORKTREE.id, WORKTREE]]),
    now: 50_000,
    ...overrides
  }
}

describe('buildGlobalSessions aggregation invariants', () => {
  it('includes empty Native Chat tabs with no status and with sessionBoundary=true as idle', () => {
    const emptyKey = chatPaneKey('empty-no-status')
    const boundaryKey = chatPaneKey('empty-boundary')
    const result = buildGlobalSessions(
      baseArgs({
        unifiedTabsByWorktree: {
          [WORKTREE.id]: [
            makeChatTab('empty-no-status', { createdAt: 1_500 }),
            makeChatTab('empty-boundary', { createdAt: 1_800 })
          ]
        },
        agentStatusByPaneKey: new Map([
          [
            boundaryKey,
            makeEntry(boundaryKey, {
              state: 'done',
              sessionBoundary: true,
              prompt: '',
              stateStartedAt: 1_800,
              updatedAt: 1_800
            })
          ]
        ])
      })
    )

    expect(result.activeSessions.map((s) => s.paneKey)).toEqual([boundaryKey, emptyKey])
    expect(result.activeSessions.every((s) => s.status === 'idle' && !s.unread)).toBe(true)
    expect(result.completedSessions).toEqual([])
  })

  it('includes unhooked launchAgent TUI tabs, deduplicates once hooks arrive, and excludes plain shells and closed tabs', () => {
    const launchPaneKey = makePaneKey('term-launch', LEAF_A)
    const hookedPaneKey = makePaneKey('term-hooked', LEAF_B)
    const closedChatKey = chatPaneKey('closed-chat')
    const closedTermKey = makePaneKey('term-closed', LEAF_C)

    const result = buildGlobalSessions(
      baseArgs({
        tabsByWorktree: {
          [WORKTREE.id]: [
            makeTerminalTab('term-launch', { launchAgent: 'codex', createdAt: 3_000 }),
            makeTerminalTab('term-hooked', { launchAgent: 'claude', createdAt: 2_000 }),
            makeTerminalTab('term-shell', { createdAt: 4_000 })
          ]
        },
        terminalLayoutsByTabId: {
          'term-launch': makeLayout(LEAF_A),
          'term-hooked': makeLayout(LEAF_B),
          'term-shell': makeLayout(LEAF_C)
        },
        agentStatusByPaneKey: new Map([
          [
            hookedPaneKey,
            makeEntry(hookedPaneKey, {
              state: 'working',
              stateStartedAt: 2_500,
              turnStartedAt: 2_500,
              updatedAt: 2_500
            })
          ],
          [closedChatKey, makeEntry(closedChatKey, { state: 'done', stateStartedAt: 9_000 })],
          [closedTermKey, makeEntry(closedTermKey, { state: 'done', stateStartedAt: 9_000 })]
        ])
      })
    )

    expect(result.activeSessions.map((s) => s.paneKey)).toEqual([launchPaneKey, hookedPaneKey])
    expect(result.activeSessions[0]).toMatchObject({
      kind: 'terminal',
      agentType: 'codex',
      status: 'idle'
    })
    expect(result.activeSessions[1]).toMatchObject({
      kind: 'terminal',
      agentType: 'claude',
      status: 'working'
    })
  })

  it('keeps sessions visible regardless of activityClearedAtByPaneKey cutoffs', () => {
    const chatKey = chatPaneKey('cleared-in-inbox')
    const result = buildGlobalSessions(
      baseArgs({
        unifiedTabsByWorktree: { [WORKTREE.id]: [makeChatTab('cleared-in-inbox')] },
        agentStatusByPaneKey: new Map([
          [
            chatKey,
            makeEntry(chatKey, { state: 'done', stateStartedAt: 5_000, turnEndedAt: 5_000 })
          ]
        ]),
        activityClearedAtByPaneKey: { [chatKey]: 9_999 }
      })
    )

    expect(result.activeSessions.map((s) => s.paneKey)).toEqual([chatKey])
    expect(result.activeSessions[0].status).toBe('done')
  })

  it('retains sleeping open chat and TUI sessions with sleeping=true', () => {
    const sleptChatKey = chatPaneKey('slept-chat')
    const sleptTermKey = makePaneKey('term-slept', LEAF_A)

    const result = buildGlobalSessions(
      baseArgs({
        unifiedTabsByWorktree: {
          [WORKTREE.id]: [makeChatTab('slept-chat', { createdAt: 2_000 })]
        },
        tabsByWorktree: {
          [WORKTREE.id]: [makeTerminalTab('term-slept', { createdAt: 1_500 })]
        },
        terminalLayoutsByTabId: {
          'term-slept': makeLayout(LEAF_A)
        },
        structuredChatSleptAtByPaneKey: { [sleptChatKey]: 2_500 },
        sleepingAgentSessionsByPaneKey: {
          [sleptTermKey]: {
            paneKey: sleptTermKey,
            tabId: 'term-slept',
            worktreeId: WORKTREE.id,
            agent: 'claude',
            providerSession: { key: 'session_id', id: 'prov-1' },
            prompt: 'Inspect logs',
            state: 'done',
            capturedAt: 1_600,
            updatedAt: 1_600,
            origin: 'worktree-sleep'
          }
        }
      })
    )

    expect(
      result.activeSessions.map((s) => ({ paneKey: s.paneKey, sleeping: s.sleeping }))
    ).toEqual([
      { paneKey: sleptChatKey, sleeping: true },
      { paneKey: sleptTermKey, sleeping: true }
    ])
  })

  it('filters child workers by default (except attention) and hides bot sessions regardless of focus or attention until toggled on', () => {
    const workerWorkingKey = chatPaneKey('worker-working')
    const workerWaitingKey = chatPaneKey('worker-waiting')
    const botChatKey = chatPaneKey('bot-chat')
    const botWaitingKey = chatPaneKey('bot-waiting')
    const botWorktree: Worktree = { ...WORKTREE, id: 'bot-wt', displayName: 'Bot Home' }
    const bot: Bot = BotSchema.parse({
      id: 'bot-1',
      hostId: 'local',
      name: 'Release Bot',
      folder: 'release-bot',
      folderWorkspaceId: 'bot-wt',
      agent: 'claude',
      avatar: null,
      paused: false,
      notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
      members: [],
      slack: null,
      createdAt: 1,
      updatedAt: 1
    })

    const input = baseArgs({
      unifiedTabsByWorktree: {
        [WORKTREE.id]: [makeChatTab('worker-working'), makeChatTab('worker-waiting')],
        [botWorktree.id]: [
          makeChatTab('bot-chat', { worktreeId: botWorktree.id }),
          makeChatTab('bot-waiting', { worktreeId: botWorktree.id })
        ]
      },
      worktreeMap: new Map([
        [WORKTREE.id, WORKTREE],
        [botWorktree.id, botWorktree]
      ]),
      agentStatusByPaneKey: new Map([
        [
          workerWorkingKey,
          makeEntry(workerWorkingKey, {
            state: 'working',
            stateStartedAt: 3_000,
            updatedAt: 49_000,
            orchestration: { taskId: 't1', dispatchId: 'd1' }
          })
        ],
        [
          workerWaitingKey,
          makeEntry(workerWaitingKey, {
            state: 'waiting',
            stateStartedAt: 2_000,
            updatedAt: 49_000,
            orchestration: { taskId: 't2', dispatchId: 'd2' }
          })
        ],
        [botChatKey, makeEntry(botChatKey, { state: 'done', stateStartedAt: 4_000 })],
        [botWaitingKey, makeEntry(botWaitingKey, { state: 'waiting', stateStartedAt: 3_500 })]
      ]),
      resolveBotForWorkspace: (wt) => (wt.id === botWorktree.id ? bot : null)
    })

    const hiddenByDefault = buildGlobalSessions(input)
    expect(hiddenByDefault.activeSessions.map((s) => s.paneKey)).toEqual([workerWaitingKey])

    // Focusing a bot session while showBotSessions is false must not flash it into Sessions.
    const focusedBotWhileHidden = buildGlobalSessions({
      ...input,
      showBotSessions: false,
      selectedPaneKey: botChatKey
    })
    expect(focusedBotWhileHidden.activeSessions.map((s) => s.paneKey)).toEqual([workerWaitingKey])
    expect(focusedBotWhileHidden.completedSessions).toEqual([])

    // Enabling showBotSessions keeps bot sessions visible whether focused or unfocused.
    const focusedBotWhileShown = buildGlobalSessions({
      ...input,
      showChildAgents: true,
      showBotSessions: true,
      selectedPaneKey: botChatKey
    })
    expect(focusedBotWhileShown.activeSessions.map((s) => s.paneKey)).toEqual([
      botChatKey,
      botWaitingKey,
      workerWorkingKey,
      workerWaitingKey
    ])

    const unfocusedBotWhileShown = buildGlobalSessions({
      ...input,
      showChildAgents: true,
      showBotSessions: true,
      selectedPaneKey: workerWorkingKey
    })
    expect(unfocusedBotWhileShown.activeSessions.map((s) => s.paneKey)).toEqual([
      botChatKey,
      botWaitingKey,
      workerWorkingKey,
      workerWaitingKey
    ])
  })
})

describe('Global Sessions sorting formula invariants', () => {
  it('orders by recent send/agent activity and ignores tab.lastFocusedAt and reconnect-restamped updatedAt', () => {
    const focusedOldKey = chatPaneKey('focused-old')
    const replayedOldKey = chatPaneKey('replayed-old')
    const activeSendKey = chatPaneKey('active-send')
    const hostMsgKey = chatPaneKey('host-msg')

    const result = buildGlobalSessions(
      baseArgs({
        unifiedTabsByWorktree: {
          [WORKTREE.id]: [
            makeChatTab('focused-old', { createdAt: 1_000, lastFocusedAt: 999_999 }),
            makeChatTab('replayed-old', { createdAt: 1_100 }),
            makeChatTab('active-send', { createdAt: 1_200 }),
            makeChatTab('host-msg', { createdAt: 1_300 })
          ]
        },
        agentStatusByPaneKey: new Map([
          [
            focusedOldKey,
            makeEntry(focusedOldKey, { state: 'done', stateStartedAt: 2_000, turnEndedAt: 2_000 })
          ],
          [
            replayedOldKey,
            makeEntry(replayedOldKey, {
              state: 'done',
              stateStartedAt: 2_100,
              turnEndedAt: 2_100,
              evidenceObservedAt: 2_100,
              updatedAt: 900_000,
              restoredUnconfirmed: true
            })
          ],
          [
            activeSendKey,
            makeEntry(activeSendKey, {
              state: 'working',
              stateStartedAt: 2_200,
              turnStartedAt: 2_200,
              updatedAt: 49_000
            })
          ],
          [
            hostMsgKey,
            makeEntry(hostMsgKey, { state: 'done', stateStartedAt: 2_300, turnEndedAt: 2_300 })
          ]
        ]),
        lastSessionUserActivityAtByPaneKey: { [activeSendKey]: 10_000 },
        hostLastMessageAtByPaneKey: { [hostMsgKey]: 8_000 }
      })
    )

    expect(result.activeSessions.map((s) => s.paneKey)).toEqual([
      activeSendKey,
      hostMsgKey,
      replayedOldKey,
      focusedOldKey
    ])
    expect(
      computeSessionSortAt({
        entry: makeEntry(replayedOldKey, {
          stateStartedAt: 2_100,
          turnEndedAt: 2_100,
          evidenceObservedAt: 2_100,
          updatedAt: 900_000
        }),
        tab: { createdAt: 1_100 }
      })
    ).toBe(2_100)
  })
})

describe('Global Sessions completion & auto-reopen state machine', () => {
  it('stays completed across focus, reconnect replay, and sessionBoundary; reopens on real new activity', () => {
    const key = chatPaneKey('state-machine')
    const baseDone = makeEntry(key, { state: 'done', stateStartedAt: 5_000, turnEndedAt: 5_000 })

    // Completed at 5_500 covers done@5_000.
    expect(isSessionCompleted({ entry: baseDone, tab: { createdAt: 1_000 } }, 5_500)).toBe(true)

    // Reconnect replay restamping updatedAt and marking restoredUnconfirmed must NOT wake it.
    const replayed = makeEntry(key, {
      state: 'working',
      stateStartedAt: 9_000,
      turnStartedAt: 9_000,
      updatedAt: 9_000,
      restoredUnconfirmed: true
    })
    expect(computeReopenActivityAt({ entry: replayed, tab: { createdAt: 1_000 } })).toBe(0)
    expect(isSessionCompleted({ entry: replayed, tab: { createdAt: 1_000 } }, 5_500)).toBe(true)

    // sessionBoundary=true (e.g. reconnect/clear boundary) must NOT wake it.
    const boundary = makeEntry(key, {
      state: 'done',
      sessionBoundary: true,
      stateStartedAt: 9_500,
      updatedAt: 9_500
    })
    expect(isSessionCompleted({ entry: boundary, tab: { createdAt: 1_000 } }, 5_500)).toBe(true)

    // Real new waiting / blocked / working / non-boundary done / user send MUST reopen.
    expect(
      isSessionCompleted(
        {
          entry: makeEntry(key, { state: 'waiting', stateStartedAt: 6_000 }),
          tab: { createdAt: 1_000 }
        },
        5_500
      )
    ).toBe(false)
    expect(
      isSessionCompleted(
        {
          entry: makeEntry(key, { state: 'working', stateStartedAt: 5_000, turnStartedAt: 6_000 }),
          tab: { createdAt: 1_000 }
        },
        5_500
      )
    ).toBe(false)
    expect(
      isSessionCompleted(
        {
          entry: makeEntry(key, { state: 'done', stateStartedAt: 5_000, turnEndedAt: 6_200 }),
          tab: { createdAt: 1_000 }
        },
        5_500
      )
    ).toBe(false)
    expect(
      isSessionCompleted(
        { entry: baseDone, tab: { createdAt: 1_000 }, localLastSentAt: 6_300 },
        5_500
      )
    ).toBe(false)
  })

  it('keeps a working session completed until the turn finishes or needs attention', () => {
    const key = chatPaneKey('working-archived')
    const workingEntry = makeEntry(key, {
      state: 'working',
      stateStartedAt: 4_000,
      turnStartedAt: 4_000,
      updatedAt: 49_000
    })

    const completed = buildGlobalSessions(
      baseArgs({
        unifiedTabsByWorktree: { [WORKTREE.id]: [makeChatTab('working-archived')] },
        agentStatusByPaneKey: new Map([[key, workingEntry]]),
        sessionCompletedAtByPaneKey: { [key]: 5_000 }
      })
    )
    expect(completed.activeSessions).toEqual([])
    expect(completed.completedSessions.map((s) => s.paneKey)).toEqual([key])

    const finishedTurn = buildGlobalSessions(
      baseArgs({
        unifiedTabsByWorktree: { [WORKTREE.id]: [makeChatTab('working-archived')] },
        agentStatusByPaneKey: new Map([
          [
            key,
            makeEntry(key, {
              state: 'done',
              stateStartedAt: 6_000,
              turnEndedAt: 6_000,
              updatedAt: 6_000
            })
          ]
        ]),
        sessionCompletedAtByPaneKey: { [key]: 5_000 }
      })
    )
    expect(finishedTurn.activeSessions.map((s) => s.paneKey)).toEqual([key])
    expect(finishedTurn.completedSessions).toEqual([])
  })

  it('orders cross-device follow-ups via hostLastMessageAt and auto-reopens completed sessions when another device sends a message', () => {
    const olderLocalKey = chatPaneKey('older-local')
    const remoteWorkingKey = chatPaneKey('remote-working-followup')
    const remoteCompletedKey = chatPaneKey('remote-completed-reopen')

    // Before another device sends a message: remoteCompletedKey stays completed and remoteWorkingKey ranks below olderLocalKey.
    const before = buildGlobalSessions(
      baseArgs({
        unifiedTabsByWorktree: {
          [WORKTREE.id]: [
            makeChatTab('older-local', { createdAt: 1_000 }),
            makeChatTab('remote-working-followup', { createdAt: 1_100 }),
            makeChatTab('remote-completed-reopen', { createdAt: 1_200 })
          ]
        },
        agentStatusByPaneKey: new Map([
          [
            olderLocalKey,
            makeEntry(olderLocalKey, { state: 'done', stateStartedAt: 4_000, turnEndedAt: 4_000 })
          ],
          [
            remoteWorkingKey,
            makeEntry(remoteWorkingKey, {
              state: 'working',
              stateStartedAt: 3_000,
              turnStartedAt: 3_000,
              updatedAt: 49_000
            })
          ],
          [
            remoteCompletedKey,
            makeEntry(remoteCompletedKey, {
              state: 'done',
              stateStartedAt: 2_000,
              turnEndedAt: 2_000,
              updatedAt: 49_000
            })
          ]
        ]),
        hostLastMessageAtByPaneKey: {
          [remoteWorkingKey]: 3_000,
          [remoteCompletedKey]: 2_000
        },
        sessionCompletedAtByPaneKey: { [remoteCompletedKey]: 5_000 }
      })
    )
    expect(before.activeSessions.map((s) => s.paneKey)).toEqual([olderLocalKey, remoteWorkingKey])
    expect(before.completedSessions.map((s) => s.paneKey)).toEqual([remoteCompletedKey])

    // Another device queues a follow-up on remoteWorkingKey (6_500) and sends a new message on remoteCompletedKey (6_000).
    // Even if status/statusStartedAt have not moved yet, hostLastMessageAt reorders active sessions and reopens the completed session.
    const after = buildGlobalSessions(
      baseArgs({
        unifiedTabsByWorktree: {
          [WORKTREE.id]: [
            makeChatTab('older-local', { createdAt: 1_000 }),
            makeChatTab('remote-working-followup', { createdAt: 1_100 }),
            makeChatTab('remote-completed-reopen', { createdAt: 1_200 })
          ]
        },
        agentStatusByPaneKey: new Map([
          [
            olderLocalKey,
            makeEntry(olderLocalKey, { state: 'done', stateStartedAt: 4_000, turnEndedAt: 4_000 })
          ],
          [
            remoteWorkingKey,
            makeEntry(remoteWorkingKey, {
              state: 'working',
              stateStartedAt: 3_000,
              turnStartedAt: 3_000,
              updatedAt: 49_000
            })
          ],
          [
            remoteCompletedKey,
            makeEntry(remoteCompletedKey, {
              state: 'done',
              stateStartedAt: 2_000,
              turnEndedAt: 2_000,
              updatedAt: 49_000
            })
          ]
        ]),
        hostLastMessageAtByPaneKey: {
          [remoteWorkingKey]: 6_500,
          [remoteCompletedKey]: 6_000
        },
        sessionCompletedAtByPaneKey: { [remoteCompletedKey]: 5_000 }
      })
    )
    expect(after.activeSessions.map((s) => s.paneKey)).toEqual([
      remoteWorkingKey,
      remoteCompletedKey,
      olderLocalKey
    ])
    expect(after.completedSessions).toEqual([])
  })
})

describe('Completion actions, idempotent Undo, and store cap invariants', () => {
  it('aggregates consecutive completions and Undo restores only still-owned stamps', () => {
    const keyA = chatPaneKey('undo-a')
    const keyB = chatPaneKey('undo-b')
    const keyC = chatPaneKey('undo-c')

    const plan1 = planMarkSessionsCompleted(
      [{ paneKey: keyA, title: 'Session A', reopenActivityAt: 1_000 }],
      { sessionCompletedAtByPaneKey: { [keyA]: 900 } },
      2_000
    )
    const batch1 = mergeSessionCompletionUndoBatch(null, plan1)

    const plan2 = planMarkSessionsCompleted(
      [
        { paneKey: keyB, title: 'Session B', reopenActivityAt: 1_500 },
        { paneKey: keyC, title: 'Session C', reopenActivityAt: 1_600 }
      ],
      { sessionCompletedAtByPaneKey: { [keyA]: 2_000 } },
      2_500
    )
    const batch2 = mergeSessionCompletionUndoBatch(batch1, plan2)

    // Before Undo: keyB was reopened by user sending a message (deleted), keyC was re-stamped at 3_000.
    const currentMarks = {
      [keyA]: 2_000,
      [keyC]: 3_000
    }
    expect(buildSessionCompletionUndoPatch(batch2, currentMarks)).toEqual({
      [keyA]: 900
    })
  })

  it('caps sessionCompletedAtByPaneKey at 500 entries while retaining live panes and clears mark on noteSessionUserActivity', () => {
    const liveChat = chatPaneKey('live-chat')
    const store = createUIStore()
    store.setState({
      unifiedTabsByWorktree: {
        [WORKTREE.id]: [makeChatTab('live-chat')]
      }
    })

    const bulkPatch: Record<string, number> = { [liveChat]: 1 }
    for (let i = 1; i <= 505; i += 1) {
      bulkPatch[`closed-${i}:${LEAF_A}`] = i + 10
    }
    store.getState().applySessionCompletedAt(bulkPatch)

    const afterCap = store.getState().sessionCompletedAtByPaneKey
    expect(Object.keys(afterCap)).toHaveLength(500)
    expect(afterCap[liveChat]).toBe(1)
    expect(afterCap[`closed-1:${LEAF_A}`]).toBeUndefined()

    // User sending a message records optimistic timestamp AND explicitly deletes completed mark.
    store.getState().noteSessionUserActivity(liveChat, 9_999)
    expect(store.getState().lastSessionUserActivityAtByPaneKey[liveChat]).toBe(9_999)
    expect(store.getState().sessionCompletedAtByPaneKey[liveChat]).toBeUndefined()
  })
})
