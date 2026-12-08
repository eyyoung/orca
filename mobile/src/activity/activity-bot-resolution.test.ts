import { describe, expect, it } from 'vitest'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../src/shared/bots/bot-sidebar-view'
import { LOCAL_EXECUTION_HOST_ID } from '../../../src/shared/execution-host/execution-host'
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { DEFAULT_AGENT_LIST_VIEW } from '../agents/agent-list-model'
import { hostBotsKey } from '../bots/host-bots-read'
import { mobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { phoneBotSchema, type PhoneBot } from '../bots/host-bots-operations'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import { withRelayedHostAgents } from '../home/home-wsl-host-agents'
import type { HostProfile } from '../host-catalog/host-profile'
import {
  homeAgentEntries,
  type HomeAgentEntry,
  type HostWorktreeInfo
} from '../worktree/catalog/home-worktree-info'
import { areStructurallyEqual } from '../worktree/catalog/structural-equality'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { buildActivityBotIndex } from './activity-bot-resolution'
import {
  activityRowMatchesQuery,
  buildActivityCommandModel,
  type ActivityCommandInput
} from './activity-command-model'
import {
  activityCardAvatarBadgeFor,
  resolveActivityCardLeadingPresentation
} from './activity-card-leading'

const NOW = 20_000_000

function hostProfile(id: string, name: string): HostProfile {
  return {
    id,
    name,
    endpoint: 'https://example.invalid',
    deviceToken: 'tok',
    publicKeyB64: 'pub',
    lastConnected: NOW
  }
}

function makeBot(overrides: Partial<PhoneBot> & { id: string; name: string }): PhoneBot {
  return phoneBotSchema.parse({
    folder: overrides.name.toLowerCase(),
    folderWorkspaceId: `folder-${overrides.id}`,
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
    chatSessionId: null,
    offerAnswers: {},
    acceptedOffers: {},
    shareViewer: null,
    sharedFrom: null,
    ...overrides
  })
}

function makeComputer(args: {
  pairedHostId: string
  executionHost?: HomeComputerEntry['executionHost']
  installationId?: string
  mode?: HomeComputerEntry['mode']
  enabled?: boolean
  bots?: PhoneBot[]
  kind?: 'bots' | 'no-capability' | 'unreadable' | 'unreachable'
}): HomeComputerEntry {
  const executionHost = args.executionHost ?? LOCAL_EXECUTION_HOST_ID
  const kind = args.kind ?? 'bots'
  return {
    key: hostBotsKey(args.pairedHostId, executionHost),
    pairedHostId: args.pairedHostId,
    executionHost,
    ...(args.installationId ? { installationId: args.installationId } : {}),
    readAt: NOW,
    mode: args.mode ?? 'live',
    answer:
      kind === 'bots'
        ? {
            kind: 'bots',
            bots: args.bots ?? [],
            hideBotCreated: false,
            view: DEFAULT_BOT_SIDEBAR_VIEW,
            enabled: args.enabled ?? true,
            takesCreate: true,
            takesTemplates: true,
            waits: {},
            needsYou: {}
          }
        : { kind }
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
    prompt: `Task for ${paneKey}`,
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: NOW - 5_000,
    updatedAt: NOW - 5_000,
    ...overrides
  }
}

function makeWorktreeRow(worktreeId: string, overrides: Partial<Worktree> = {}): Worktree {
  return {
    worktreeId,
    repoId: 'repo-1',
    repo: 'orca',
    branch: 'feat/test',
    displayName: worktreeId,
    path: `/work/${worktreeId}`,
    liveTerminalCount: 1,
    hasAttachedPty: false,
    unread: false,
    isPinned: false,
    linkedPR: null,
    ...overrides
  }
}

function makeInput(overrides: Partial<ActivityCommandInput>): ActivityCommandInput {
  return {
    hosts: [hostProfile('mac', 'MacMini')],
    hostStates: { mac: 'connected' },
    worktreeInfo: {},
    now: NOW,
    marks: {},
    statusByRowKey: new Map(),
    lastMessageCache: new Map(),
    ...overrides
  }
}

describe('Activity multi-host Bot attribution & badge resolution', () => {
  it('preserves avatarColor and avatarOutfit for direct Bot Home and sets botRole="home"', () => {
    const atlas = makeBot({
      id: 'b-atlas',
      name: 'Atlas',
      folderWorkspaceId: 'fw-atlas',
      avatar: 'mascot:D1',
      avatarColor: '#0f172a',
      avatarOutfit: 'detective'
    })
    const entries = homeAgentEntries(
      [
        {
          worktreeId: 'folder:fw-atlas',
          displayName: 'Atlas',
          repo: 'Bots',
          branch: '',
          agents: [makeAgent('pane-atlas')]
        }
      ],
      new Map([
        [
          'folder:fw-atlas',
          {
            id: atlas.id,
            name: atlas.name,
            avatar: atlas.avatar,
            avatarColor: atlas.avatarColor,
            avatarOutfit: atlas.avatarOutfit
          }
        ]
      ])
    )
    const botIndex = buildActivityBotIndex([
      makeComputer({ pairedHostId: 'mac', installationId: 'inst-mac', bots: [atlas] })
    ])
    const model = buildActivityCommandModel(
      makeInput({
        worktreeInfo: {
          mac: { hostId: 'mac', totalWorktrees: 0, activeCount: 0, agents: entries }
        },
        botIndex
      }),
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )
    const row = model.sections[0]?.data[0]
    expect(row?.botRole).toBe('home')
    expect(row?.bot).toEqual({
      id: 'b-atlas',
      name: 'Atlas',
      avatar: 'mascot:D1',
      avatarColor: '#0f172a',
      avatarOutfit: 'detective'
    })
    expect(mobileBotAvatarSource(row!.bot!)).toEqual({
      kind: 'mascot',
      id: 'D1',
      color: '#0f172a',
      outfit: 'detective'
    })
    // Pure JSON-serializable object preserves memo structural equality
    expect(areStructurallyEqual(row?.bot, JSON.parse(JSON.stringify(row?.bot)))).toBe(true)
  })

  it('resolves relayed sub-host Bot Home including installationId fallback across dual desktops', () => {
    const linuxBot = makeBot({
      id: 'b-linux',
      name: 'OpsBot',
      folderWorkspaceId: 'fw-ops',
      avatar: 'mascot:K2',
      avatarColor: '#7c2d12',
      avatarOutfit: 'hard-hat'
    })
    const relayHost: MobileRelayHost = {
      hostId: 'runtime:linux-a',
      label: 'Linux-Box',
      health: 'available',
      relay: 'ready',
      installationId: 'inst-linux-shared'
    }
    const mergedInfo = withRelayedHostAgents(
      { deskA: { hostId: 'deskA', totalWorktrees: 0, activeCount: 0, agents: [] } },
      [{ desktopHostId: 'deskA', host: relayHost, supportsDeltas: true, supportsRowChanges: true }],
      [
        [
          makeWorktreeRow('folder:fw-ops', {
            repo: 'Bots',
            branch: '',
            displayName: 'OpsBot',
            bot: 'OpsBot',
            botHome: true,
            agents: [makeAgent('pane-ops')]
          })
        ]
      ]
    )
    // `useHomeBots` picked deskB's relay route for the same installationId.
    const botIndex = buildActivityBotIndex([
      makeComputer({
        pairedHostId: 'deskB',
        executionHost: 'runtime:linux-b',
        installationId: 'inst-linux-shared',
        bots: [linuxBot]
      })
    ])
    const model = buildActivityCommandModel(
      makeInput({
        hosts: [hostProfile('deskA', 'Desk A')],
        hostStates: { deskA: 'connected' },
        worktreeInfo: mergedInfo,
        botIndex
      }),
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )
    const row = model.sections[0]?.data[0]
    expect(row?.botRole).toBe('home')
    expect(row?.bot).toEqual({
      id: 'b-linux',
      name: 'OpsBot',
      avatar: 'mascot:K2',
      avatarColor: '#7c2d12',
      avatarOutfit: 'hard-hat'
    })
  })

  it('resolves Bot Workers across all 4 attribution levels (worktree.bot, lineage, crossStoreParent, session tree inheritance including surfaced workers)', () => {
    const atlas = makeBot({
      id: 'b-atlas',
      name: 'Atlas',
      folderWorkspaceId: 'fw-atlas',
      avatar: 'mascot:A1',
      avatarColor: '#2563eb',
      avatarOutfit: 'scientist'
    })
    const botIndex = buildActivityBotIndex([
      makeComputer({ pairedHostId: 'mac', installationId: 'inst-mac', bots: [atlas] }),
      makeComputer({
        pairedHostId: 'mac',
        executionHost: 'runtime:linux',
        installationId: 'inst-linux',
        bots: []
      })
    ])

    const directEntries = homeAgentEntries([
      // Level 1: Bot Home root
      {
        worktreeId: 'folder:fw-atlas',
        displayName: 'Atlas',
        repo: 'Bots',
        branch: '',
        agents: [makeAgent('pane-home', { state: 'working' })]
      },
      // Level 2: worktree.bot worker
      {
        worktreeId: 'wt-l2',
        displayName: 'worker-l2',
        repo: 'orca',
        branch: 'feat/l2',
        bot: 'Atlas',
        agents: [makeAgent('pane-l2')]
      },
      // Level 3a: entry.workspaceLineage (no worktree.bot)
      {
        worktreeId: 'wt-l3a',
        displayName: 'worker-l3a',
        repo: 'orca',
        branch: 'feat/l3a',
        workspaceLineage: { parentWorkspaceKey: 'folder:fw-atlas' },
        agents: [makeAgent('pane-l3a')]
      },
      // Level 3b: HostWorktreeInfo.workspaceLineage fallback (old server omits edge on row)
      {
        worktreeId: 'wt-l3b',
        displayName: 'worker-l3b',
        repo: 'orca',
        branch: 'feat/l3b',
        agents: [makeAgent('pane-l3b')]
      },
      // Level 3c: multi-hop parentWorktreeId -> agentless intermediate row -> bot home
      {
        worktreeId: 'wt-l3c-grandchild',
        displayName: 'worker-l3c',
        repo: 'orca',
        branch: 'feat/l3c',
        parentWorktreeId: 'wt-l3c-mid',
        agents: [makeAgent('pane-l3c')]
      },
      // Level 4a: folded session-tree child with no worktree lineage
      {
        worktreeId: 'wt-unrelated-folded',
        displayName: 'unrelated',
        repo: 'orca',
        branch: 'main',
        agents: [makeAgent('pane-l4-folded', { parentPaneKey: 'pane-home', state: 'working' })]
      },
      // Level 4b: surfaced needs-you session-tree child with no worktree lineage
      {
        worktreeId: 'wt-unrelated-surfaced',
        displayName: 'unrelated',
        repo: 'orca',
        branch: 'main',
        agents: [makeAgent('pane-l4-surfaced', { parentPaneKey: 'pane-home', state: 'blocked' })]
      },
      // Level 4c: `--worktree current` child running inside Bot Home folder -> still 'worker'
      {
        worktreeId: 'folder:fw-atlas',
        displayName: 'Atlas',
        repo: 'Bots',
        branch: '',
        agents: [makeAgent('pane-l4-same-home', { parentPaneKey: 'pane-home', state: 'working' })]
      }
    ])

    // Level 3d: cross-machine worker on relayed Linux host pointing to Mac's Atlas home via installationId
    const linuxCrossEntry: HomeAgentEntry = {
      worktreeId: 'wt-linux-cross',
      workspaceName: 'linux-cross',
      repo: 'orca',
      branch: 'feat/cross',
      executionHost: { id: 'runtime:linux', label: 'Linux', installationId: 'inst-linux' },
      crossStoreParent: {
        childWorkspaceKey: 'worktree:wt-linux-cross',
        childInstanceId: 'c1',
        parent: {
          installationId: 'inst-mac',
          workspaceKey: 'folder:fw-atlas',
          instanceId: 'p1',
          botOwned: true
        },
        origin: 'orchestration',
        capture: { source: 'orchestration-context', confidence: 'explicit' },
        createdAt: NOW
      },
      agent: makeAgent('pane-l3d')
    }

    const macInfo: HostWorktreeInfo = {
      hostId: 'mac',
      totalWorktrees: 6,
      activeCount: 6,
      agents: [...directEntries, linuxCrossEntry],
      rows: [
        makeWorktreeRow('wt-l3c-mid', {
          workspaceLineage: { parentWorkspaceKey: 'folder:fw-atlas' },
          agents: []
        }),
        // Cycle guard check: cycle rows must never loop infinitely
        makeWorktreeRow('wt-cycle-a', { parentWorktreeId: 'wt-cycle-b' }),
        makeWorktreeRow('wt-cycle-b', { parentWorktreeId: 'wt-cycle-a' })
      ],
      workspaceLineage: {
        'worktree:wt-l3b': {
          childWorkspaceKey: 'worktree:wt-l3b',
          parentWorkspaceKey: 'folder:fw-atlas',
          origin: 'orchestration',
          capture: { source: 'orchestration-context', confidence: 'explicit' },
          createdAt: NOW
        }
      }
    }

    const model = buildActivityCommandModel(
      makeInput({ worktreeInfo: { mac: macInfo }, botIndex }),
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )
    const allTop = model.sections.flatMap((s) => s.data)
    const byPane = new Map(
      allTop.flatMap((row) => [
        [row.entry.agent.paneKey, row],
        ...row.workers.map((w) => [w.entry.agent.paneKey, w] as const)
      ])
    )

    expect(byPane.get('pane-home')?.botRole).toBe('home')
    expect(byPane.get('pane-home')?.bot?.name).toBe('Atlas')

    for (const workerPane of [
      'pane-l2',
      'pane-l3a',
      'pane-l3b',
      'pane-l3c',
      'pane-l3d',
      'pane-l4-folded',
      'pane-l4-surfaced',
      'pane-l4-same-home'
    ]) {
      const row = byPane.get(workerPane)
      expect(row?.botRole, workerPane).toBe('worker')
      expect(row?.bot?.id, workerPane).toBe('b-atlas')
      expect(row?.bot?.avatarColor, workerPane).toBe('#2563eb')
      expect(row?.bot?.avatarOutfit, workerPane).toBe('scientist')
    }

    // Surfaced needs-you child is top-level (depth 0) and retains worker attribution
    const surfaced = model.sections.find((s) => s.kind === 'needs-you')?.data[0]
    expect(surfaced?.entry.agent.paneKey).toBe('pane-l4-surfaced')
    expect(surfaced?.depth).toBe(0)
    expect(surfaced?.botRole).toBe('worker')

    // Searching by bot name matches both Bot Home and Workers (including relayed cross-store & inherited)
    const searchModel = buildActivityCommandModel(
      makeInput({ worktreeInfo: { mac: macInfo }, botIndex }),
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: 'atlas' }
    )
    const matchedPanes = searchModel.sections
      .flatMap((s) => s.data)
      .map((r) => r.entry.agent.paneKey)
    expect(matchedPanes).toContain('pane-home')
    expect(matchedPanes).toContain('pane-l2')
    expect(matchedPanes).toContain('pane-l3d')
    expect(matchedPanes).toContain('pane-l4-folded')
    expect(
      activityRowMatchesQuery(byPane.get('pane-l4-folded')!, 'atlas', new Map([['mac', 'MacMini']]))
    ).toBe(true)
  })

  it('handles offline kept cache, pending/old-server worktree.bot fallback, and botsEnabled=false guard', () => {
    const keptBot = makeBot({
      id: 'b-kept',
      name: 'Keeper',
      folderWorkspaceId: 'fw-kept',
      avatar: 'mascot:M1',
      avatarColor: '#065f46',
      avatarOutfit: 'security'
    })
    const botIndex = buildActivityBotIndex([
      makeComputer({
        pairedHostId: 'offline-mac',
        mode: 'offline',
        enabled: true,
        bots: [keptBot]
      }),
      makeComputer({
        pairedHostId: 'old-mac',
        kind: 'no-capability'
      }),
      makeComputer({
        pairedHostId: 'disabled-mac',
        enabled: false,
        bots: []
      })
    ])

    const model = buildActivityCommandModel(
      makeInput({
        hosts: [
          hostProfile('offline-mac', 'Offline Mac'),
          hostProfile('old-mac', 'Old Mac'),
          hostProfile('disabled-mac', 'Disabled Mac')
        ],
        hostStates: {
          'offline-mac': 'disconnected',
          'old-mac': 'connected',
          'disabled-mac': 'connected'
        },
        worktreeInfo: {
          'offline-mac': {
            hostId: 'offline-mac',
            totalWorktrees: 1,
            activeCount: 1,
            lastSeenAgents: homeAgentEntries([
              {
                worktreeId: 'folder:fw-kept',
                displayName: 'Keeper',
                repo: 'Bots',
                branch: '',
                agents: [makeAgent('pane-kept')]
              }
            ])
          },
          'old-mac': {
            hostId: 'old-mac',
            totalWorktrees: 2,
            activeCount: 2,
            agents: homeAgentEntries([
              {
                worktreeId: 'folder:fw-fallback',
                displayName: 'FallbackBot',
                repo: 'Bots',
                branch: '',
                bot: 'FallbackBot',
                botHome: true,
                agents: [makeAgent('pane-fallback-home')]
              },
              {
                worktreeId: 'wt-fallback-worker',
                displayName: 'worker',
                repo: 'orca',
                branch: 'fix/x',
                bot: 'FallbackBot',
                agents: [makeAgent('pane-fallback-worker')]
              }
            ])
          },
          'disabled-mac': {
            hostId: 'disabled-mac',
            totalWorktrees: 2,
            activeCount: 2,
            agents: [
              ...homeAgentEntries(
                [
                  {
                    worktreeId: 'folder:fw-disabled',
                    displayName: 'HiddenBot',
                    repo: 'Bots',
                    branch: '',
                    bot: 'HiddenBot',
                    botHome: true,
                    agents: [makeAgent('pane-disabled-own')]
                  }
                ],
                new Map([
                  ['folder:fw-disabled', { id: 'b-hidden', name: 'HiddenBot', avatar: 'mascot:A1' }]
                ])
              ),
              {
                worktreeId: 'wt-disabled-relayed',
                workspaceName: 'relayed',
                repo: 'orca',
                branch: 'main',
                executionHost: { id: 'runtime:wsl', label: 'WSL' },
                worktreeBot: 'RelayedHiddenBot',
                agent: makeAgent('pane-disabled-relayed')
              }
            ]
          }
        },
        botIndex
      }),
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )

    const allRows = [...model.sections.flatMap((s) => s.data), ...model.collapsedRows]
    const byPane = new Map(allRows.map((r) => [r.entry.agent.paneKey, r]))

    // Offline host hits kept cache -> full avatar preserved on stale row
    const keptRow = byPane.get('pane-kept')
    expect(keptRow?.stale).toBe(true)
    expect(keptRow?.botRole).toBe('home')
    expect(keptRow?.bot).toEqual({
      id: 'b-kept',
      name: 'Keeper',
      avatar: 'mascot:M1',
      avatarColor: '#065f46',
      avatarOutfit: 'security'
    })

    // Old server without bots.list degrades worktree.bot cleanly to initial avatar
    expect(byPane.get('pane-fallback-home')?.botRole).toBe('home')
    expect(byPane.get('pane-fallback-home')?.bot).toEqual({ name: 'FallbackBot', avatar: null })
    expect(byPane.get('pane-fallback-worker')?.botRole).toBe('worker')
    expect(byPane.get('pane-fallback-worker')?.bot).toEqual({ name: 'FallbackBot', avatar: null })

    // botsEnabled=false never mis-labels desktop or its relayed sub-hosts as bots
    expect(byPane.get('pane-disabled-own')?.bot).toBeUndefined()
    expect(byPane.get('pane-disabled-own')?.botRole).toBeUndefined()
    expect(byPane.get('pane-disabled-relayed')?.bot).toBeUndefined()
    expect(byPane.get('pane-disabled-relayed')?.botRole).toBeUndefined()
  })

  it('shows corner status badges for urgent/failed/active states and hides them on done/idle/stale/cleared', () => {
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'blocked',
        shownReason: 'approval',
        stale: false,
        locallyCleared: false
      })
    ).toBe('blocked')
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'waiting',
        shownReason: 'question',
        stale: false,
        locallyCleared: false
      })
    ).toBe('waiting')
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'failed',
        shownReason: 'failed',
        stale: false,
        locallyCleared: false
      })
    ).toBe('failed')
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'unconfirmed',
        shownReason: 'failed',
        stale: false,
        locallyCleared: false
      })
    ).toBe('unconfirmed')
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'done',
        shownReason: 'usage-limit',
        stale: false,
        locallyCleared: false
      })
    ).toBe('usage-limit')
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'working',
        shownReason: null,
        stale: false,
        locallyCleared: false
      })
    ).toBe('working')
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'monitoring',
        shownReason: null,
        stale: false,
        locallyCleared: false
      })
    ).toBe('monitoring')
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'done',
        shownReason: null,
        stale: false,
        locallyCleared: false
      })
    ).toBeNull()
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'idle',
        shownReason: null,
        stale: false,
        locallyCleared: false
      })
    ).toBeNull()
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'working',
        shownReason: 'approval',
        stale: true,
        locallyCleared: false
      })
    ).toBeNull()
    expect(
      activityCardAvatarBadgeFor({
        dotState: 'working',
        shownReason: 'approval',
        stale: false,
        locallyCleared: true
      })
    ).toBeNull()
  })

  it('aligns top-level cards on a 32pt leading slot, compacts nested workers to 24pt, and deduplicates line-3 CLI icons', () => {
    // Top-level Bot Home: 32pt Bot avatar + inline line-3 CLI icon + Bot name lead
    expect(
      resolveActivityCardLeadingPresentation({
        hasBot: true,
        botRole: 'home',
        depth: 0,
        agentType: 'claude'
      })
    ).toEqual({
      kind: 'bot',
      slotSize: 32,
      agentIconSize: 18,
      agentIconId: 'claude',
      showLine3AgentIcon: true,
      showLine3BotBadge: false,
      showLine3BotName: true
    })

    // Top-level ordinary session: matching 32pt CLI plate, no duplicate line-3 CLI icon
    expect(
      resolveActivityCardLeadingPresentation({
        hasBot: false,
        depth: 0,
        agentType: 'codex'
      })
    ).toEqual({
      kind: 'agent',
      slotSize: 32,
      agentIconSize: 18,
      agentIconId: 'codex',
      showLine3AgentIcon: false,
      showLine3BotBadge: false,
      showLine3BotName: false
    })

    // Top-level Bot Worker: matching 32pt CLI plate, keeps line-3 Bot badge, drops duplicate CLI icon
    expect(
      resolveActivityCardLeadingPresentation({
        hasBot: true,
        botRole: 'worker',
        depth: 0,
        agentType: 'antigravity'
      })
    ).toEqual({
      kind: 'agent',
      slotSize: 32,
      agentIconSize: 18,
      agentIconId: 'antigravity',
      showLine3AgentIcon: false,
      showLine3BotBadge: true,
      showLine3BotName: false
    })

    // Nested child rows (depth > 0) align on compact 24pt CLI plates regardless of Bot ownership
    expect(
      resolveActivityCardLeadingPresentation({
        hasBot: true,
        botRole: 'worker',
        depth: 1,
        agentType: 'gemini'
      })
    ).toEqual({
      kind: 'agent',
      slotSize: 24,
      agentIconSize: 14,
      agentIconId: 'gemini',
      showLine3AgentIcon: false,
      showLine3BotBadge: true,
      showLine3BotName: false
    })
    expect(
      resolveActivityCardLeadingPresentation({
        hasBot: false,
        depth: 2,
        agentType: 'unknown'
      })
    ).toEqual({
      kind: 'agent',
      slotSize: 24,
      agentIconSize: 14,
      agentIconId: '__blank__',
      showLine3AgentIcon: false,
      showLine3BotBadge: false,
      showLine3BotName: false
    })

    // Bot Home with missing/unknown agentType never renders a broken inline icon
    expect(
      resolveActivityCardLeadingPresentation({
        hasBot: true,
        botRole: 'home',
        depth: 0,
        agentType: null
      })
    ).toEqual({
      kind: 'bot',
      slotSize: 32,
      agentIconSize: 18,
      agentIconId: '__blank__',
      showLine3AgentIcon: false,
      showLine3BotBadge: false,
      showLine3BotName: true
    })
  })
})
