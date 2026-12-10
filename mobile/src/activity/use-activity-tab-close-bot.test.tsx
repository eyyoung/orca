import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const storage = vi.hoisted(() => new Map<string, string>())

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storage.set(key, value)
    }),
    removeItem: vi.fn(async (key: string) => {
      storage.delete(key)
    })
  }
}))

vi.mock('react-native', () => ({
  Alert: { alert: vi.fn() },
  Platform: { OS: 'ios' },
  Pressable: 'Pressable',
  StyleSheet: {
    create: (styles: unknown) => styles,
    hairlineWidth: 1
  },
  Text: 'Text',
  View: 'View'
}))

import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../src/shared/bots/bot-sidebar-view'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { DEFAULT_AGENT_LIST_VIEW } from '../agents/agent-list-model'
import { phoneBotSchema, type PhoneBot } from '../bots/host-bots-operations'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import type { HostProfile } from '../host-catalog/host-profile'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import { buildActivityBotIndex, type ActivityBotIndex } from './activity-bot-index'
import { buildActivityCommandModel } from './activity-command-model'
import type { ActivityCommandRow } from './activity-row-builder'

const haptics = vi.hoisted(() => ({
  triggerMediumImpact: vi.fn(),
  triggerError: vi.fn()
}))

const modalSpy = vi.hoisted(
  (): {
    confirmProps: {
      visible: boolean
      title: string
      message?: string
      confirmLabel?: string
      destructive?: boolean
      onConfirm?: () => void
      onCancel: () => void
    } | null
  } => ({
    confirmProps: null
  })
)

vi.mock('../platform/haptics/haptics', () => haptics)
vi.mock('../components/sheets/ConfirmModal', () => ({
  ConfirmModal: (props: NonNullable<typeof modalSpy.confirmProps>) => {
    modalSpy.confirmProps = props
    return null
  }
}))

const { useActivityTabClose } = await import('./use-activity-tab-close')
const { getActivityDismissedSnapshot, resetActivityDismissedStoreForTests } =
  await import('./mobile-activity-dismissed-store')

let renderer: ReactTestRenderer | null = null

beforeEach(() => {
  vi.clearAllMocks()
  storage.clear()
  resetActivityDismissedStoreForTests()
  modalSpy.confirmProps = null
})

afterEach(() => {
  act(() => renderer?.unmount())
  renderer = null
})

function makeAgent(overrides: Partial<RuntimeWorktreeAgentRow> = {}): RuntimeWorktreeAgentRow {
  return {
    paneKey: 'structured-agent-session-s1:leaf',
    orcaSessionId: 's1',
    parentPaneKey: null,
    state: 'done',
    agentType: 'claude',
    prompt: 'Refactor pipeline',
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: 1000,
    updatedAt: 2000,
    ...overrides
  }
}

function makeEntry(overrides: Partial<HomeAgentEntry> = {}): HomeAgentEntry {
  return {
    worktreeId: 'wt-1',
    workspaceName: 'orca',
    repo: 'orca',
    branch: 'main',
    agent: makeAgent(),
    ...overrides
  }
}

function makeRow(overrides: Partial<ActivityCommandRow> = {}): ActivityCommandRow {
  const entry = overrides.entry ?? makeEntry()
  return {
    key: `mac:${entry.executionHost ? `${entry.executionHost.id}:` : ''}${entry.agent.paneKey}`,
    hostId: 'mac',
    entry,
    title: 'Refactor pipeline',
    forked: false,
    dotState: 'done',
    timeAt: 2000,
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

type RecordedCall = { method: string; params: unknown; executionHost?: string }

function makeFakeClient(
  handler: (method: string, params: unknown, executionHost?: string) => Promise<RpcResponse>
) {
  const calls: RecordedCall[] = []
  const client: RpcClient = {
    sendRequest: vi.fn(
      async (
        method: string,
        params?: unknown,
        options?: { envelope?: { executionHost?: string } }
      ) => {
        const executionHost = options?.envelope?.executionHost
        calls.push({ method, params, executionHost })
        return handler(method, params, executionHost)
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
  return { client, calls }
}

async function flushAsync(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve()
  }
}

describe('useActivityTabClose Bot close, multi-key dismiss, and Fail-Closed abort', () => {
  it('writes multi-key dismissActivityRows on Bot non-Home and live Bot Worker close so 8s hot child & 24h bots.chatTree synthetic rows never resurrect until new activity arrives', async () => {
    const bot = phoneBotSchema.parse({
      id: 'bot-atlas',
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
      chatSessionId: 'atlas-home-1',
      offerAnswers: {},
      acceptedOffers: {},
      shareViewer: null,
      sharedFrom: null
    })
    const computer: HomeComputerEntry = {
      key: 'mac\nlocal',
      pairedHostId: 'mac',
      executionHost: 'local',
      mode: 'live',
      readAt: 1000,
      answer: {
        kind: 'bots',
        enabled: true,
        bots: [bot],
        hideBotCreated: false,
        view: DEFAULT_BOT_SIDEBAR_VIEW,
        takesCreate: true,
        takesTemplates: false,
        waits: {},
        needsYou: {}
      }
    }
    const botIndex = buildActivityBotIndex([computer])
    const refetchHostAgents = vi.fn(async () => {})
    const addPending = vi.fn()
    let lastCloseParams: unknown = null

    const { client } = makeFakeClient(async (method, params) => {
      if (method === 'session.tabs.list') {
        return {
          id: 'req-tabs',
          ok: true,
          result: {
            tabs: [
              { type: 'agent-session', id: 'slot-home', sessionId: 'atlas-home-1' },
              { type: 'agent-session', id: 'slot-side', sessionId: 'side-1' },
              { type: 'agent-session', id: 'slot-worker', sessionId: 'worker-sess-1' }
            ]
          }
        }
      }
      if (method === 'session.tabs.close') {
        lastCloseParams = params
        return { id: 'req-close', ok: true, result: { closed: true } }
      }
      return { id: 'req-err', ok: false, error: { code: 'unexpected', message: method } }
    })

    let api!: ReturnType<typeof useActivityTabClose>
    function Harness() {
      api = useActivityTabClose({
        clients: [{ hostId: 'mac', client }],
        botIndex,
        refetchHostAgents,
        onAddPendingClosedKey: addPending,
        onRemovePendingClosedKey: vi.fn(),
        showToast: vi.fn()
      })
      return api.closeModal
    }
    await act(async () => {
      renderer = create(createElement(Harness))
    })

    // 1. Settled Bot non-Home side chat with minted slot paneKey (`agent-chat-tab-v1-...` + `orcaSessionId`)
    const sideRow = makeRow({
      key: 'mac:agent-chat-tab-v1-side',
      bot: { id: bot.id, name: bot.name, avatar: bot.avatar },
      botRole: 'home',
      entry: makeEntry({
        worktreeId: `folder:${bot.folderWorkspaceId}`,
        worktreeBotHome: true,
        agent: makeAgent({
          paneKey: 'agent-chat-tab-v1-side',
          orcaSessionId: 'side-1',
          state: 'done',
          stateStartedAt: 2000,
          updatedAt: 2000
        })
      })
    })
    await act(async () => {
      api.requestCloseTab(sideRow)
      await flushAsync()
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
      await flushAsync()
    })
    expect(lastCloseParams).toEqual({
      worktree: `id:folder:${bot.folderWorkspaceId}`,
      tabId: 'slot-side',
      reason: 'user'
    })
    const sideSnapshot = getActivityDismissedSnapshot()
    expect(sideSnapshot[sideRow.key]).toBeDefined()
    expect(sideSnapshot[`mac:${chatPaneKey('side-1')}`]).toBeDefined()

    // 2. Settled live non-synthetic Bot Worker (`worktree.ps` row -> switches to `bot-worker:dispatch:<id>` after close)
    const liveWorkerRow = makeRow({
      key: 'mac:structured-agent-session-worker-sess-1:leaf',
      bot: { id: bot.id, name: bot.name, avatar: bot.avatar },
      botRole: 'worker',
      dispatchId: 'disp-worker-1',
      entry: makeEntry({
        worktreeId: 'wt-worker-1',
        dispatchId: 'disp-worker-1',
        agent: makeAgent({
          paneKey: 'structured-agent-session-worker-sess-1:leaf',
          orcaSessionId: 'worker-sess-1',
          parentPaneKey: chatPaneKey('atlas-home-1'),
          state: 'done',
          stateStartedAt: 2000,
          updatedAt: 2000
        })
      })
    })
    await act(async () => {
      api.requestCloseTab(liveWorkerRow)
      await flushAsync()
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
      await flushAsync()
    })
    const workerSnapshot = getActivityDismissedSnapshot()
    expect(workerSnapshot[liveWorkerRow.key]).toBeDefined()
    expect(workerSnapshot['mac:bot-worker:dispatch:disp-worker-1']).toBeDefined()
    expect(workerSnapshot[`mac:${chatPaneKey('worker-sess-1')}`]).toBeDefined()

    // Simulate 8s hot-child retention in worktree.ps AND 24h synthetic switch in bots.chatTree: both remain hidden!
    const host: HostProfile = {
      id: 'mac',
      name: 'Mac',
      endpoint: 'https://example.invalid',
      deviceToken: 'tok',
      publicKeyB64: 'pub',
      lastConnected: 5000
    }
    const dismissedAt = workerSnapshot['mac:bot-worker:dispatch:disp-worker-1']!.dismissedAt
    const stillHiddenModel = buildActivityCommandModel(
      {
        hosts: [host],
        hostStates: { mac: 'connected' },
        worktreeInfo: {
          mac: {
            hostId: 'mac',
            totalWorktrees: 2,
            activeCount: 0,
            agents: [sideRow.entry]
          }
        },
        now: dismissedAt + 10_000,
        marks: {},
        dismissedMarks: workerSnapshot,
        statusByRowKey: new Map(),
        lastMessageCache: new Map(),
        botIndex,
        botChatTrees: [
          {
            hostId: 'mac',
            executionHostId: 'local',
            bot: { id: bot.id, name: bot.name, avatar: bot.avatar },
            homeWorktreeId: `folder:${bot.folderWorkspaceId}`,
            readAt: dismissedAt + 10_000,
            tree: {
              workspaceChats: {},
              chats: [
                {
                  chatId: bot.chatSessionId!,
                  title: 'Atlas',
                  origin: 'home',
                  live: 'idle',
                  lastActiveAt: 2000,
                  unread: false,
                  closed: false,
                  running: [],
                  runningTotal: 0,
                  finished: [
                    {
                      key: 'w1',
                      title: 'Worker task',
                      state: 'done',
                      startedAt: 1500,
                      settledAt: 2000,
                      worktreeId: 'wt-worker-1',
                      dispatchId: 'disp-worker-1'
                    }
                  ],
                  finishedTotal: 1,
                  failedTotal: 0
                }
              ]
            }
          }
        ]
      },
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )
    expect(stillHiddenModel.sections.flatMap((s) => s.data)).toEqual([])

    // New activity on the hidden side chat (`timeAt > dismissedAt`) resurfaces automatically
    const resurfacedModel = buildActivityCommandModel(
      {
        hosts: [host],
        hostStates: { mac: 'connected' },
        worktreeInfo: {
          mac: {
            hostId: 'mac',
            totalWorktrees: 1,
            activeCount: 1,
            agents: [
              {
                ...sideRow.entry,
                agent: {
                  ...sideRow.entry.agent,
                  state: 'working',
                  stateStartedAt: dismissedAt + 5_000,
                  updatedAt: dismissedAt + 5_000
                }
              }
            ]
          }
        },
        now: dismissedAt + 5_000,
        marks: {},
        dismissedMarks: workerSnapshot,
        statusByRowKey: new Map(),
        lastMessageCache: new Map(),
        botIndex
      },
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )
    expect(resurfacedModel.sections.flatMap((s) => s.data).map((r) => r.key)).toEqual([sideRow.key])
  })

  it('silently aborts without closing or dismissing when target resolves to protected Home tab or botIndex updates mid-confirm', async () => {
    const bot = phoneBotSchema.parse({
      id: 'bot-atlas',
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
      chatSessionId: 'atlas-home-1',
      offerAnswers: {},
      acceptedOffers: {},
      shareViewer: {
        accountId: 'acc',
        ownerName: 'Owner',
        ownerHomeSessionId: 'owner-home-1',
        teammates: []
      },
      sharedFrom: null
    })
    const makeBotIndexFor = (bots: readonly PhoneBot[]): ActivityBotIndex =>
      buildActivityBotIndex([
        {
          key: 'mac\nlocal',
          pairedHostId: 'mac',
          executionHost: 'local',
          mode: 'live',
          readAt: 1000,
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
      ])

    const { client, calls } = makeFakeClient(async (method) => {
      if (method === 'session.tabs.list') {
        return {
          id: 'req-tabs',
          ok: true,
          result: {
            tabs: [{ type: 'agent-session', id: 'slot-owner-home', sessionId: 'owner-home-1' }]
          }
        }
      }
      return { id: 'req-close', ok: true, result: { closed: true } }
    })

    let currentIndex = makeBotIndexFor([bot])
    let api!: ReturnType<typeof useActivityTabClose>
    function Harness({ index }: { index: ActivityBotIndex }) {
      api = useActivityTabClose({
        clients: [{ hostId: 'mac', client }],
        botIndex: index,
        refetchHostAgents: vi.fn(async () => {}),
        onAddPendingClosedKey: vi.fn(),
        onRemovePendingClosedKey: vi.fn(),
        showToast: vi.fn()
      })
      return api.closeModal
    }

    await act(async () => {
      renderer = create(createElement(Harness, { index: currentIndex }))
    })

    // Case 1: tabs list only contains protected ownerHomeSessionId tab matching candidate -> silent abort
    const collidingTabRow = makeRow({
      key: 'mac:slot-owner-home',
      bot: { id: bot.id, name: bot.name, avatar: bot.avatar },
      botRole: 'home',
      entry: makeEntry({
        worktreeId: `folder:${bot.folderWorkspaceId}`,
        worktreeBotHome: true,
        agent: makeAgent({
          paneKey: 'slot-owner-home',
          orcaSessionId: 'non-home-id',
          state: 'done'
        })
      })
    })
    await act(async () => {
      api.requestCloseTab(collidingTabRow)
      await flushAsync()
    })
    expect(calls.some((c) => c.method === 'session.tabs.list')).toBe(true)
    expect(modalSpy.confirmProps?.visible).toBe(false)
    expect(calls.some((c) => c.method === 'session.tabs.close')).toBe(false)
    expect(getActivityDismissedSnapshot()).toEqual({})

    // Case 2: row looks non-Home when modal opens (bot had no ownerHomeSessionId yet), then botIndex updates before Confirm
    const botWithoutOwner = phoneBotSchema.parse({ ...bot, shareViewer: null })
    currentIndex = makeBotIndexFor([botWithoutOwner])
    await act(async () => {
      renderer?.update(createElement(Harness, { index: currentIndex }))
    })
    const initiallyAllowedRow = makeRow({
      key: `mac:${chatPaneKey('owner-home-1')}`,
      bot: { id: bot.id, name: bot.name, avatar: bot.avatar },
      botRole: 'home',
      entry: makeEntry({
        worktreeId: `folder:${bot.folderWorkspaceId}`,
        worktreeBotHome: true,
        agent: makeAgent({
          paneKey: chatPaneKey('owner-home-1'),
          orcaSessionId: 'owner-home-1',
          state: 'done'
        })
      })
    })
    await act(async () => {
      api.requestCloseTab(initiallyAllowedRow)
      await flushAsync()
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)

    // botIndex now includes ownerHomeSessionId -> confirming must silently abort with 0 close RPCs
    currentIndex = makeBotIndexFor([bot])
    await act(async () => {
      renderer?.update(createElement(Harness, { index: currentIndex }))
    })
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
      await flushAsync()
    })
    expect(calls.some((c) => c.method === 'session.tabs.close')).toBe(false)
    expect(modalSpy.confirmProps?.visible).toBe(false)

    // Case 3: desktop already closed non-Home Bot conversation (only Home tab remains in session.tabs.list) -> single remove-missing ConfirmModal + multi-key dismiss
    const alreadyClosedSide = makeRow({
      key: 'mac:agent-chat-tab-v1-closed-side',
      bot: { id: bot.id, name: bot.name, avatar: bot.avatar },
      botRole: 'home',
      entry: makeEntry({
        worktreeId: `folder:${bot.folderWorkspaceId}`,
        worktreeBotHome: true,
        agent: makeAgent({
          paneKey: 'agent-chat-tab-v1-closed-side',
          orcaSessionId: 'closed-side-1',
          state: 'done'
        })
      })
    })
    await act(async () => {
      api.requestCloseTab(alreadyClosedSide)
      await flushAsync()
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    expect(modalSpy.confirmProps?.title).toBe('Remove missing session?')
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
      await flushAsync()
    })
    const closedSideSnap = getActivityDismissedSnapshot()
    expect(closedSideSnap[alreadyClosedSide.key]).toBeDefined()
    expect(closedSideSnap[`mac:${chatPaneKey('closed-side-1')}`]).toBeDefined()
  })
})
