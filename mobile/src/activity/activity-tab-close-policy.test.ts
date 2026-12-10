import { describe, expect, it } from 'vitest'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../src/shared/bots/bot-sidebar-view'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import type { AgentListStatus } from '../../../src/shared/agent-status/presentation/agent-list-status'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { phoneBotSchema, type PhoneBot } from '../bots/host-bots-operations'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import { buildActivityBotIndex } from './activity-bot-index'
import type { ActivityCommandRow } from './activity-row-builder'
import {
  canCloseActivityRowTab,
  collectActivityRowDismissTargets,
  collectActivityRowsDismissTargets,
  inspectActivityRowTabMatch,
  isSettledClosableBotState,
  matchActivityRowTab
} from './activity-tab-close'

const NOW = 10_000_000

function makeBot(overrides: Partial<PhoneBot> = {}): PhoneBot {
  return phoneBotSchema.parse({
    id: 'bot-1',
    name: 'Atlas',
    folder: 'atlas',
    folderWorkspaceId: 'fw-atlas',
    avatar: 'mascot:A1',
    avatarColor: '#1e293b',
    avatarOutfit: 'detective',
    paused: false,
    agent: 'claude',
    launch: {},
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    google: false,
    lookAround: null,
    tidyUp: null,
    itemsStale: null,
    cancelledWaits: [],
    chatSessionId: 'chat-bot-home-1',
    offerAnswers: {},
    acceptedOffers: {},
    shareViewer: null,
    sharedFrom: null,
    ...overrides
  })
}

function makeComputer(bots: readonly PhoneBot[]): HomeComputerEntry {
  return {
    key: 'mac\nlocal',
    pairedHostId: 'mac',
    executionHost: 'local',
    mode: 'live',
    readAt: NOW,
    answer: {
      kind: 'bots',
      enabled: true,
      bots: [...bots],
      hideBotCreated: false,
      view: DEFAULT_BOT_SIDEBAR_VIEW,
      takesCreate: true,
      takesTemplates: false,
      waits: {},
      needsYou: {}
    }
  }
}

function makeAgent(overrides: Partial<RuntimeWorktreeAgentRow> = {}): RuntimeWorktreeAgentRow {
  return {
    paneKey: 'tab-1:leaf-1',
    parentPaneKey: null,
    state: 'done',
    agentType: 'claude',
    prompt: 'Fix issue',
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: NOW - 10_000,
    updatedAt: NOW - 10_000,
    ...overrides
  }
}

function makeEntry(overrides: Partial<HomeAgentEntry> = {}): HomeAgentEntry {
  return {
    worktreeId: 'wt-1',
    workspaceName: 'repo-wt',
    repo: 'orca',
    branch: 'main',
    agent: makeAgent(),
    ...overrides
  }
}

function makeRow(overrides: Partial<ActivityCommandRow> = {}): ActivityCommandRow {
  const entry = overrides.entry ?? makeEntry()
  return {
    key: `mac:${entry.agent.paneKey}`,
    hostId: 'mac',
    entry,
    title: 'Fix issue',
    forked: false,
    dotState: 'done',
    timeAt: NOW - 10_000,
    stale: false,
    offline: false,
    unread: false,
    clearable: true,
    depth: 0,
    reason: null,
    stopping: false,
    locallyCleared: false,
    canCloseTab: true,
    naturalPartition: 'recent',
    naturalSubRank: 1,
    workers: [],
    ...overrides
  }
}

describe('Bot close Fail-Closed policy, protected tab filtering, and multi-key dismiss targets', () => {
  it('enforces 4-layer Fail-Closed Bot Home protection and precise settled-state predicates', () => {
    const settledStates: AgentListStatus[] = [
      'done',
      'failed',
      'unconfirmed',
      'interrupted',
      'unverifiable',
      'idle'
    ]
    const activeStates: AgentListStatus[] = [
      'working',
      'monitoring',
      'blocked',
      'waiting',
      'permission'
    ]

    for (const status of settledStates) {
      expect(isSettledClosableBotState(status, null, false), status).toBe(true)
      expect(isSettledClosableBotState(status, 'usage-limit', false), `${status}:limit`).toBe(false)
      expect(isSettledClosableBotState(status, null, true), `${status}:stopping`).toBe(false)
    }
    expect(isSettledClosableBotState('failed', 'failed', false)).toBe(true)
    expect(isSettledClosableBotState('unconfirmed', 'failed', false)).toBe(true)
    for (const status of activeStates) {
      expect(isSettledClosableBotState(status, null, false), status).toBe(false)
    }

    const sharedBot = makeBot({
      id: 'bot-shared',
      folderWorkspaceId: 'fw-shared',
      chatSessionId: 'mate-home-chat',
      shareViewer: {
        accountId: 'acc-mate',
        ownerName: 'Owner',
        ownerHomeSessionId: 'owner-home-chat',
        teammates: [{ accountId: 'acc-peer', name: 'Peer', homeSessionId: 'peer-home-chat' }]
      }
    })
    const uninitializedBot = makeBot({
      id: 'bot-new',
      folderWorkspaceId: 'fw-new',
      chatSessionId: null
    })
    const readyIndex = buildActivityBotIndex([makeComputer([sharedBot, uninitializedBot])])
    const disabledComputer: HomeComputerEntry = {
      ...makeComputer([sharedBot]),
      answer: {
        ...makeComputer([sharedBot]).answer,
        kind: 'bots',
        enabled: false,
        bots: [],
        hideBotCreated: false,
        view: DEFAULT_BOT_SIDEBAR_VIEW,
        takesCreate: true,
        takesTemplates: false,
        waits: {},
        needsYou: {}
      }
    }
    const disabledIndex = buildActivityBotIndex([disabledComputer])

    const nonHomeSideRow = makeRow({
      botRole: 'home',
      bot: { id: sharedBot.id, name: sharedBot.name, avatar: sharedBot.avatar },
      entry: makeEntry({
        worktreeId: `folder:${sharedBot.folderWorkspaceId}`,
        worktreeBotHome: true,
        agent: makeAgent({ paneKey: chatPaneKey('side-chat-1') })
      })
    })
    const liveWorkerRow = makeRow({
      depth: 0,
      botRole: 'worker',
      dispatchId: 'disp-live',
      entry: makeEntry({
        worktreeId: 'wt-worker',
        dispatchId: 'disp-live',
        agent: makeAgent({ paneKey: chatPaneKey('worker-sess-1'), orcaSessionId: 'worker-sess-1' })
      })
    })

    // Ordinary non-bot rows remain closable in active / usage-limit / stopping states
    expect(
      canCloseActivityRowTab(
        makeRow({ dotState: 'working', reason: 'usage-limit', stopping: true }),
        readyIndex
      )
    ).toBe(true)

    // Bot non-Home & live Bot Worker match all 6 settled states vs 5 active / usage-limit / stopping / stale
    for (const status of settledStates) {
      expect(canCloseActivityRowTab({ ...nonHomeSideRow, dotState: status }, readyIndex)).toBe(true)
      expect(canCloseActivityRowTab({ ...liveWorkerRow, dotState: status }, readyIndex)).toBe(true)
    }
    for (const status of activeStates) {
      expect(canCloseActivityRowTab({ ...nonHomeSideRow, dotState: status }, readyIndex)).toBe(
        false
      )
      expect(canCloseActivityRowTab({ ...liveWorkerRow, dotState: status }, readyIndex)).toBe(false)
    }
    expect(
      canCloseActivityRowTab(
        { ...nonHomeSideRow, dotState: 'done', reason: 'usage-limit' },
        readyIndex
      )
    ).toBe(false)
    expect(
      canCloseActivityRowTab(
        { ...liveWorkerRow, dotState: 'failed', reason: 'usage-limit' },
        readyIndex
      )
    ).toBe(false)
    expect(
      canCloseActivityRowTab({ ...nonHomeSideRow, dotState: 'done', stopping: true }, readyIndex)
    ).toBe(false)
    expect(
      canCloseActivityRowTab({ ...liveWorkerRow, dotState: 'done', stopping: true }, readyIndex)
    ).toBe(false)
    expect(
      canCloseActivityRowTab({ ...nonHomeSideRow, dotState: 'idle', stale: true }, readyIndex)
    ).toBe(false)
    expect(
      canCloseActivityRowTab({ ...liveWorkerRow, dotState: 'idle', stale: true }, readyIndex)
    ).toBe(false)

    // Fail-Closed layer 1 & 2: botIndex missing, computer disabled, or bot.chatSessionId === null -> false
    expect(canCloseActivityRowTab(nonHomeSideRow, undefined)).toBe(false)
    expect(canCloseActivityRowTab(nonHomeSideRow, disabledIndex)).toBe(false)
    expect(
      canCloseActivityRowTab(
        makeRow({
          botRole: 'home',
          bot: { id: uninitializedBot.id, name: uninitializedBot.name, avatar: null },
          entry: makeEntry({
            worktreeId: `folder:${uninitializedBot.folderWorkspaceId}`,
            worktreeBotHome: true,
            agent: makeAgent({ paneKey: chatPaneKey('side-in-new-bot') })
          })
        }),
        readyIndex
      )
    ).toBe(false)

    // Fail-Closed layer 3: shareViewer ownerHomeSessionId & teammate homeSessionId & ambiguous paneKeys blocked
    expect(
      canCloseActivityRowTab(
        makeRow({
          botRole: 'home',
          bot: { id: sharedBot.id, name: sharedBot.name, avatar: sharedBot.avatar },
          entry: makeEntry({
            worktreeId: `folder:${sharedBot.folderWorkspaceId}`,
            worktreeBotHome: true,
            agent: makeAgent({ paneKey: chatPaneKey('owner-home-chat') })
          })
        }),
        readyIndex
      )
    ).toBe(false)
    expect(
      canCloseActivityRowTab(
        makeRow({
          botRole: 'home',
          bot: { id: sharedBot.id, name: sharedBot.name, avatar: sharedBot.avatar },
          entry: makeEntry({
            worktreeId: `folder:${sharedBot.folderWorkspaceId}`,
            worktreeBotHome: true,
            agent: makeAgent({ paneKey: 'agent-chat-tab-v1-slot', orcaSessionId: 'peer-home-chat' })
          })
        }),
        readyIndex
      )
    ).toBe(false)
    expect(
      canCloseActivityRowTab(
        makeRow({
          botRole: 'home',
          bot: { id: sharedBot.id, name: sharedBot.name, avatar: sharedBot.avatar },
          entry: makeEntry({
            worktreeId: `folder:${sharedBot.folderWorkspaceId}`,
            worktreeBotHome: true,
            agent: makeAgent({ paneKey: 'agent-chat-tab-v1-unknown', orcaSessionId: undefined })
          })
        }),
        readyIndex
      )
    ).toBe(false)

    // `--worktree current` live worker inside Bot Home folder respects Home guardrails
    const currentFolderWorker = makeRow({
      depth: 0,
      botRole: 'worker',
      bot: { id: sharedBot.id, name: sharedBot.name, avatar: sharedBot.avatar },
      dispatchId: 'disp-current',
      entry: makeEntry({
        worktreeId: `folder:${sharedBot.folderWorkspaceId}`,
        worktreeBotHome: true,
        dispatchId: 'disp-current',
        agent: makeAgent({ paneKey: 'tab-w1:leaf-1', hasLivePty: true, address: 'term-w1' })
      })
    })
    expect(canCloseActivityRowTab(currentFolderWorker, readyIndex)).toBe(true)
    expect(canCloseActivityRowTab(currentFolderWorker, undefined)).toBe(false)
    expect(canCloseActivityRowTab(currentFolderWorker, disabledIndex)).toBe(false)
    expect(
      canCloseActivityRowTab(
        {
          ...currentFolderWorker,
          entry: {
            ...currentFolderWorker.entry,
            agent: makeAgent({ paneKey: chatPaneKey('owner-home-chat') })
          }
        },
        readyIndex
      )
    ).toBe(false)
  })

  it('rejects protected Home tabs and parentPaneKey tabs in matchActivityRowTab / inspectActivityRowTabMatch', () => {
    const sharedBot = makeBot({
      id: 'bot-1',
      folderWorkspaceId: 'fw-atlas',
      chatSessionId: 'mate-home-1',
      shareViewer: {
        accountId: 'acc-1',
        ownerName: 'Owner',
        ownerHomeSessionId: 'owner-home-1',
        teammates: []
      }
    })
    const botIndex = buildActivityBotIndex([makeComputer([sharedBot])])
    const homeTabs = [
      {
        type: 'agent-session',
        id: 'slot-home',
        sessionId: 'mate-home-1',
        agentStatusPaneKey: chatPaneKey('mate-home-1')
      },
      {
        type: 'agent-session',
        id: 'slot-owner-home',
        sessionId: 'old-replaced',
        replacesSessionId: 'owner-home-1'
      }
    ]
    const sideTab = {
      type: 'agent-session',
      id: 'slot-side-1',
      sessionId: 'side-chat-1'
    }

    const sideRow = makeRow({
      botRole: 'home',
      bot: { id: sharedBot.id, name: sharedBot.name, avatar: sharedBot.avatar },
      entry: makeEntry({
        worktreeId: `folder:${sharedBot.folderWorkspaceId}`,
        agent: makeAgent({ paneKey: chatPaneKey('side-chat-1'), orcaSessionId: 'side-chat-1' })
      })
    })
    expect(matchActivityRowTab(sideRow, [...homeTabs, sideTab], botIndex)).toEqual({
      tabId: 'slot-side-1',
      isPinned: false,
      isSplitTerminalPane: false
    })

    // Any row targeting Home or ownerHomeSessionId is strictly rejected and flagged `protected`
    const homeTargetRow = makeRow({
      entry: makeEntry({
        worktreeId: `folder:${sharedBot.folderWorkspaceId}`,
        agent: makeAgent({ paneKey: chatPaneKey('owner-home-1'), orcaSessionId: 'owner-home-1' })
      })
    })
    expect(matchActivityRowTab(homeTargetRow, homeTabs, botIndex)).toBeNull()
    expect(inspectActivityRowTabMatch(homeTargetRow, homeTabs, botIndex)).toEqual({
      kind: 'protected'
    })

    // Bot Worker in `--worktree current` / shared worktree must never match parentPaneKey's tab
    const parentTab = {
      type: 'agent-session',
      id: 'slot-parent-side',
      sessionId: 'side-parent-1'
    }
    const workerTab = {
      type: 'terminal',
      id: 'tab-worker-1',
      parentTabId: 'tab-worker-1',
      leafId: 'leaf-1',
      terminal: 'term-worker-1'
    }
    const workerRow = makeRow({
      botRole: 'worker',
      dispatchId: 'disp-w1',
      entry: makeEntry({
        worktreeId: `folder:${sharedBot.folderWorkspaceId}`,
        dispatchId: 'disp-w1',
        agent: makeAgent({
          paneKey: 'tab-worker-1:leaf-1',
          parentPaneKey: chatPaneKey('side-parent-1'),
          hasLivePty: true,
          address: 'term-worker-1'
        })
      })
    })
    expect(matchActivityRowTab(workerRow, [...homeTabs, parentTab, workerTab], botIndex)).toEqual({
      tabId: 'tab-worker-1',
      isPinned: false,
      isSplitTerminalPane: false
    })
    const collidingWorkerRow = makeRow({
      botRole: 'worker',
      dispatchId: 'disp-w2',
      entry: makeEntry({
        worktreeId: `folder:${sharedBot.folderWorkspaceId}`,
        dispatchId: 'disp-w2',
        agent: makeAgent({
          paneKey: chatPaneKey('side-parent-1'),
          parentPaneKey: chatPaneKey('side-parent-1')
        })
      })
    })
    expect(matchActivityRowTab(collidingWorkerRow, [parentTab], botIndex)).toBeNull()
    expect(inspectActivityRowTabMatch(collidingWorkerRow, [parentTab], botIndex)).toEqual({
      kind: 'protected'
    })
  })

  it('collects deduped multi-key dismiss targets across local and relayed rows', () => {
    const localWorker = makeRow({
      key: 'mac:structured-agent-session-s1:slot',
      hostId: 'mac',
      timeAt: 500,
      dispatchId: 'disp-1',
      entry: makeEntry({
        dispatchId: 'disp-1',
        agent: makeAgent({
          paneKey: 'structured-agent-session-s1:slot',
          orcaSessionId: 's1'
        })
      })
    })
    expect(collectActivityRowDismissTargets(localWorker)).toEqual([
      { key: 'mac:structured-agent-session-s1:slot', at: 500 },
      { key: 'mac:bot-worker:dispatch:disp-1', at: 500 },
      { key: `mac:${chatPaneKey('s1')}`, at: 500 }
    ])

    const relayedSynthetic = makeRow({
      key: 'mac:runtime:linux:bot-worker:dispatch:disp-2',
      hostId: 'mac',
      timeAt: 800,
      dispatchId: 'disp-2',
      botChatSessionId: 's2',
      synthetic: true,
      entry: makeEntry({
        dispatchId: 'disp-2',
        botChatSessionId: 's2',
        synthetic: true,
        executionHost: { id: 'runtime:linux', label: 'Linux' },
        agent: makeAgent({ paneKey: 'bot-worker:dispatch:disp-2' })
      })
    })
    expect(
      collectActivityRowsDismissTargets([
        localWorker,
        { ...localWorker, timeAt: 700 },
        relayedSynthetic
      ])
    ).toEqual([
      { key: 'mac:structured-agent-session-s1:slot', at: 700 },
      { key: 'mac:bot-worker:dispatch:disp-1', at: 700 },
      { key: `mac:${chatPaneKey('s1')}`, at: 700 },
      { key: 'mac:runtime:linux:bot-worker:dispatch:disp-2', at: 800 },
      { key: `mac:runtime:linux:${chatPaneKey('s2')}`, at: 800 }
    ])
  })
})
