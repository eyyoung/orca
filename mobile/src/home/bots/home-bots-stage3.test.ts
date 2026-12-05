// Tests Stage 3 Home Bots 5-source state enrichment, relayed worker rollup via botPreviewFacts, and >3 row partitioning.
import { describe, expect, it } from 'vitest'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import type { BotChatTreeChat } from '../../../../src/shared/bots/bot-chat-tree'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../../src/shared/bots/bot-sidebar-view'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../src/shared/workspace/identity/workspace-scope'
import type { WorkspaceLineage } from '../../../../src/shared/worktree/lineage-types'
import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { botHomeWorktreeId, hostBotsKey } from '../../bots/host-bots-read'
import type { PhoneBot } from '../../bots/host-bots-operations'
import type { Translate } from '../../i18n/mobile-i18n'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import { homeSessionTargetKey } from '../sessions/home-global-session-types'
import { homeBotChatTreeKey, partitionHomeBotRows } from './home-bot-relayed-facts'
import { homeBotRows, type HomeBotRow } from './home-bot-rows'
import type { HomeComputerBots } from './home-bots-query'

const t: Translate = ((_key: string, defaultValue?: string, options?: Record<string, unknown>) => {
  let out = typeof defaultValue === 'string' ? defaultValue : _key
  if (options) {
    for (const [k, v] of Object.entries(options)) {
      out = out.replaceAll(`{{${k}}}`, String(v))
    }
  }
  return out
}) satisfies Translate

function makeBot(id: string, name: string, chatSessionId: string): PhoneBot {
  return {
    id,
    name,
    folder: `/bots/${id}`,
    folderWorkspaceId: `bot-${id}`,
    chatSessionId,
    paused: false,
    avatar: null,
    agent: 'claude',
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null
  }
}

function makeAgentRow(
  paneKey: string,
  state: RuntimeWorktreeAgentRow['state'],
  updatedAt: number,
  extra: Partial<RuntimeWorktreeAgentRow> = {}
): RuntimeWorktreeAgentRow {
  return {
    paneKey,
    parentPaneKey: null,
    agentType: 'claude',
    state,
    prompt: 'Check task',
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    updatedAt,
    stateStartedAt: updatedAt,
    ...extra
  }
}

function makeWorktree(
  worktreeId: string,
  agents: RuntimeWorktreeAgentRow[],
  extra: Partial<Worktree> = {}
): Worktree {
  return {
    worktreeId,
    repoId: 'repo-1',
    repo: 'orca',
    branch: 'main',
    displayName: worktreeId,
    path: `/repo/${worktreeId}`,
    liveTerminalCount: agents.length,
    hasAttachedPty: agents.length > 0,
    status: 'inactive',
    unread: false,
    isPinned: false,
    linkedPR: null,
    isMainWorktree: false,
    isArchived: false,
    isActive: false,
    agents,
    ...extra
  }
}

describe('Stage 3 Home Bots 5-source state and partitioning', () => {
  it('merges ownChats, externalConversations, upNext, relayed worktree/lineage workers, and chatTree', () => {
    const now = 1_700_000_000_000
    const localBot = makeBot('b-local', 'Atlas', 'chat-local')
    const relayedBot = makeBot('b-wsl', 'Builder', 'chat-wsl')
    const localKey = hostBotsKey('desktop-1', LOCAL_EXECUTION_HOST_ID)
    const relayedKey = hostBotsKey('desktop-1', 'runtime:wsl2')

    const slackPane = chatPaneKey('chat-slack-thread')
    const sidePane = chatPaneKey('chat-side-1')
    const localHomeId = botHomeWorktreeId(localBot)
    const wslHomeId = botHomeWorktreeId(relayedBot)

    const localWorktreeInfo: HostWorktreeInfo = {
      hostId: 'desktop-1',
      totalWorktrees: 1,
      activeCount: 1,
      rows: [
        makeWorktree(localHomeId, [
          makeAgentRow(slackPane, 'done', now - 120_000, {
            lastAssistantMessage: 'Shipped PR fix in #eng'
          }),
          makeAgentRow(sidePane, 'done', now - 240_000, {
            lastAssistantMessage: 'Drafted checklist'
          })
        ])
      ],
      agents: [
        {
          agent: makeAgentRow(slackPane, 'done', now - 120_000, {
            lastAssistantMessage: 'Shipped PR fix in #eng'
          }),
          worktreeId: localHomeId,
          workspaceName: 'Atlas',
          repo: '',
          branch: ''
        },
        {
          agent: makeAgentRow(sidePane, 'done', now - 240_000, {
            lastAssistantMessage: 'Drafted checklist'
          }),
          worktreeId: localHomeId,
          workspaceName: 'Atlas',
          repo: '',
          branch: ''
        }
      ],
      workspaceLineage: {},
      unreadWorktreeIds: []
    }

    const wslHomeRow = makeWorktree(wslHomeId, [], {
      workspaceKind: 'folder-workspace',
      hostId: 'runtime:wsl2'
    })
    const wslWorkerRow = makeWorktree(
      'wt-worker-1',
      [makeAgentRow('term:1', 'waiting', now - 30_000)],
      { status: 'permission', hostId: 'runtime:wsl2' }
    )
    const relayedTargetKey = homeSessionTargetKey('desktop-1', 'runtime:wsl2')
    const relayedWorktreesByTargetKey = new Map<string, readonly Worktree[]>([
      [relayedTargetKey, [wslHomeRow, wslWorkerRow]]
    ])
    const workerLineage: Record<string, WorkspaceLineage> = {
      [worktreeWorkspaceKey('wt-worker-1')]: {
        childWorkspaceKey: worktreeWorkspaceKey('wt-worker-1'),
        parentWorkspaceKey: folderWorkspaceKey(relayedBot.folderWorkspaceId),
        createdAt: now - 60_000,
        origin: 'cli',
        capture: { source: 'orchestration-context', confidence: 'explicit' }
      }
    }
    const lineageByTargetKey = new Map([
      [relayedTargetKey, { lineage: {}, workspaceLineage: workerLineage }]
    ])

    const botsByHost: Record<string, HomeComputerBots> = {
      'desktop-1': {
        answers: [
          {
            key: localKey,
            pairedHostId: 'desktop-1',
            executionHost: LOCAL_EXECUTION_HOST_ID,
            answer: {
              kind: 'bots',
              enabled: true,
              hideBotCreated: true,
              view: DEFAULT_BOT_SIDEBAR_VIEW,
              takesCreate: true,
              takesTemplates: true,
              bots: [localBot],
              needsYou: {},
              waits: {}
            }
          },
          {
            key: relayedKey,
            pairedHostId: 'desktop-1',
            executionHost: 'runtime:wsl2',
            serverLabel: 'WSL2 Ubuntu',
            answer: {
              kind: 'bots',
              enabled: true,
              hideBotCreated: true,
              view: DEFAULT_BOT_SIDEBAR_VIEW,
              takesCreate: true,
              takesTemplates: true,
              bots: [relayedBot],
              needsYou: {},
              waits: {}
            }
          }
        ],
        groups: [],
        accessRequests: {},
        ownChats: {
          [localKey]: { 'b-local': [{ paneKey: sidePane, title: 'Release checklist' }] }
        },
        homeLinks: {
          [localKey]: {
            [localBot.folderWorkspaceId]: [
              {
                source: 'slack',
                sessionId: 'chat-slack-thread',
                paneKey: slackPane,
                place: '#eng',
                lastTurn: 'conversation'
              }
            ]
          }
        },
        upNextUnseen: {
          [localKey]: { 'b-local': 3 }
        },
        epoch: 'ep-1',
        readAt: now
      }
    }

    const wslChat: BotChatTreeChat = {
      chatId: 'chat-wsl-side',
      title: 'Deploy check',
      origin: 'github',
      originLabel: 'orca#42',
      live: 'replying',
      lastActiveAt: now - 10_000,
      unread: false,
      closed: false,
      preview: 'Investigating CI flake',
      running: [],
      runningTotal: 1,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    const chatTrees = new Map([
      [
        homeBotChatTreeKey('desktop-1', 'runtime:wsl2', 'b-wsl'),
        { chats: [wslChat], workspaceChats: {} }
      ]
    ])

    const result = homeBotRows({
      hosts: [{ id: 'desktop-1', name: 'MacBook Pro' }],
      hostStates: { 'desktop-1': 'connected' },
      unreachableHosts: new Set(),
      botsByHost,
      freshHosts: new Set(['desktop-1']),
      kept: {},
      hydrated: new Set(['desktop-1']),
      worktreeInfo: { 'desktop-1': localWorktreeInfo },
      relayedWorktreesByTargetKey,
      lineageByTargetKey,
      chatTrees,
      now,
      t
    })

    const wslRow = result.rows.find((r) => r.kind === 'bot' && r.bot.id === 'b-wsl')
    const localRow = result.rows.find((r) => r.kind === 'bot' && r.bot.id === 'b-local')
    expect(wslRow?.kind).toBe('bot')
    expect(localRow?.kind).toBe('bot')
    if (wslRow?.kind === 'bot' && localRow?.kind === 'bot') {
      expect(wslRow.dot).toBe('permission')
      expect(wslRow.needsYou).toBe(1)
      expect(wslRow.activeWorkersCount).toBe(1)
      expect(wslRow.activeChatsCount).toBe(1)
      expect(wslRow.isRelayed).toBe(true)
      expect(wslRow.hostLabel).toBe('WSL2 Ubuntu')

      expect(localRow.upNext).toBe(3)
      expect(localRow.placeSource).toBe('slack')
      expect(localRow.preview).toContain('#eng')
      expect(localRow.preview).toContain('Shipped PR fix in #eng')
    }
  })

  it('never hides active, unread, or needsYou bots past 6 rows and only folds trailing quiet bots', () => {
    const makeRow = (
      index: number,
      overrides: Partial<Extract<HomeBotRow, { kind: 'bot' }>> = {}
    ): HomeBotRow => ({
      kind: 'bot',
      key: `p1\nbot:b${index}`,
      placeKey: 'p1',
      computerKey: 'c1',
      pairedHostId: 'desktop-1',
      executionHost: LOCAL_EXECUTION_HOST_ID,
      hostLabel: 'Mac',
      title: `Bot ${index}`,
      preview: '',
      age: null,
      unread: false,
      needsYou: 0,
      activityAt: 1000 - index,
      bot: makeBot(`b${index}`, `Bot ${index}`, `s-${index}`),
      dot: 'inactive',
      line: null,
      asking: false,
      upNext: 0,
      placeSource: null,
      activeWorkersCount: 0,
      activeChatsCount: 0,
      isRelayed: false,
      ...overrides
    })

    const rows: HomeBotRow[] = [
      makeRow(1, { needsYou: 2, dot: 'permission' }),
      makeRow(2, { dot: 'working' }),
      makeRow(3, { dot: 'working' }),
      makeRow(4, { unread: true }),
      makeRow(5, { activeWorkersCount: 1 }),
      makeRow(6, { activeChatsCount: 2 }),
      makeRow(7, { needsYou: 1 }),
      makeRow(8),
      makeRow(9)
    ]

    const folded = partitionHomeBotRows(rows, false)
    expect(folded.shown).toHaveLength(7)
    expect(folded.hiddenCount).toBe(2)
    expect(folded.collapsibleCount).toBe(2)
    expect(folded.shown.map((r) => r.title)).toEqual([
      'Bot 1',
      'Bot 2',
      'Bot 3',
      'Bot 4',
      'Bot 5',
      'Bot 6',
      'Bot 7'
    ])

    const expanded = partitionHomeBotRows(rows, true)
    expect(expanded.shown).toHaveLength(9)
    expect(expanded.hiddenCount).toBe(0)
  })
})
