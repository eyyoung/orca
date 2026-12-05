import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AgentSessionStatusSummary } from '../../../../src/shared/agent-session/agent-session-wire'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import { MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY } from '../../../../src/shared/remote-runtime/relay/mobile-desktop-relay-contract'
import type { MobileRelayHost } from '../../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import { SESSION_TABS_TAB_DELTA_RUNTIME_CAPABILITY } from '../../../../src/shared/remote-runtime/protocol/session-tabs-runtime-capabilities'
import { createSessionTabsTabDeltaEncoder } from '../../../../src/shared/remote-runtime/session-graph/session-tabs-tab-delta'
import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import {
  homeGlobalSessionKey,
  homeSessionTargetKey,
  type HomeGlobalSessionItem
} from './home-global-session-types'
import { HomeSessionsCacheStore } from './home-sessions-cache'
import {
  homeSessionTabsFeed,
  selectHomeSessionTargets,
  type HomeSessionTabsFeedSnapshot
} from './home-session-tabs-feed'
import {
  setHomeSessionsDeviceStoreForTest,
  type HomeSessionsDeviceStore
} from './home-sessions-store'
import {
  applyHeldSessionOrder,
  buildHomeSessionUndoRestore,
  fuseTargetGlobalSessions,
  mergeHomeSessionUndoBatch,
  planHomeSessionsCompleted,
  projectHomeGlobalSessions
} from './project-home-global-sessions'

function createMemoryDeviceStore(): HomeSessionsDeviceStore {
  const data = new Map<string, string>()
  const slot = (hostId: string, table: string, key: string) => `${hostId}::${table}::${key}`
  return {
    async read(hostId, table, keys) {
      return {
        status: 'ok' as const,
        values: keys.map((key) => data.get(slot(hostId, table, key)) ?? null)
      }
    },
    async write(hostId, table, ops) {
      for (const op of ops) {
        const k = slot(hostId, table, op.key)
        if (op.value === null) {
          data.delete(k)
        } else {
          data.set(k, op.value)
        }
      }
      return { written: true as const }
    }
  }
}

function makeFakeRpcClient(options?: {
  onRequest?: (method: string, params: unknown) => Promise<RpcResponse> | RpcResponse
  onSubscribe?: (method: string, params: unknown, onData: (frame: unknown) => void) => () => void
}): { client: RpcClient; setState: (state: ConnectionState) => void } {
  let state: ConnectionState = 'connected'
  let generation = 1
  const listeners = new Set<(next: ConnectionState) => void>()
  const client: RpcClient = {
    sendRequest: async (method, params) =>
      (await options?.onRequest?.(method, params)) ?? {
        id: '1',
        ok: false,
        error: { code: 'method_not_found', message: 'not implemented' }
      },
    subscribe: (method, params, onData) =>
      options?.onSubscribe?.(method, params, onData) ?? (() => {}),
    updateTerminalSubscriptionViewport: () => {},
    getState: () => state,
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => 1_000,
    getGeneration: () => generation,
    onStateChange: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    notifyForeground: () => {},
    close: () => {}
  }
  return {
    client,
    setState: (next) => {
      state = next
      if (next === 'connected') {
        generation += 1
      }
      listeners.forEach((l) => l(next))
    }
  }
}

function makeWorktree(overrides: Partial<Worktree> = {}): Worktree {
  return {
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
  }
}

function makeAgentRow(overrides: Partial<RuntimeWorktreeAgentRow> = {}): RuntimeWorktreeAgentRow {
  return {
    paneKey: 'tab-1:11111111-1111-4111-8111-111111111111',
    parentPaneKey: null,
    state: 'done',
    agentType: 'claude',
    prompt: 'Implement feature',
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: 'All checks passed',
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: 5_000,
    updatedAt: 5_000,
    ...overrides
  }
}

describe('multi-host & relayed host deduplication', () => {
  it('includes ready relayed children, excludes directly paired duplicates and second desktop relays, and skips non-ready relays', () => {
    const mac = makeFakeRpcClient().client
    const win = makeFakeRpcClient().client
    const linuxDirect = makeFakeRpcClient().client

    const relayed = new Map<string, readonly MobileRelayHost[]>([
      [
        'host-win',
        [
          {
            hostId: 'runtime:wsl',
            label: 'WSL Ubuntu',
            health: 'available',
            relay: 'ready',
            installationId: 'inst-wsl'
          },
          {
            // Already paired directly as host-linux -> must be deduplicated!
            hostId: 'runtime:linux-dup',
            label: 'Linux Direct',
            health: 'available',
            relay: 'ready',
            installationId: 'inst-linux'
          },
          {
            hostId: 'runtime:old-box',
            label: 'Old Box',
            health: 'available',
            relay: 'update-needed',
            installationId: 'inst-old'
          }
        ]
      ],
      [
        'host-mac',
        [
          {
            // Same WSL installation relayed by a second desktop -> first desktop wins!
            hostId: 'runtime:wsl-via-mac',
            label: 'WSL Ubuntu (via Mac)',
            health: 'available',
            relay: 'ready',
            installationId: 'inst-wsl'
          },
          {
            hostId: 'runtime:mac-child',
            label: 'GPU Box',
            health: 'available',
            relay: 'ready',
            installationId: 'inst-gpu'
          }
        ]
      ]
    ])

    const targets = selectHomeSessionTargets({
      pairedHosts: [
        {
          id: 'host-win',
          name: 'Windows',
          client: win,
          connected: true,
          installationId: 'inst-win',
          capabilities: [MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY]
        },
        {
          id: 'host-mac',
          name: 'MacBook',
          client: mac,
          connected: true,
          installationId: 'inst-mac',
          capabilities: [MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY]
        },
        {
          id: 'host-linux',
          name: 'Linux Server',
          client: linuxDirect,
          connected: true,
          installationId: 'inst-linux',
          capabilities: []
        }
      ],
      relayedHostsByPairedHostId: relayed
    })

    expect(targets.map((t) => `${t.hostId}|${t.executionHostId}`)).toEqual([
      'host-win|local',
      'host-win|runtime:wsl',
      'host-mac|local',
      'host-mac|runtime:mac-child',
      'host-linux|local'
    ])
    expect(targets[1]?.isRelayed).toBe(true)
    expect(targets[1]?.parentClient).toBe(win)
    expect(targets[1]?.client).not.toBe(win)
  })
})

describe('homeSessionTabsFeed subscribeAll + delta decoding + listAll fallback', () => {
  it('subscribes without scope filter, decodes tabsDelta updates, and falls back to listAll when subscribeAll is unavailable', async () => {
    const encoder = createSessionTabsTabDeltaEncoder([SESSION_TABS_TAB_DELTA_RUNTIME_CAPABILITY])
    const subscribeCalls: { method: string; params: unknown }[] = []
    let emitFrame: ((frame: unknown) => void) | null = null
    const pushFrame = (frame: unknown): void => {
      emitFrame?.(frame)
    }

    const { client } = makeFakeRpcClient({
      onSubscribe: (method, params, onData) => {
        subscribeCalls.push({ method, params })
        emitFrame = onData
        return () => {}
      }
    })

    const feed = homeSessionTabsFeed(client)
    const stop = feed.subscribe(() => {})
    expect(subscribeCalls).toEqual([{ method: 'session.tabs.subscribeAll', params: {} }])

    const initialTab = {
      type: 'agent-session',
      id: 'tab-chat-1',
      title: 'Initial chat',
      sessionId: 'sess-1',
      agent: 'claude',
      isActive: true
    }
    const censusSnap = encoder.full({
      worktree: 'wt-1',
      snapshotVersion: 1,
      activeTabId: 'tab-chat-1',
      tabs: [initialTab]
    })
    pushFrame({ type: 'snapshots', authoritative: true, snapshots: [censusSnap] })
    expect(feed.getSnapshot().ready).toBe(true)
    expect(feed.getSnapshot().authoritative).toBe(true)
    expect(feed.getSnapshot().snapshotsByWorktree.get('wt-1')?.tabs).toHaveLength(1)

    // Delta frame reuses tab index 0 and adds a second terminal agent tab.
    const termTab = {
      type: 'terminal',
      id: 'term-1',
      parentTabId: 'term-1',
      leafId: '11111111-1111-4111-8111-111111111111',
      title: 'codex',
      launchAgent: 'codex',
      isActive: false
    }
    const deltaUpdate = encoder.update({
      worktree: 'wt-1',
      snapshotVersion: 2,
      activeTabId: 'tab-chat-1',
      tabs: [initialTab, termTab]
    })
    expect('tabsDelta' in deltaUpdate).toBe(true)
    pushFrame({ type: 'updated', ...deltaUpdate })
    expect(feed.getSnapshot().snapshotsByWorktree.get('wt-1')?.tabs).toHaveLength(2)
    stop()

    // Fallback test when subscribeAll is refused with method_not_found.
    const listAllCalls: string[] = []
    const fallbackClient = makeFakeRpcClient({
      onSubscribe: (_method, _params, onData) => {
        queueMicrotask(() =>
          onData({ type: 'error', error: { code: 'method_not_found', message: 'not found' } })
        )
        return () => {}
      },
      onRequest: (method) => {
        listAllCalls.push(method)
        return {
          id: '1',
          ok: true,
          result: {
            snapshots: [
              {
                worktree: 'wt-2',
                snapshotVersion: 1,
                activeTabId: 't-2',
                tabs: [initialTab]
              }
            ]
          }
        }
      }
    }).client

    const fallbackFeed = homeSessionTabsFeed(fallbackClient)
    const stopFallback = fallbackFeed.subscribe(() => {})
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(listAllCalls).toEqual(['session.tabs.listAll'])
    expect(fallbackFeed.getSnapshot().ready).toBe(true)
    expect(fallbackFeed.getSnapshot().snapshotsByWorktree.get('wt-2')?.tabs).toHaveLength(1)
    stopFallback()
  })
})

describe('5-source fusion, cache resilience, filtering, auto-reopen, Undo, and held order', () => {
  beforeEach(() => {
    setHomeSessionsDeviceStoreForTest(createMemoryDeviceStore())
  })

  afterEach(() => {
    setHomeSessionsDeviceStoreForTest(undefined)
  })

  it('keeps idle/sleeping/unlisted sessions (no activity.listed truncation), uses host lastMessageAt, and applies bot/child filters correctly', () => {
    const localHost: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
    const hostTarget = {
      targetKey: homeSessionTargetKey('host-1', localHost),
      hostId: 'host-1',
      executionHostId: localHost,
      hostLabel: 'MacBook',
      isRelayed: false,
      connected: true
    }

    const sleepingChatId = 'chat-sleep'
    const sleepingChatPane = chatPaneKey(sleepingChatId)
    const unlistedTermPane = 'tab-term:11111111-1111-4111-8111-111111111111'
    const quietWorkerPane = 'tab-w1:22222222-2222-4222-8222-222222222222'
    const blockedWorkerPane = 'tab-w2:33333333-3333-4333-8333-333333333333'
    const botChatId = 'chat-bot'

    const tabsSnapshot: HomeSessionTabsFeedSnapshot = {
      ready: true,
      authoritative: true,
      unavailable: false,
      connectionEpoch: '1:1000',
      snapshotsByWorktree: new Map([
        [
          'wt-main',
          {
            worktree: 'wt-main',
            snapshotVersion: 1,
            activeTabId: 't-sleep',
            tabs: [
              {
                type: 'agent-session',
                id: 't-sleep',
                title: 'Sleeping chat',
                sessionId: sleepingChatId,
                agent: 'claude',
                isActive: true
              },
              {
                type: 'terminal',
                id: 'tab-term',
                parentTabId: 'tab-term',
                leafId: '11111111-1111-4111-8111-111111111111',
                title: 'Done terminal',
                terminal: 'pty-1',
                launchAgent: 'codex',
                isActive: false
              },
              {
                type: 'terminal',
                id: 'tab-plain-shell',
                parentTabId: 'tab-plain-shell',
                leafId: '99999999-9999-4999-8999-999999999999',
                title: 'zsh',
                terminal: 'pty-shell',
                isActive: false
              },
              {
                type: 'terminal',
                id: 'tab-w1',
                parentTabId: 'tab-w1',
                leafId: '22222222-2222-4222-8222-222222222222',
                title: 'Quiet worker',
                terminal: 'pty-w1',
                launchAgent: 'claude',
                isActive: false
              },
              {
                type: 'terminal',
                id: 'tab-w2',
                parentTabId: 'tab-w2',
                leafId: '33333333-3333-4333-8333-333333333333',
                title: 'Blocked worker',
                terminal: 'pty-w2',
                launchAgent: 'claude',
                isActive: false
              }
            ]
          }
        ],
        [
          'wt-bot-child',
          {
            worktree: 'wt-bot-child',
            snapshotVersion: 1,
            activeTabId: 't-bot',
            tabs: [
              {
                type: 'agent-session',
                id: 't-bot',
                title: 'Bot thread',
                sessionId: botChatId,
                agent: 'claude',
                isActive: true
              }
            ]
          }
        ]
      ])
    }

    const structuredStatus = new Map<string, AgentSessionStatusSummary>([
      [
        sleepingChatId,
        {
          sessionId: sleepingChatId,
          workspaceId: 'wt-main',
          agent: 'claude',
          status: 'idle',
          latestPrompt: 'Summarize PR',
          lastAssistantMessage: 'Summary ready',
          sleptAt: 9_000,
          updatedAt: 9_500,
          statusStartedAt: 8_000,
          lastMessageAt: 9_200
        }
      ]
    ])

    const worktrees: Worktree[] = [
      makeWorktree({
        worktreeId: 'wt-main',
        repo: 'orca',
        branch: 'main',
        isMainWorktree: true,
        agents: [
          makeAgentRow({
            paneKey: unlistedTermPane,
            state: 'done',
            stateStartedAt: 6_000,
            // Explicitly unlisted by desktop Activity inbox — MUST still appear in Global Sessions!
            activity: { listed: false }
          }),
          makeAgentRow({
            paneKey: quietWorkerPane,
            parentPaneKey: sleepingChatPane,
            state: 'working',
            stateStartedAt: 7_000,
            updatedAt: 9_900
          }),
          makeAgentRow({
            paneKey: blockedWorkerPane,
            parentPaneKey: sleepingChatPane,
            state: 'blocked',
            stateStartedAt: 7_500,
            updatedAt: 9_900
          })
        ]
      }),
      makeWorktree({
        worktreeId: 'folder:wt-bot-home',
        repo: '',
        branch: '',
        displayName: 'Ops Bot',
        botHome: true,
        bot: 'bot-ops'
      }),
      makeWorktree({
        worktreeId: 'wt-bot-child',
        repo: 'orca',
        branch: 'bot/fix',
        displayName: 'bot-fix',
        isMainWorktree: false
      })
    ]

    const fused = fuseTargetGlobalSessions({
      target: hostTarget,
      tabsSnapshot,
      structuredStatusBySessionId: structuredStatus,
      worktrees,
      // Lineage links wt-bot-child to wt-bot-home so it is classified as a bot session.
      lineage: {
        lineage: {},
        workspaceLineage: {
          'worktree:wt-bot-child': {
            childWorkspaceKey: 'worktree:wt-bot-child',
            parentWorkspaceKey: 'folder:wt-bot-home',
            origin: 'orchestration',
            capture: { source: 'orchestration-context', confidence: 'explicit' },
            createdAt: 1_000
          }
        }
      },
      getCompletedAt: () => undefined,
      now: 10_000
    })

    // Plain shell is omitted; sleeping chat, unlisted terminal, both workers, and bot chat are fused.
    expect(fused.map((item) => item.paneKey)).toEqual([
      sleepingChatPane,
      unlistedTermPane,
      quietWorkerPane,
      blockedWorkerPane,
      chatPaneKey(botChatId)
    ])
    const sleepingItem = fused.find((item) => item.paneKey === sleepingChatPane)!
    expect(sleepingItem.sleeping).toBe(true)
    expect(sleepingItem.sortAt).toBe(9_200)
    expect(sleepingItem.reopenActivityAt).toBe(9_200)

    // Default projection hides Bot sessions and non-alerting child workers, while auto-keeping alerting child workers.
    const defaultProj = projectHomeGlobalSessions({
      targets: [hostTarget],
      liveSessionsByTargetKey: new Map([[hostTarget.targetKey, fused]]),
      cachedTargetsByKey: new Map(),
      getCompletedAt: () => undefined
    })
    expect(defaultProj.activeSessions.map((item) => item.paneKey)).toEqual([
      sleepingChatPane,
      blockedWorkerPane,
      unlistedTermPane
    ])

    // Toggling showBotSessions & showChildAgents reveals both.
    const allShown = projectHomeGlobalSessions({
      targets: [hostTarget],
      liveSessionsByTargetKey: new Map([[hostTarget.targetKey, fused]]),
      cachedTargetsByKey: new Map(),
      getCompletedAt: () => undefined,
      filters: { showBotSessions: true, showChildAgents: true }
    })
    expect(allShown.activeSessions).toHaveLength(5)
  })

  it('retains cold-start cached sessions as stale:true without fake live alerts and replaces in-place per host on first live frame', async () => {
    const localHost: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
    const hostA = {
      targetKey: homeSessionTargetKey('host-a', localHost),
      hostId: 'host-a',
      executionHostId: localHost,
      hostLabel: 'Mac',
      isRelayed: false,
      connected: true
    }
    const hostB = {
      targetKey: homeSessionTargetKey('host-b', localHost),
      hostId: 'host-b',
      executionHostId: localHost,
      hostLabel: 'Linux',
      isRelayed: false,
      connected: false
    }

    const sessionA: HomeGlobalSessionItem = {
      key: homeGlobalSessionKey(hostA.targetKey, chatPaneKey('a-1')),
      paneKey: chatPaneKey('a-1'),
      targetKey: hostA.targetKey,
      hostId: hostA.hostId,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      hostLabel: 'Mac',
      isRelayed: false,
      kind: 'agent-session',
      sessionId: 'a-1',
      tabId: 'tab-a1',
      leafId: null,
      worktreeId: 'wt-a',
      worktreeDisplayName: 'orca',
      repo: 'orca',
      branch: 'main',
      isMainWorktree: true,
      isFolderWorkspace: false,
      worktreeSubLabel: null,
      agentType: 'claude',
      title: 'Old Mac task',
      preview: 'Running tests',
      forked: false,
      status: 'blocked',
      needsAttention: true,
      unread: true,
      sleeping: false,
      stale: false,
      offline: false,
      isChildAgent: false,
      isBotSession: false,
      bot: null,
      parentPaneKey: null,
      createdAt: 1_000,
      sortAt: 5_000,
      reopenActivityAt: 5_000,
      completedAt: null,
      isCompleted: false
    }
    const sessionB: HomeGlobalSessionItem = {
      ...sessionA,
      key: homeGlobalSessionKey(hostB.targetKey, chatPaneKey('b-1')),
      paneKey: chatPaneKey('b-1'),
      targetKey: hostB.targetKey,
      hostId: hostB.hostId,
      hostLabel: 'Linux',
      sessionId: 'b-1',
      title: 'Linux server task',
      status: 'working',
      needsAttention: false,
      sortAt: 4_000,
      reopenActivityAt: 4_000
    }

    // Write snapshots from previous launch.
    const prevCache = new HomeSessionsCacheStore()
    prevCache.recordLiveTargetSessions({
      targetKey: hostA.targetKey,
      hostId: hostA.hostId,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      hostLabel: 'Mac',
      isRelayed: false,
      sessions: [sessionA]
    })
    prevCache.recordLiveTargetSessions({
      targetKey: hostB.targetKey,
      hostId: hostB.hostId,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      hostLabel: 'Linux',
      isRelayed: false,
      sessions: [sessionB]
    })
    await prevCache.flushHost('host-a')
    await prevCache.flushHost('host-b')

    // Cold launch: new store hydrates both hosts with zero live frames yet.
    const coldCache = new HomeSessionsCacheStore()
    await coldCache.hydrateHosts(['host-a', 'host-b'])

    const coldProjection = projectHomeGlobalSessions({
      targets: [hostA, hostB],
      liveSessionsByTargetKey: new Map(),
      cachedTargetsByKey: coldCache.getSnapshot().targetsByKey,
      getCompletedAt: () => undefined
    })
    // Sessions are NOT emptied to [], and both are stale:true with quiet status and zero fake attention/unread.
    expect(coldProjection.activeSessions).toHaveLength(2)
    expect(coldProjection.activeSessions.every((s) => s.stale === true)).toBe(true)
    expect(coldProjection.activeSessions.every((s) => s.status === 'idle')).toBe(true)
    expect(coldProjection.activeSessions.every((s) => s.needsAttention === false)).toBe(true)
    expect(coldProjection.activeSessions.every((s) => s.unread === false)).toBe(true)
    expect(coldProjection.needsAttentionCount).toBe(0)

    // First live frame arrives for hostA ONLY -> hostA replaced in-place (stale:false), hostB stays stale:true!
    const liveA: HomeGlobalSessionItem = {
      ...sessionA,
      title: 'Fresh Mac task',
      status: 'working',
      needsAttention: false,
      stale: false,
      sortAt: 9_000
    }
    const partialLive = projectHomeGlobalSessions({
      targets: [hostA, hostB],
      liveSessionsByTargetKey: new Map([[hostA.targetKey, [liveA]]]),
      cachedTargetsByKey: coldCache.getSnapshot().targetsByKey,
      getCompletedAt: () => undefined
    })
    expect(
      partialLive.activeSessions.map((s) => ({ title: s.title, stale: s.stale, status: s.status }))
    ).toEqual([
      { title: 'Fresh Mac task', stale: false, status: 'working' },
      { title: 'Linux server task', stale: true, status: 'idle' }
    ])
  })

  it('supports auto-reopen on new activity, merged idempotent 5s Undo batch, and mergeHeldOrder stability', () => {
    const localHost: ExecutionHostId = LOCAL_EXECUTION_HOST_ID
    const hostTarget = {
      targetKey: homeSessionTargetKey('host-1', localHost),
      hostId: 'host-1',
      executionHostId: localHost,
      hostLabel: 'Mac',
      isRelayed: false,
      connected: true
    }
    const chatId = 'chat-reopen'
    const paneKey = chatPaneKey(chatId)
    const tabs: HomeSessionTabsFeedSnapshot = {
      ready: true,
      authoritative: true,
      unavailable: false,
      connectionEpoch: '1:1000',
      snapshotsByWorktree: new Map([
        [
          'wt-1',
          {
            worktree: 'wt-1',
            snapshotVersion: 1,
            activeTabId: 't-1',
            tabs: [
              {
                type: 'agent-session',
                id: 't-1',
                title: 'Reopenable chat',
                sessionId: chatId,
                agent: 'claude',
                isActive: true
              }
            ]
          }
        ]
      ])
    }

    const completedMarks = new Map<string, number>([[paneKey, 5_000]])
    const getCompletedAt = (_tk: string, pk: string) => completedMarks.get(pk)

    // Completed at 5_000 with lastMessageAt 4_000 -> stays completed.
    const completedRun = fuseTargetGlobalSessions({
      target: hostTarget,
      tabsSnapshot: tabs,
      structuredStatusBySessionId: new Map([
        [
          chatId,
          {
            sessionId: chatId,
            workspaceId: 'wt-1',
            agent: 'claude',
            status: 'idle',
            latestPrompt: 'Done',
            updatedAt: 4_000,
            statusStartedAt: 4_000,
            lastMessageAt: 4_000
          }
        ]
      ]),
      worktrees: [makeWorktree()],
      getCompletedAt,
      now: 6_000
    })
    expect(completedRun[0]?.isCompleted).toBe(true)

    // New message arrives at 6_500 > 5_000 -> automatically reopens!
    const reopenedRun = fuseTargetGlobalSessions({
      target: hostTarget,
      tabsSnapshot: tabs,
      structuredStatusBySessionId: new Map([
        [
          chatId,
          {
            sessionId: chatId,
            workspaceId: 'wt-1',
            agent: 'claude',
            status: 'idle',
            latestPrompt: 'Follow-up',
            updatedAt: 6_500,
            statusStartedAt: 6_500,
            lastMessageAt: 6_500
          }
        ]
      ]),
      worktrees: [makeWorktree()],
      getCompletedAt,
      now: 7_000
    })
    expect(reopenedRun[0]?.isCompleted).toBe(false)

    // 5s Undo batch planning + merging + idempotent restoration.
    const target1 = {
      key: homeGlobalSessionKey(hostTarget.targetKey, 'p1'),
      paneKey: 'p1',
      targetKey: hostTarget.targetKey,
      hostId: 'host-1',
      executionHostId: localHost,
      title: 'Session 1',
      reopenActivityAt: 1_000
    }
    const target2 = {
      key: homeGlobalSessionKey(hostTarget.targetKey, 'p2'),
      paneKey: 'p2',
      targetKey: hostTarget.targetKey,
      hostId: 'host-1',
      executionHostId: localHost,
      title: 'Session 2',
      reopenActivityAt: 2_000
    }
    const currentMarks = new Map<string, number>([['p2', 1_500]])
    const readCurrent = (_tk: string, pk: string) => currentMarks.get(pk)

    const plan1 = planHomeSessionsCompleted([target1], readCurrent, 10_000)
    currentMarks.set('p1', plan1.stampedAtByKey[target1.key])
    const batch1 = mergeHomeSessionUndoBatch(null, plan1, 10_000)

    const plan2 = planHomeSessionsCompleted([target2], readCurrent, 11_000)
    currentMarks.set('p2', plan2.stampedAtByKey[target2.key])
    const batch2 = mergeHomeSessionUndoBatch(batch1, plan2, 11_000)
    expect(batch2.expiresAt).toBe(16_000)

    // Simulate p1 being modified externally after the batch -> idempotent Undo only restores p2!
    currentMarks.set('p1', 99_999)
    const restorations = buildHomeSessionUndoRestore(batch2, readCurrent)
    expect(restorations).toEqual([{ target: target2, restoreAt: 1_500 }])

    // Held order keeps positions while engaged, removes departed rows, and inserts arrivals.
    const row = (id: string, sortAt: number): HomeGlobalSessionItem => ({
      ...reopenedRun[0]!,
      key: id,
      paneKey: id,
      sortAt
    })
    const initial = [row('a', 300), row('b', 200), row('c', 100)]
    const heldInit = applyHeldSessionOrder([], initial, false)
    const reordered = [row('c', 500), row('d', 400), row('a', 300)]
    const whileHeld = applyHeldSessionOrder(heldInit.orderedKeys, reordered, true)
    expect(whileHeld.orderedSessions.map((s) => s.key)).toEqual(['a', 'c', 'd'])
    const released = applyHeldSessionOrder(whileHeld.orderedKeys, reordered, false)
    expect(released.orderedSessions.map((s) => s.key)).toEqual(['c', 'd', 'a'])
  })
})
