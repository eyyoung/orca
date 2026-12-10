import { describe, expect, it, vi } from 'vitest'
import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../src/shared/bots/bot-sidebar-view'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import type { BotChatTreeWorker } from '../../../src/shared/bots/bot-chat-tree'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { DEFAULT_AGENT_LIST_VIEW } from '../agents/agent-list-model'
import { phoneBotSchema, type PhoneBot } from '../bots/host-bots-operations'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import type { HostProfile } from '../host-catalog/host-profile'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import type {
  HomeAgentBot,
  HomeAgentEntry,
  HostWorktreeInfo
} from '../worktree/catalog/home-worktree-info'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { buildActivityBotIndex } from './activity-bot-index'
import {
  BOT_WORKER_RECENT_WINDOW_MS,
  filterVisibleActivityEntries,
  isBotChatTreeWorkerInActivityWindow,
  mergeBotChatTreeWorkersForHost,
  type HomeBotChatTreeEntry
} from './activity-bot-workers'
import { buildActivityCommandModel } from './activity-command-model'
import type { ActivityCommandRow } from './activity-row-builder'
import { canSwipeRemoveActivityRow } from './activity-tab-close-policy'
import { openActivityRowSession, shouldResolveWorkerByDispatch } from './activity-worker-open'
import { homeBotChatTreesQuery } from './use-home-bot-chat-trees'

const NOW = 100_000_000

function makeHost(id = 'mac', name = 'Mac'): HostProfile {
  return {
    id,
    name,
    endpoint: 'https://example.invalid',
    deviceToken: 'tok',
    publicKeyB64: 'pub',
    lastConnected: NOW
  }
}

function makeBot(overrides: Partial<PhoneBot> = {}): PhoneBot {
  return phoneBotSchema.parse({
    id: 'bot-atlas',
    name: 'Atlas',
    folder: 'atlas',
    folderWorkspaceId: 'fw-atlas',
    avatar: 'mascot:A1',
    avatarColor: '#2563eb',
    avatarOutfit: 'scientist',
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
    chatSessionId: 'atlas-home-session',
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

function makeAgent(
  paneKey: string,
  overrides: Partial<RuntimeWorktreeAgentRow> = {}
): RuntimeWorktreeAgentRow {
  return {
    paneKey,
    parentPaneKey: null,
    state: 'working',
    agentType: 'claude',
    prompt: `Prompt ${paneKey}`,
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: NOW - 5_000,
    updatedAt: NOW - 1_000,
    ...overrides
  }
}

function makeEntry(paneKey: string, overrides: Partial<HomeAgentEntry> = {}): HomeAgentEntry {
  return {
    worktreeId: 'wt-1',
    workspaceName: 'worker-wt',
    repo: 'orca',
    branch: 'feat/w1',
    agent: makeAgent(paneKey),
    ...overrides
  }
}

function makeOverlay(
  sessionId: string,
  status: 'working' | 'attention'
): AgentSessionStatusSummary {
  return {
    sessionId,
    workspaceId: 'wt-w2',
    agent: 'claude',
    status,
    latestPrompt: 'Check build',
    statusStartedAt: NOW - 2_000,
    updatedAt: NOW - 1_000,
    ...(status === 'attention'
      ? { awaitsAnswer: true, awaitsBlockingQuestion: { text: 'Continue?' } }
      : {})
  }
}

function makeWorktreeRow(worktreeId: string, isArchived: boolean): Worktree {
  return {
    worktreeId,
    repoId: 'repo-1',
    repo: 'orca',
    branch: worktreeId,
    displayName: worktreeId,
    path: `/work/${worktreeId}`,
    liveTerminalCount: isArchived ? 0 : 1,
    hasAttachedPty: false,
    unread: false,
    isPinned: false,
    isArchived,
    linkedPR: null
  }
}

describe('Bot Worker visibility, bots.chatTree merging, flat command model, and dispatch open', () => {
  it('preserves activity.listed === false Bot Workers and live overlays while excluding archived or ordinary unlisted rows', () => {
    const bot = makeBot()
    const botIndex = buildActivityBotIndex([makeComputer([bot])])
    const botHomePane = chatPaneKey(bot.chatSessionId!)

    const botHome = makeEntry(botHomePane, {
      worktreeId: bot.folderWorkspaceId,
      worktreeBot: bot.name,
      worktreeBotHome: true
    })
    const workerByParent = makeEntry('pane-worker-parent', {
      worktreeId: 'wt-w1',
      agent: makeAgent('pane-worker-parent', {
        parentPaneKey: botHomePane,
        activity: { listed: false }
      })
    })
    const workerByOverlay = makeEntry('structured-agent-session-ov1:leaf', {
      worktreeId: 'wt-w2',
      agent: makeAgent('structured-agent-session-ov1:leaf', {
        orcaSessionId: 'ov1',
        activity: { listed: false }
      })
    })
    const ordinaryClosedChat = makeEntry(chatPaneKey('user-closed-1'), {
      worktreeId: 'wt-normal',
      agent: makeAgent(chatPaneKey('user-closed-1'), {
        state: 'done',
        activity: { listed: false, unread: true }
      })
    })
    const archivedWorker = makeEntry('pane-worker-archived', {
      worktreeId: 'wt-archived',
      worktreeBot: bot.name,
      agent: makeAgent('pane-worker-archived', {
        parentPaneKey: botHomePane,
        activity: { listed: false }
      })
    })
    const archivedSynthetic = makeEntry('bot-worker:dispatch:disp-arch-1', {
      worktreeId: 'wt-archived',
      dispatchId: 'disp-arch-1',
      synthetic: true,
      workerBot: { id: bot.id, name: bot.name, avatar: bot.avatar },
      agent: makeAgent('bot-worker:dispatch:disp-arch-1', {
        parentPaneKey: botHomePane,
        state: 'done'
      })
    })
    const archivedRelayedSynthetic = makeEntry('bot-worker:dispatch:disp-arch-relayed', {
      worktreeId: 'wt-relayed-archived',
      dispatchId: 'disp-arch-relayed',
      synthetic: true,
      executionHost: { id: 'runtime:linux-srv', label: 'Linux Server' },
      workerBot: { id: bot.id, name: bot.name, avatar: bot.avatar },
      agent: makeAgent('bot-worker:dispatch:disp-arch-relayed', {
        parentPaneKey: botHomePane,
        state: 'done'
      })
    })

    const worktreeInfo: Record<string, HostWorktreeInfo> = {
      mac: {
        hostId: 'mac',
        totalWorktrees: 4,
        activeCount: 3,
        rows: [makeWorktreeRow('wt-w1', false), makeWorktreeRow('wt-archived', true)],
        relayedRows: {
          'runtime:linux-srv': [makeWorktreeRow('wt-relayed-archived', true)]
        }
      }
    }
    const statusByRowKey = new Map<string, AgentSessionStatusSummary>([
      [`mac:${chatPaneKey('ov1')}`, makeOverlay('ov1', 'working')]
    ])

    const visible = filterVisibleActivityEntries({
      hostId: 'mac',
      entries: [
        botHome,
        workerByParent,
        workerByOverlay,
        ordinaryClosedChat,
        archivedWorker,
        archivedSynthetic,
        archivedRelayedSynthetic
      ],
      worktreeInfo,
      statusByRowKey,
      botIndex
    })
    expect(visible.map((entry) => entry.agent.paneKey)).toEqual([
      botHomePane,
      'pane-worker-parent',
      'structured-agent-session-ov1:leaf'
    ])
  })

  it('filters bots.chatTree workers by 24h window for settled rows and unlimited window for active rows', () => {
    const activeOld: BotChatTreeWorker = {
      key: 'w-active-old',
      title: 'Long run',
      state: 'running',
      startedAt: NOW - 5 * BOT_WORKER_RECENT_WINDOW_MS
    }
    const recentDone: BotChatTreeWorker = {
      key: 'w-recent-done',
      title: 'Recent PR',
      state: 'done',
      startedAt: NOW - BOT_WORKER_RECENT_WINDOW_MS,
      settledAt: NOW - BOT_WORKER_RECENT_WINDOW_MS + 1_000
    }
    const oldFailed: BotChatTreeWorker = {
      key: 'w-old-fail',
      title: 'Old fail',
      state: 'failed',
      startedAt: NOW - BOT_WORKER_RECENT_WINDOW_MS - 10_000,
      settledAt: NOW - BOT_WORKER_RECENT_WINDOW_MS - 1
    }

    expect(isBotChatTreeWorkerInActivityWindow(activeOld, NOW)).toBe(true)
    expect(isBotChatTreeWorkerInActivityWindow(recentDone, NOW)).toBe(true)
    expect(isBotChatTreeWorkerInActivityWindow(oldFailed, NOW)).toBe(false)
  })

  it('deduplicates bots.chatTree against worktree.ps, preserves live state, synthesizes auto-released/relayed workers, and flattens without collateral collapse', () => {
    const bot = makeBot()
    const homeBot: HomeAgentBot = {
      id: bot.id,
      name: bot.name,
      avatar: bot.avatar,
      avatarColor: bot.avatarColor,
      avatarOutfit: bot.avatarOutfit
    }
    const botIndex = buildActivityBotIndex([makeComputer([bot])])
    const botHomePane = chatPaneKey(bot.chatSessionId!)

    // Idle Bot Home (usually goes to collapsedRows) + live unlisted PTY worker inside folderWorkspaceId (--worktree current)
    const botHome = makeEntry(botHomePane, {
      worktreeId: bot.folderWorkspaceId,
      workspaceName: 'Atlas',
      repo: 'Bots',
      branch: '',
      bot: homeBot,
      worktreeBotHome: true,
      agent: makeAgent(botHomePane, {
        state: 'done',
        updatedAt: NOW - 35 * 60_000,
        activity: {
          listed: true,
          status: 'idle',
          unread: false,
          clearable: false,
          sortAt: NOW - 35 * 60_000,
          title: 'Atlas'
        }
      })
    })
    const liveCurrentFolderWorker = makeEntry('tab-w1:leaf-1', {
      worktreeId: bot.folderWorkspaceId,
      workspaceName: 'Atlas',
      repo: 'Bots',
      branch: '',
      agent: makeAgent('tab-w1:leaf-1', {
        parentPaneKey: botHomePane,
        state: 'working',
        activity: { listed: false }
      })
    })

    const chatTrees: HomeBotChatTreeEntry[] = [
      {
        hostId: 'mac',
        executionHostId: 'local',
        bot: homeBot,
        homeWorktreeId: bot.folderWorkspaceId,
        readAt: NOW,
        tree: {
          workspaceChats: {},
          chats: [
            {
              chatId: bot.chatSessionId!,
              title: 'Atlas',
              origin: 'home',
              live: 'idle',
              lastActiveAt: NOW - 10_000,
              unread: false,
              closed: false,
              running: [
                {
                  key: 'live-1',
                  title: 'Check auth regression',
                  state: 'running',
                  startedAt: NOW - 5_000,
                  worktreeId: bot.folderWorkspaceId,
                  paneKey: 'tab-w1:leaf-1',
                  dispatchId: 'disp-live-1',
                  agent: 'claude',
                  summary: 'Inspecting tests'
                },
                {
                  key: 'remote-needs',
                  title: 'Needs approval on Linux server',
                  state: 'needs-you',
                  startedAt: NOW - 3_000,
                  worktreeId: 'wt-linux-w2',
                  dispatchId: 'disp-linux-2',
                  hostId: 'runtime:linux-srv',
                  agent: 'codex'
                }
              ],
              runningTotal: 2,
              finished: [
                {
                  key: 'auto-released-recent',
                  title: 'Released PTY task',
                  state: 'done',
                  startedAt: NOW - 120_000,
                  settledAt: NOW - 60_000,
                  worktreeId: 'wt-released',
                  dispatchId: 'disp-released-3',
                  agent: 'claude',
                  summary: 'Finished migration'
                },
                {
                  key: 'expired-old',
                  title: 'Ancient completed task',
                  state: 'done',
                  startedAt: NOW - BOT_WORKER_RECENT_WINDOW_MS - 50_000,
                  settledAt: NOW - BOT_WORKER_RECENT_WINDOW_MS - 1_000,
                  dispatchId: 'disp-old-4'
                }
              ],
              finishedTotal: 2,
              failedTotal: 0
            }
          ]
        }
      }
    ]

    const worktreeInfo: Record<string, HostWorktreeInfo> = {
      mac: {
        hostId: 'mac',
        totalWorktrees: 2,
        activeCount: 2,
        agents: [botHome, liveCurrentFolderWorker]
      }
    }

    const merged = mergeBotChatTreeWorkersForHost({
      hostId: 'mac',
      entries: [botHome, liveCurrentFolderWorker],
      chatTrees,
      worktreeInfo,
      hosts: [makeHost()],
      botIndex,
      now: NOW,
      relayedLabels: new Map([['mac\nruntime:linux-srv', 'Linux Server']])
    })
    // Bot Home + enriched liveCurrentFolderWorker + synthetic needs-you (relayed) + synthetic auto-released recent
    expect(merged).toHaveLength(4)
    const enrichedLive = merged.find((entry) => entry.agent.paneKey === 'tab-w1:leaf-1')
    expect(enrichedLive?.dispatchId).toBe('disp-live-1')
    expect(enrichedLive?.workerBot?.id).toBe('bot-atlas')

    const relayedSynthetic = merged.find((entry) => entry.dispatchId === 'disp-linux-2')
    expect(relayedSynthetic?.executionHost).toEqual({
      id: 'runtime:linux-srv',
      label: 'Linux Server'
    })

    // Build Command Model with showWorkers: true
    const model = buildActivityCommandModel(
      {
        hosts: [makeHost()],
        hostStates: { mac: 'connected' },
        worktreeInfo,
        now: NOW,
        marks: {},
        statusByRowKey: new Map(),
        lastMessageCache: new Map(),
        botIndex,
        botChatTrees: chatTrees,
        relayedLabels: new Map([['mac\nruntime:linux-srv', 'Linux Server']])
      },
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )

    // Bot Home is idle -> goes to collapsedRows, WITHOUT dragging any Bot Workers into collapsedRows!
    expect(model.collapsedRows.map((r) => r.entry.agent.paneKey)).toEqual([botHomePane])
    expect(model.collapsedRows[0]?.workers).toEqual([])

    const needsYouSection = model.sections.find((s) => s.kind === 'needs-you')
    const workingSection = model.sections.find((s) => s.kind === 'working')
    const recentSection = model.sections.find((s) => s.kind === 'recent')

    expect(needsYouSection?.data).toHaveLength(1)
    expect(needsYouSection?.data[0]?.dispatchId).toBe('disp-linux-2')
    expect(needsYouSection?.data[0]?.depth).toBe(0)
    expect(needsYouSection?.data[0]?.botRole).toBe('worker')
    expect(needsYouSection?.data[0]?.canCloseTab).toBe(false)

    expect(workingSection?.data).toHaveLength(1)
    expect(workingSection?.data[0]?.dispatchId).toBe('disp-live-1')
    expect(workingSection?.data[0]?.depth).toBe(0)
    expect(workingSection?.data[0]?.botRole).toBe('worker')
    expect(workingSection?.data[0]?.canCloseTab).toBe(false)

    expect(recentSection?.data).toHaveLength(1)
    expect(recentSection?.data[0]?.dispatchId).toBe('disp-released-3')
    expect(recentSection?.data[0]?.depth).toBe(0)
    expect(recentSection?.data[0]?.canCloseTab).toBe(false)
    expect(canSwipeRemoveActivityRow(recentSection!.data[0]!)).toBe(true)

    // Optional worker.chatSessionId from bots.chatTree populates botChatSessionId for dismissal only (synthetic/orcaSessionId unchanged)
    const workerWithChatSession: BotChatTreeWorker & { chatSessionId: string } = {
      key: 'released-chat-worker',
      title: 'Released structured worker',
      state: 'done',
      startedAt: NOW - 120_000,
      settledAt: NOW - 60_000,
      worktreeId: 'wt-released-chat',
      dispatchId: 'disp-released-chat',
      chatSessionId: 'worker-chat-sess-9'
    }
    const mergedWithChatSession = mergeBotChatTreeWorkersForHost({
      hostId: 'mac',
      entries: [],
      chatTrees: [
        {
          ...chatTrees[0]!,
          tree: {
            workspaceChats: {},
            chats: [
              {
                ...chatTrees[0]!.tree.chats[0]!,
                running: [],
                runningTotal: 0,
                finished: [workerWithChatSession],
                finishedTotal: 1
              }
            ]
          }
        }
      ],
      worktreeInfo,
      hosts: [makeHost()],
      botIndex,
      now: NOW
    })
    expect(mergedWithChatSession[0]?.synthetic).toBe(true)
    expect(mergedWithChatSession[0]?.botChatSessionId).toBe('worker-chat-sess-9')
    expect(mergedWithChatSession[0]?.agent.orcaSessionId).toBeUndefined()

    // showWorkers: false hides working & recent workers, keeping needs-you workers only
    const hiddenWorkersModel = buildActivityCommandModel(
      {
        hosts: [makeHost()],
        hostStates: { mac: 'connected' },
        worktreeInfo,
        now: NOW,
        marks: {},
        statusByRowKey: new Map(),
        lastMessageCache: new Map(),
        botIndex,
        botChatTrees: chatTrees,
        relayedLabels: new Map([['mac\nruntime:linux-srv', 'Linux Server']])
      },
      {
        view: { ...DEFAULT_AGENT_LIST_VIEW, showWorkers: false },
        statusFilter: 'all',
        hostFilter: null,
        query: ''
      }
    )
    expect(hiddenWorkersModel.sections.map((s) => s.kind)).toEqual(['needs-you'])
    expect(hiddenWorkersModel.sections[0]?.data.map((r) => r.dispatchId)).toEqual(['disp-linux-2'])
  })

  it('degrades silently with 1 probe RPC when host does not support bots.chatTree', async () => {
    const requestedBotIds: string[] = []
    const client: RpcClient = {
      sendRequest: vi.fn(async (_method: string, params: unknown): Promise<RpcResponse> => {
        if (
          typeof params === 'object' &&
          params !== null &&
          'botId' in params &&
          typeof params.botId === 'string'
        ) {
          requestedBotIds.push(params.botId)
        }
        return {
          id: 'req-1',
          ok: false,
          error: { code: 'method_not_found', message: 'Unknown method' }
        }
      }),
      subscribe: vi.fn(() => () => {}),
      updateTerminalSubscriptionViewport: vi.fn(),
      getState: () => 'connected',
      getReconnectAttempt: () => 0,
      getLastConnectedAt: () => 1,
      onStateChange: () => () => {},
      notifyForeground: () => {},
      close: () => {}
    }

    const result = await homeBotChatTreesQuery.fetch!(
      client,
      { exec: 'local' },
      { botIds: JSON.stringify(['b1', 'b2', 'b3']) },
      undefined,
      { live: false, previousFromStore: false, hostId: 'mac' }
    )
    expect(requestedBotIds).toEqual(['b1'])
    expect(result.unsupported).toBe(true)
    expect(result.treesByBotId).toEqual({})
  })

  it('opens live PTY/canonical rows directly and routes dispatchId/synthetic/non-canonical workers via locateBotItemWorker', async () => {
    const calls: { method: string; executionHost?: string }[] = []
    let failLocate = false
    const client: RpcClient = {
      sendRequest: vi.fn(
        async (
          method: string,
          _params?: unknown,
          options?: { envelope?: { executionHost?: string } }
        ): Promise<RpcResponse> => {
          calls.push({ method, executionHost: options?.envelope?.executionHost })
          if (method === 'orchestration.partyOpen') {
            if (failLocate) {
              return { id: 'req-1', ok: true, result: { location: null, lost: 'terminal' } }
            }
            return {
              id: 'req-1',
              ok: true,
              result: {
                location: {
                  kind: 'chat',
                  sessionId: 'sess-resolved',
                  worktreeId: 'wt-resolved'
                }
              }
            }
          }
          if (method === 'agentSession.reveal') {
            return {
              id: 'req-2',
              ok: true,
              result: {
                ok: true,
                sessionId: 'sess-resolved',
                workspaceId: 'wt-resolved',
                agent: 'claude',
                readable: true
              }
            }
          }
          if (method === 'session.tabs.list') {
            return {
              id: 'req-3',
              ok: true,
              result: {
                tabs: [
                  {
                    type: 'agent-session',
                    id: 'structured-agent-session-sess-resolved',
                    sessionId: 'sess-resolved',
                    agent: 'claude'
                  }
                ]
              }
            }
          }
          if (method === 'session.tabs.activate') {
            return { id: 'req-4', ok: true, result: { activated: true } }
          }
          return { id: 'req-err', ok: false, error: { code: 'unknown', message: 'unexpected' } }
        }
      ),
      subscribe: vi.fn(() => () => {}),
      updateTerminalSubscriptionViewport: vi.fn(),
      carriesRpcEnvelope: () => true,
      getState: () => 'connected',
      getReconnectAttempt: () => 0,
      getLastConnectedAt: () => 1,
      onStateChange: () => () => {},
      notifyForeground: () => {},
      close: () => {}
    }

    const openMobileSession = vi.fn()
    const showToast = vi.fn()

    const livePtyWorker: ActivityCommandRow = {
      key: 'mac:t1:l1',
      hostId: 'mac',
      entry: makeEntry('t1:l1', {
        dispatchId: 'd1',
        agent: makeAgent('t1:l1', { hasLivePty: true })
      }),
      title: 'Live PTY',
      forked: false,
      dotState: 'working',
      timeAt: NOW,
      stale: false,
      offline: false,
      unread: false,
      clearable: false,
      depth: 0,
      reason: null,
      stopping: false,
      locallyCleared: false,
      dispatchId: 'd1',
      canCloseTab: false,
      naturalPartition: 'working',
      naturalSubRank: 0,
      workers: []
    }
    expect(shouldResolveWorkerByDispatch(livePtyWorker)).toBe(false)

    await openActivityRowSession({
      row: livePtyWorker,
      withPane: true,
      clients: [{ hostId: 'mac', client }],
      openMobileSession,
      showToast,
      current: () => true
    })
    expect(calls).toEqual([])
    expect(openMobileSession).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId: 'mac',
        worktreeId: 'wt-1',
        paneKey: 't1:l1',
        standalone: true
      })
    )

    // Non-canonical structworker_ / synthetic relayed row goes through dispatch locator
    openMobileSession.mockClear()
    const syntheticWorker: ActivityCommandRow = {
      ...livePtyWorker,
      key: 'mac:runtime:wsl:bot-worker:dispatch:d2',
      synthetic: true,
      dispatchId: 'd2',
      entry: makeEntry('structworker_abc', {
        worktreeId: '',
        dispatchId: 'd2',
        synthetic: true,
        executionHost: { id: 'runtime:wsl', label: 'Ubuntu' },
        agent: makeAgent('structworker_abc')
      })
    }
    expect(shouldResolveWorkerByDispatch(syntheticWorker)).toBe(true)

    await openActivityRowSession({
      row: syntheticWorker,
      withPane: true,
      clients: [{ hostId: 'mac', client }],
      openMobileSession,
      showToast,
      current: () => true
    })
    expect(calls[0]).toEqual({ method: 'orchestration.partyOpen', executionHost: 'runtime:wsl' })
    expect(openMobileSession).toHaveBeenCalledWith({
      hostId: 'mac',
      worktreeId: 'wt-resolved',
      name: 'worker-wt',
      executionHost: 'runtime:wsl',
      standalone: true,
      paneKey: chatPaneKey('sess-resolved')
    })

    // neverStarted shows clear toast and skips navigation/RPC
    openMobileSession.mockClear()
    calls.length = 0
    await openActivityRowSession({
      row: { ...syntheticWorker, neverStarted: true },
      withPane: true,
      clients: [{ hostId: 'mac', client }],
      openMobileSession,
      showToast,
      current: () => true
    })
    expect(openMobileSession).not.toHaveBeenCalled()
    expect(calls).toEqual([])
    expect(showToast).toHaveBeenCalledWith('This worker failed before a session started.')

    // Unrecoverable locate failure surfaces toast without white navigation, and workspace-missing triggers immediate refresh
    failLocate = true
    const refetchHostAgents = vi.fn(async () => {})
    const missingClient: RpcClient = {
      ...client,
      sendRequest: vi.fn(async (method: string): Promise<RpcResponse> => {
        if (method === 'orchestration.partyOpen') {
          return {
            id: 'req-missing-1',
            ok: true,
            result: {
              location: { kind: 'chat', sessionId: 'sess-gone', worktreeId: 'wt-gone' }
            }
          }
        }
        if (method === 'agentSession.reveal') {
          return {
            id: 'req-missing-2',
            ok: true,
            result: { ok: false, refusal: { code: 'agent_session_workspace_removed' } }
          }
        }
        return { id: 'req-err', ok: false, error: { code: 'unknown', message: 'unexpected' } }
      })
    }
    await openActivityRowSession({
      row: syntheticWorker,
      withPane: true,
      clients: [{ hostId: 'mac', client: missingClient }],
      openMobileSession,
      showToast,
      refetchHostAgents,
      current: () => true
    })
    expect(openMobileSession).not.toHaveBeenCalled()
    expect(showToast).toHaveBeenCalledWith('The worktree was deleted.')
    expect(refetchHostAgents).toHaveBeenCalledWith('mac', 'runtime:wsl')
  })
})
