import { describe, expect, it } from 'vitest'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../src/shared/bots/bot-sidebar-view'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { DEFAULT_AGENT_LIST_VIEW } from '../agents/agent-list-model'
import { phoneBotSchema, type PhoneBot } from '../bots/host-bots-operations'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import type { HostProfile } from '../host-catalog/host-profile'
import type {
  HomeAgentBot,
  HomeAgentEntry,
  HostWorktreeInfo
} from '../worktree/catalog/home-worktree-info'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { buildActivityBotIndex } from './activity-bot-index'
import type { HomeBotChatTreeEntry } from './activity-bot-workers'
import { buildActivityCommandModel } from './activity-command-model'
import { buildHostCommandRows, type ActivityCommandInput } from './activity-row-builder'

const NOW = 50_000_000

function hostProfile(id = 'mac', name = 'Mac'): HostProfile {
  return {
    id,
    name,
    endpoint: 'https://example.invalid',
    deviceToken: 'tok',
    publicKeyB64: 'pub',
    lastConnected: NOW
  }
}

function makeAgent(
  paneKey: string,
  overrides: Partial<RuntimeWorktreeAgentRow> = {}
): RuntimeWorktreeAgentRow {
  return {
    paneKey,
    parentPaneKey: null,
    state: 'done',
    agentType: 'claude',
    prompt: `Task ${paneKey}`,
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

function makeEntry(
  paneKey: string,
  worktreeId: string,
  overrides: Partial<HomeAgentEntry> = {}
): HomeAgentEntry {
  return {
    worktreeId,
    workspaceName: worktreeId,
    repo: 'orca',
    branch: 'main',
    agent: makeAgent(paneKey),
    ...overrides
  }
}

function makeWorktreeRow(worktreeId: string, overrides: Partial<Worktree> = {}): Worktree {
  return {
    worktreeId,
    repoId: 'repo-1',
    repo: 'orca',
    branch: 'main',
    displayName: worktreeId,
    path: `/work/${worktreeId}`,
    liveTerminalCount: 0,
    hasAttachedPty: false,
    unread: false,
    isPinned: false,
    linkedPR: null,
    ...overrides
  }
}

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
    chatSessionId: 'atlas-home-chat',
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

function makeInput(overrides: Partial<ActivityCommandInput> = {}): ActivityCommandInput {
  return {
    hosts: [hostProfile()],
    hostStates: { mac: 'connected' },
    worktreeInfo: {},
    now: NOW,
    marks: {},
    statusByRowKey: new Map(),
    lastMessageCache: new Map(),
    ...overrides
  }
}

describe('Activity row builder A1 worktree survival, safety gates, and dismissed tombstones', () => {
  it('auto-hides cleared and settled rows for deleted/archived/removing worktrees while keeping unsettled orphans and removalError rows', () => {
    const entries = [
      makeEntry('pane-deleted-cleared', 'wt-deleted'),
      makeEntry('pane-deleted-settled', 'wt-deleted'),
      makeEntry('pane-archived-settled', 'wt-archived'),
      makeEntry('pane-removing-settled', 'wt-removing'),
      makeEntry('pane-removal-error', 'wt-removal-err'),
      makeEntry('pane-deleted-running', 'wt-deleted', {
        agent: makeAgent('pane-deleted-running', { state: 'working' })
      }),
      makeEntry('pane-alive-cleared', 'wt-alive')
    ]

    const info: HostWorktreeInfo = {
      hostId: 'mac',
      totalWorktrees: 3,
      activeCount: 1,
      agents: entries,
      rows: [
        makeWorktreeRow('wt-alive'),
        makeWorktreeRow('wt-archived', { isArchived: true }),
        makeWorktreeRow('wt-removing', { removing: true }),
        makeWorktreeRow('wt-removal-err', { removalError: 'git worktree locked' })
      ]
    }

    const built = buildHostCommandRows(
      makeInput({
        worktreeInfo: { mac: info },
        marks: {
          'mac:pane-deleted-cleared': { clearedAt: NOW, touchedAt: NOW },
          'mac:pane-alive-cleared': { clearedAt: NOW, touchedAt: NOW }
        }
      }),
      'mac'
    )

    expect(built.roots.map((r) => [r.entry.agent.paneKey, r.worktreeMissing])).toEqual([
      ['pane-removal-error', undefined],
      ['pane-deleted-running', true],
      ['pane-alive-cleared', undefined]
    ])
    // Normal alive cleared row keeps locallyCleared so Clear <-> Restore stays intact.
    expect(built.roots[2]?.locallyCleared).toBe(true)
  })

  it('respects strict online safety gates (never auto-hides when offline, catalogUnavailable, or rows undefined)', () => {
    const entries = [
      makeEntry('pane-settled', 'wt-deleted'),
      makeEntry('pane-cleared', 'wt-deleted')
    ]
    const marks = { 'mac:pane-cleared': { clearedAt: NOW, touchedAt: NOW } }

    // 1. Offline desktop (even if rows somehow existed)
    const offline = buildHostCommandRows(
      makeInput({
        hostStates: { mac: 'disconnected' },
        worktreeInfo: {
          mac: {
            hostId: 'mac',
            totalWorktrees: 0,
            activeCount: 0,
            lastSeenAgents: entries,
            rows: []
          }
        },
        marks
      }),
      'mac'
    )
    expect(offline.roots).toHaveLength(2)

    // 2. catalogUnavailable: true
    const unavailable = buildHostCommandRows(
      makeInput({
        worktreeInfo: {
          mac: {
            hostId: 'mac',
            totalWorktrees: 0,
            activeCount: 0,
            catalogUnavailable: true,
            agents: entries,
            rows: []
          }
        },
        marks
      }),
      'mac'
    )
    expect(unavailable.roots).toHaveLength(2)

    // 3. Initial load before rows land (rows: undefined)
    const unready = buildHostCommandRows(
      makeInput({
        worktreeInfo: {
          mac: {
            hostId: 'mac',
            totalWorktrees: 1,
            activeCount: 0,
            agents: entries
          }
        },
        marks
      }),
      'mac'
    )
    expect(unready.roots).toHaveLength(2)
  })

  it('isolates relayed sub-host catalogs (empty [] hides settled relayed rows; undefined preserves; local vs relayed never leak)', () => {
    const localEntry = makeEntry('pane-local', 'wt-shared-name')
    const wslCleared = makeEntry('pane-wsl-cleared', 'wt-shared-name', {
      executionHost: { id: 'runtime:wsl', label: 'Ubuntu' }
    })
    const linuxCleared = makeEntry('pane-linux-cleared', 'wt-shared-name', {
      executionHost: { id: 'runtime:linux', label: 'Linux' }
    })

    const built = buildHostCommandRows(
      makeInput({
        worktreeInfo: {
          mac: {
            hostId: 'mac',
            totalWorktrees: 1,
            activeCount: 0,
            agents: [localEntry, wslCleared, linuxCleared],
            rows: [makeWorktreeRow('wt-shared-name')],
            relayedRows: {
              // WSL confirmed 0 worktrees -> auto-hide cleared/settled WSL rows
              'runtime:wsl': []
              // runtime:linux is omitted (undefined) -> do NOT auto-hide Linux rows
            }
          }
        },
        marks: {
          'mac:runtime:wsl:pane-wsl-cleared': { clearedAt: NOW, touchedAt: NOW },
          'mac:runtime:linux:pane-linux-cleared': { clearedAt: NOW, touchedAt: NOW }
        }
      }),
      'mac'
    )

    expect(built.roots.map((r) => r.entry.agent.paneKey)).toEqual([
      'pane-local',
      'pane-linux-cleared'
    ])
  })

  it('matches worktreeId using worktreeIdsEqual path normalization and folder: prefix while protecting --worktree current Bot Workers', () => {
    const bot = makeBot()
    const homeBot: HomeAgentBot = {
      id: bot.id,
      name: bot.name,
      avatar: bot.avatar,
      avatarColor: bot.avatarColor,
      avatarOutfit: bot.avatarOutfit
    }
    const botIndex = buildActivityBotIndex([makeComputer([bot])])

    const chatTrees: HomeBotChatTreeEntry[] = [
      {
        hostId: 'mac',
        executionHostId: 'local',
        bot: homeBot,
        homeWorktreeId: `folder:${bot.folderWorkspaceId}`,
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
              running: [],
              runningTotal: 0,
              finished: [
                // --worktree current worker (no worktreeId -> falls back to homeWorktreeId which IS alive)
                {
                  key: 'w-current',
                  title: 'Current folder task',
                  state: 'done',
                  startedAt: NOW - 20_000,
                  settledAt: NOW - 10_000,
                  dispatchId: 'disp-current'
                },
                // Independent worktree worker whose worktree was deleted -> auto-hidden!
                {
                  key: 'w-deleted-wt',
                  title: 'Deleted worktree task',
                  state: 'done',
                  startedAt: NOW - 20_000,
                  settledAt: NOW - 10_000,
                  worktreeId: 'repo1::/work/deleted-wt',
                  dispatchId: 'disp-deleted'
                }
              ],
              finishedTotal: 2,
              failedTotal: 0
            }
          ]
        }
      }
    ]

    const pathVariantEntry = makeEntry('pane-win-path', 'repo1::c:/Projects/App')
    const folderBareEntry = makeEntry('pane-folder-bare', bot.folderWorkspaceId)

    const built = buildHostCommandRows(
      makeInput({
        worktreeInfo: {
          mac: {
            hostId: 'mac',
            totalWorktrees: 2,
            activeCount: 0,
            agents: [pathVariantEntry, folderBareEntry],
            rows: [
              makeWorktreeRow('repo1::C:\\Projects\\App'),
              makeWorktreeRow(`folder:${bot.folderWorkspaceId}`)
            ]
          }
        },
        botIndex,
        botChatTrees: chatTrees
      }),
      'mac'
    )

    expect(built.roots.map((r) => r.entry.agent.paneKey)).toEqual([
      'pane-win-path',
      'pane-folder-bare',
      'bot-worker:dispatch:disp-current'
    ])
  })

  it('hides dismissed rows with timeAt <= dismissedAt, resurfaces when timeAt > dismissedAt, and promotes surviving child workers', () => {
    const parent = makeEntry('pane-parent', 'wt-1', {
      agent: makeAgent('pane-parent', { state: 'done', stateStartedAt: NOW - 5_000 })
    })
    const child = makeEntry('pane-child', 'wt-2', {
      agent: makeAgent('pane-child', {
        parentPaneKey: 'pane-parent',
        state: 'working',
        stateStartedAt: NOW - 2_000
      })
    })
    const resurfaced = makeEntry(chatPaneKey('chat-reused'), 'wt-1', {
      agent: makeAgent(chatPaneKey('chat-reused'), {
        state: 'working',
        stateStartedAt: NOW + 500
      })
    })

    const model = buildActivityCommandModel(
      makeInput({
        worktreeInfo: {
          mac: {
            hostId: 'mac',
            totalWorktrees: 2,
            activeCount: 2,
            agents: [parent, child, resurfaced],
            rows: [makeWorktreeRow('wt-1'), makeWorktreeRow('wt-2')]
          }
        },
        dismissedMarks: {
          'mac:pane-parent': { dismissedAt: NOW, touchedAt: NOW },
          [`mac:${chatPaneKey('chat-reused')}`]: { dismissedAt: NOW, touchedAt: NOW }
        }
      }),
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )

    const keys = model.sections.flatMap((s) => s.data.map((r) => r.entry.agent.paneKey))
    expect(keys).not.toContain('pane-parent')
    // Surviving child is promoted to root rather than dropped with its dismissed parent.
    expect(keys).toContain('pane-child')
    // Reusable chat with a newer turn past dismissedAt resurfaces naturally.
    expect(keys).toContain(chatPaneKey('chat-reused'))
  })

  it('recomputes canCloseTab when selectRows flattens settled Bot Workers to depth 0 while keeping un-surfaced depth > 0 children blocked', () => {
    const bot = makeBot()
    const botIndex = buildActivityBotIndex([makeComputer([bot])])
    const homePane = chatPaneKey(bot.chatSessionId!)

    const entries: HomeAgentEntry[] = [
      makeEntry(homePane, `folder:${bot.folderWorkspaceId}`, {
        worktreeBot: bot.name,
        worktreeBotHome: true,
        agent: makeAgent(homePane, { state: 'done' })
      }),
      makeEntry(chatPaneKey('side-chat-1'), `folder:${bot.folderWorkspaceId}`, {
        worktreeBot: bot.name,
        worktreeBotHome: true,
        agent: makeAgent(chatPaneKey('side-chat-1'), { state: 'done' })
      }),
      makeEntry('tab-worker-done:leaf-1', 'wt-worker-done', {
        worktreeBot: bot.name,
        agent: makeAgent('tab-worker-done:leaf-1', {
          parentPaneKey: homePane,
          state: 'done',
          hasLivePty: true,
          address: 'term-worker-done'
        })
      }),
      makeEntry('tab-worker-busy:leaf-1', 'wt-worker-busy', {
        worktreeBot: bot.name,
        agent: makeAgent('tab-worker-busy:leaf-1', {
          parentPaneKey: homePane,
          state: 'working',
          hasLivePty: true,
          address: 'term-worker-busy'
        })
      }),
      // Ordinary nested child under an ordinary root (not surfaced when showWorkers: true unless needs-you/cleared)
      makeEntry('pane-ordinary-parent', 'wt-ord', {
        agent: makeAgent('pane-ordinary-parent', { state: 'done' })
      }),
      makeEntry('pane-ordinary-nested-child', 'wt-ord-child', {
        agent: makeAgent('pane-ordinary-nested-child', {
          parentPaneKey: 'pane-ordinary-parent',
          state: 'done'
        })
      })
    ]

    const info: HostWorktreeInfo = {
      hostId: 'mac',
      totalWorktrees: 5,
      activeCount: 1,
      agents: entries,
      rows: [
        makeWorktreeRow(`folder:${bot.folderWorkspaceId}`),
        makeWorktreeRow('wt-worker-done'),
        makeWorktreeRow('wt-worker-busy'),
        makeWorktreeRow('wt-ord'),
        makeWorktreeRow('wt-ord-child')
      ]
    }

    // Before selectRows, buildHostCommandRows leaves nested workers at depth >= 1 with canCloseTab === false
    const built = buildHostCommandRows(makeInput({ worktreeInfo: { mac: info }, botIndex }), 'mac')
    const homeBuilt = built.roots.find((r) => r.entry.agent.paneKey === homePane)
    expect(homeBuilt?.canCloseTab).toBe(false)
    expect(
      homeBuilt?.workers.find((w) => w.entry.agent.paneKey === 'tab-worker-done:leaf-1')
        ?.canCloseTab
    ).toBe(false)

    // After selectRows (showWorkers: true), flattened settled Bot Worker gets depth 0 & canCloseTab: true,
    // settled Bot non-Home gets canCloseTab: true, Bot Home & busy Bot Worker stay false, and un-surfaced child stays depth > 0 & false
    const model = buildActivityCommandModel(makeInput({ worktreeInfo: { mac: info }, botIndex }), {
      view: DEFAULT_AGENT_LIST_VIEW,
      statusFilter: 'all',
      hostFilter: null,
      query: ''
    })
    const allTop = model.sections.flatMap((s) => s.data)
    const byPane = new Map(allTop.map((r) => [r.entry.agent.paneKey, r]))

    expect(byPane.get(homePane)?.canCloseTab).toBe(false)
    expect(byPane.get(chatPaneKey('side-chat-1'))?.canCloseTab).toBe(true)
    expect(byPane.get('tab-worker-done:leaf-1')?.depth).toBe(0)
    expect(byPane.get('tab-worker-done:leaf-1')?.canCloseTab).toBe(true)
    expect(byPane.get('tab-worker-busy:leaf-1')?.depth).toBe(0)
    expect(byPane.get('tab-worker-busy:leaf-1')?.canCloseTab).toBe(false)

    const ordParent = byPane.get('pane-ordinary-parent')
    expect(ordParent?.canCloseTab).toBe(true)
    expect(ordParent?.workers[0]?.entry.agent.paneKey).toBe('pane-ordinary-nested-child')
    expect(ordParent?.workers[0]?.depth).toBe(1)
    expect(ordParent?.workers[0]?.canCloseTab).toBe(false)

    // Searching promotes the nested child to depth 0 and grants canCloseTab: true
    const searchModel = buildActivityCommandModel(
      makeInput({ worktreeInfo: { mac: info }, botIndex }),
      {
        view: DEFAULT_AGENT_LIST_VIEW,
        statusFilter: 'all',
        hostFilter: null,
        query: 'pane-ordinary-nested-child'
      }
    )
    const searchedChild = searchModel.sections.flatMap((s) => s.data)[0]
    expect(searchedChild?.depth).toBe(0)
    expect(searchedChild?.canCloseTab).toBe(true)
  })
})
