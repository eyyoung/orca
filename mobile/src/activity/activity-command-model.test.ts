import { describe, expect, it } from 'vitest'
import type { AgentSessionStatusSummary } from '../../../src/shared/agent-session/agent-session-wire'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../src/shared/bots/bot-sidebar-view'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { DEFAULT_AGENT_LIST_VIEW } from '../agents/agent-list-model'
import { phoneBotSchema } from '../bots/host-bots-operations'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import type { HostProfile } from '../host-catalog/host-profile'
import type { Translate } from '../i18n/mobile-i18n'
import type { HomeAgentEntry, HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import { buildActivityBotIndex } from './activity-bot-index'
import {
  buildActivityCommandModel,
  computeActivityBadgeRollup,
  type ActivityCommandInput
} from './activity-command-model'
import { applyFrozenKeyOrder, NO_ACTIVITY_RANKS } from './activity-rank-lock'
import {
  buildActivityMetadataSegments,
  buildActivityPreviewLine,
  denoiseAssistantMessage
} from './activity-row-presentation'
import {
  projectStructuredStatusOverlay,
  relayedHostHasStructuredSession,
  updateLastAssistantMessageCache
} from './use-home-structured-status-overlay'

const NOW = 10_000_000

const t: Translate = (_key, fallback, options) => {
  let text = fallback
  if (options) {
    for (const [k, v] of Object.entries(options)) {
      text = text.replace(`{{${k}}}`, String(v))
    }
  }
  return text
}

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

function makeAgent(
  paneKey: string,
  overrides: Partial<RuntimeWorktreeAgentRow> = {}
): RuntimeWorktreeAgentRow {
  return {
    paneKey,
    parentPaneKey: null,
    state: 'done',
    agentType: 'claude',
    prompt: `Prompt for ${paneKey}`,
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
  agent: RuntimeWorktreeAgentRow,
  overrides: Partial<HomeAgentEntry> = {}
): HomeAgentEntry {
  return {
    worktreeId: 'wt-1',
    workspaceName: 'mobile-activity',
    repo: 'orca',
    branch: 'feat/mobile-activity',
    agent,
    ...overrides
  }
}

function makeOverlay(
  sessionId: string,
  overrides: Partial<AgentSessionStatusSummary> = {}
): AgentSessionStatusSummary {
  return {
    sessionId,
    workspaceId: 'wt-1',
    agent: 'claude',
    status: 'working',
    latestPrompt: 'work',
    updatedAt: NOW,
    statusStartedAt: NOW - 5_000,
    ...overrides
  }
}

describe('Activity command model, structured overlay, rank lock & presentation', () => {
  it('overlays structured session approval, question, failure, usage limit and stopping states', () => {
    const sApproval = 'sess-approval'
    const sQuestion = 'sess-question'
    const sFail = 'sess-fail'
    const sLimit = 'sess-limit'
    const sStopping = 'sess-stopping'

    const statusByRowKey = projectStructuredStatusOverlay([
      {
        hostId: 'mac',
        snapshot: new Map([
          [
            sApproval,
            makeOverlay(sApproval, {
              status: 'attention',
              awaitsApproval: { tool: 'Bash', input: 'pnpm --dir mobile test' },
              statusStartedAt: NOW - 1_000
            })
          ],
          [
            sQuestion,
            makeOverlay(sQuestion, {
              status: 'attention',
              attentionAsksOnlyQuestions: true,
              awaitsBlockingQuestion: { text: 'Ship to fork branch now?' },
              statusStartedAt: NOW - 2_000
            })
          ],
          [
            sFail,
            makeOverlay(sFail, {
              status: 'idle',
              turnOutcome: 'failure',
              lastAssistantMessage: 'Typecheck exited with code 2',
              statusStartedAt: NOW - 3_000
            })
          ],
          [
            sLimit,
            makeOverlay(sLimit, {
              status: 'idle',
              usageLimitContinue: {
                turnItemId: 'turn-1',
                resetsAt: NOW + 60_000,
                state: 'scheduled'
              },
              statusStartedAt: NOW - 4_000
            })
          ],
          [
            sStopping,
            makeOverlay(sStopping, {
              status: 'working',
              stopping: true,
              statusStartedAt: NOW - 5_000
            })
          ]
        ])
      }
    ])

    const entries = [
      makeEntry(makeAgent(chatPaneKey(sLimit), { state: 'done', stateStartedAt: NOW - 4_000 })),
      makeEntry(makeAgent(chatPaneKey(sFail), { state: 'done', stateStartedAt: NOW - 3_000 })),
      makeEntry(
        makeAgent(chatPaneKey(sQuestion), { state: 'working', stateStartedAt: NOW - 2_000 })
      ),
      makeEntry(
        makeAgent(chatPaneKey(sApproval), { state: 'working', stateStartedAt: NOW - 1_000 })
      ),
      makeEntry(
        makeAgent(chatPaneKey(sStopping), { state: 'working', stateStartedAt: NOW - 5_000 })
      ),
      makeEntry(
        makeAgent('pane-monitoring', {
          state: 'working',
          workingMode: 'monitoring',
          stateStartedAt: NOW - 4_500
        })
      ),
      makeEntry(
        makeAgent('pane-working', {
          state: 'working',
          toolName: 'Edit',
          toolInput: 'ActivityCardRow.tsx',
          stateStartedAt: NOW - 4_000
        })
      ),
      makeEntry(makeAgent('pane-done-unread', { state: 'done', stateStartedAt: NOW - 6_000 })),
      makeEntry(
        makeAgent('pane-done-read', {
          state: 'done',
          stateStartedAt: NOW - 7_000,
          lastAssistantMessage:
            'worker_done sent with outcome succeeded. Summary of what happened: Built 4-tab layout.'
        })
      ),
      makeEntry(
        makeAgent('pane-idle', {
          state: 'working',
          stateStartedAt: NOW - 8_000,
          updatedAt: 1,
          activity: {
            listed: true,
            status: 'idle',
            unread: false,
            clearable: false,
            sortAt: NOW - 8_000,
            title: 'Idle session'
          }
        })
      )
    ]

    const input: ActivityCommandInput = {
      hosts: [hostProfile('mac', 'MacMini')],
      hostStates: { mac: 'connected' },
      worktreeInfo: {
        mac: { hostId: 'mac', totalWorktrees: 1, activeCount: 5, agents: entries }
      },
      now: NOW,
      marks: {
        'mac:pane-done-read': { readAt: NOW, touchedAt: NOW }
      },
      statusByRowKey,
      lastMessageCache: new Map()
    }

    const model = buildActivityCommandModel(input, {
      view: DEFAULT_AGENT_LIST_VIEW,
      statusFilter: 'all',
      hostFilter: null,
      query: ''
    })

    expect(model.sections.map((s) => s.kind)).toEqual(['needs-you', 'working', 'recent'])
    // P0 order: approval -> question -> unread failed -> usage limit
    expect(model.sections[0].data.map((r) => r.reason)).toEqual([
      'approval',
      'question',
      'failed',
      'usage-limit'
    ])
    // P1 order: working -> monitoring -> stopping
    expect(model.sections[1].data.map((r) => [r.dotState, r.stopping])).toEqual([
      ['working', false],
      ['monitoring', false],
      ['working', true]
    ])
    // P2 order: unread done above read done
    expect(model.sections[2].data.map((r) => [r.entry.agent.paneKey, r.unread])).toEqual([
      ['pane-done-unread', true],
      ['pane-done-read', false]
    ])
    // P3 collapsed holds idle
    expect(model.collapsedRows.map((r) => r.entry.agent.paneKey)).toEqual(['pane-idle'])
    expect(computeActivityBadgeRollup(input).totalNeedsYou).toBe(4)

    // Verify line 2 previews for approval, question, stopping and denoised done reply
    const approvalRow = model.sections[0].data[0]
    expect(
      buildActivityPreviewLine({
        agent: approvalRow.entry.agent,
        overlay: approvalRow.overlay,
        dotState: approvalRow.dotState,
        reason: approvalRow.reason,
        stopping: false,
        stale: false,
        title: approvalRow.title,
        t
      })
    ).toBe('Request Bash: pnpm --dir mobile test')

    const questionRow = model.sections[0].data[1]
    expect(
      buildActivityPreviewLine({
        agent: questionRow.entry.agent,
        overlay: questionRow.overlay,
        dotState: questionRow.dotState,
        reason: questionRow.reason,
        stopping: false,
        stale: false,
        title: questionRow.title,
        t
      })
    ).toBe('Ship to fork branch now?')

    const readDoneRow = model.sections[2].data[1]
    expect(
      buildActivityPreviewLine({
        agent: readDoneRow.entry.agent,
        dotState: readDoneRow.dotState,
        reason: null,
        stopping: false,
        stale: false,
        title: readDoneRow.title,
        t
      })
    ).toBe('Built 4-tab layout.')
  })

  it('locks row positions on read/unread during a visit and re-sorts on reset or new activity', () => {
    const baseEntries = [
      makeEntry(
        makeAgent('pane-fail', {
          state: 'done',
          mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: NOW - 2_000 },
          stateStartedAt: NOW - 2_000
        })
      ),
      makeEntry(makeAgent('pane-done-1', { state: 'done', stateStartedAt: NOW - 3_000 })),
      makeEntry(makeAgent('pane-done-2', { state: 'done', stateStartedAt: NOW - 1_000 }))
    ]
    const makeInput = (
      marks: ActivityCommandInput['marks'],
      entries = baseEntries
    ): ActivityCommandInput => ({
      hosts: [hostProfile('mac', 'MacMini')],
      hostStates: { mac: 'connected' },
      worktreeInfo: { mac: { hostId: 'mac', totalWorktrees: 1, activeCount: 1, agents: entries } },
      now: NOW,
      marks,
      statusByRowKey: new Map(),
      lastMessageCache: new Map()
    })

    // Initial visit: pane-fail (unread) is in P0; pane-done-2 (read) is below pane-done-1 (unread) in P2.
    const first = buildActivityCommandModel(
      makeInput({ 'mac:pane-done-2': { readAt: NOW, touchedAt: NOW } }),
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )
    expect(first.sections[0].key).toBe('needs-you')
    expect(first.sections[0].data.map((r) => r.key)).toEqual(['mac:pane-fail'])
    expect(first.sections[1].key).toBe('recent')
    expect(first.sections[1].data.map((r) => r.key)).toEqual(['mac:pane-done-1', 'mac:pane-done-2'])

    // User marks pane-fail and pane-done-1 read during the same visit -> positions stay locked!
    const afterRead = buildActivityCommandModel(
      makeInput({
        'mac:pane-fail': { readAt: NOW, touchedAt: NOW },
        'mac:pane-done-1': { readAt: NOW, touchedAt: NOW },
        'mac:pane-done-2': { readAt: NOW, touchedAt: NOW }
      }),
      {
        view: DEFAULT_AGENT_LIST_VIEW,
        statusFilter: 'all',
        hostFilter: null,
        query: '',
        committedRanks: first.ranks
      }
    )
    expect(afterRead.sections[0].key).toBe('needs-you')
    expect(afterRead.sections[0].data[0].key).toBe('mac:pane-fail')
    expect(afterRead.sections[0].data[0].unread).toBe(false)
    expect(afterRead.sections[1].data.map((r) => r.key)).toEqual([
      'mac:pane-done-1',
      'mac:pane-done-2'
    ])

    // Pull-to-refresh resets committedRanks to NO_ACTIVITY_RANKS -> read failure settles into P2 top!
    const afterRefresh = buildActivityCommandModel(
      makeInput({
        'mac:pane-fail': { readAt: NOW, touchedAt: NOW },
        'mac:pane-done-1': { readAt: NOW, touchedAt: NOW },
        'mac:pane-done-2': { readAt: NOW, touchedAt: NOW }
      }),
      {
        view: DEFAULT_AGENT_LIST_VIEW,
        statusFilter: 'all',
        hostFilter: null,
        query: '',
        committedRanks: NO_ACTIVITY_RANKS
      }
    )
    expect(afterRefresh.sections.map((s) => s.key)).toEqual(['recent'])
    expect(afterRefresh.sections[0].data.map((r) => r.key)).toEqual([
      'mac:pane-fail',
      'mac:pane-done-2',
      'mac:pane-done-1'
    ])
  })

  it('freezes row order during active scroll/swipe gestures while updating contents in place', () => {
    const fresh = [
      { key: 'b', text: 'updated-b' },
      { key: 'a', text: 'updated-a' },
      { key: 'c', text: 'new-c' }
    ]
    const ordered = applyFrozenKeyOrder(fresh, ['a', 'b'])
    expect(ordered).toEqual([
      { key: 'a', text: 'updated-a' },
      { key: 'b', text: 'updated-b' },
      { key: 'c', text: 'new-c' }
    ])
  })

  it('deduplicates context metadata cleanly across single host, multi-host and relayed sub-hosts', () => {
    // workspaceName === repo -> do not repeat repo; keep branch
    expect(
      buildActivityMetadataSegments({
        agentType: 'claude',
        desktopLabel: 'MacMini',
        repo: 'orca',
        workspaceName: 'orca',
        branch: 'feat/activity',
        showDesktop: false
      })
    ).toEqual({
      agentLabel: 'Claude',
      hostLabel: null,
      repoLabel: 'orca',
      workspaceBranchLabel: 'feat/activity'
    })

    // workspaceName === branch -> show once, plus relayed sub-host name even on single desktop
    expect(
      buildActivityMetadataSegments({
        agentType: 'codex',
        desktopLabel: 'MacMini',
        executionHostLabel: 'WSL-Ubuntu',
        repo: 'orca',
        workspaceName: 'fix-gradle',
        branch: 'fix-gradle',
        showDesktop: false
      })
    ).toEqual({
      agentLabel: 'Codex',
      hostLabel: 'WSL-Ubuntu',
      repoLabel: 'orca',
      workspaceBranchLabel: 'fix-gradle'
    })

    // Multi-host direct desktop shows desktop name + workspace/branch
    expect(
      buildActivityMetadataSegments({
        agentType: 'gemini',
        desktopLabel: 'WorkMac',
        repo: 'orca',
        workspaceName: 'activity-v1',
        branch: 'feat/v1',
        showDesktop: true
      })
    ).toEqual({
      agentLabel: 'Gemini',
      hostLabel: 'WorkMac',
      repoLabel: 'orca',
      workspaceBranchLabel: 'activity-v1 / feat/v1'
    })

    // Bot Home omits hidden "Bots" group and does not repeat botName in repo or workspaceBranchLabel
    expect(
      buildActivityMetadataSegments({
        agentType: 'claude',
        desktopLabel: 'MacMini',
        repo: 'Bots',
        workspaceName: 'Atlas',
        branch: '',
        showDesktop: true,
        botName: 'Atlas',
        botRole: 'home'
      })
    ).toEqual({
      agentLabel: 'Claude',
      hostLabel: 'MacMini',
      repoLabel: null,
      workspaceBranchLabel: null
    })

    // Bot Home keeps distinct real repo/branch context while still omitting duplicate botName
    expect(
      buildActivityMetadataSegments({
        agentType: 'claude',
        desktopLabel: 'MacMini',
        repo: 'orca',
        workspaceName: 'Atlas',
        branch: 'main',
        showDesktop: false,
        botName: 'Atlas',
        botRole: 'home'
      })
    ).toEqual({
      agentLabel: 'Claude',
      hostLabel: null,
      repoLabel: 'orca',
      workspaceBranchLabel: 'main'
    })

    // Bot Worker keeps repo/branch context without duplicating botName
    expect(
      buildActivityMetadataSegments({
        agentType: 'codex',
        desktopLabel: 'MacMini',
        repo: 'orca',
        workspaceName: 'fix-auth',
        branch: 'feat/fix-auth',
        showDesktop: false,
        botName: 'Atlas',
        botRole: 'worker'
      })
    ).toEqual({
      agentLabel: 'Codex',
      hostLabel: null,
      repoLabel: 'orca',
      workspaceBranchLabel: 'fix-auth / feat/fix-auth'
    })
  })

  it('caches last non-empty denoised assistant messages and detects structured chats on relayed hosts', () => {
    const sessionId = 'chat-42'
    const paneKey = chatPaneKey(sessionId)
    const info: HostWorktreeInfo = {
      hostId: 'mac',
      totalWorktrees: 1,
      activeCount: 1,
      agents: [
        makeEntry(
          makeAgent(paneKey, {
            lastAssistantMessage: 'Verdict: All checks passed.',
            prompt: 'Run checks'
          }),
          { executionHost: { id: 'runtime:linux-dev', label: 'Linux-Dev' } }
        )
      ]
    }
    expect(relayedHostHasStructuredSession(info, 'runtime:linux-dev')).toBe(true)
    expect(relayedHostHasStructuredSession(info, 'runtime:other')).toBe(false)

    const cache1 = updateLastAssistantMessageCache(new Map(), { mac: info }, new Map())
    expect(cache1.get(`mac:runtime:linux-dev:${paneKey}`)).toBe('All checks passed.')
    expect(denoiseAssistantMessage('yes', 'Run checks')).toBe('')
    expect(denoiseAssistantMessage('Run checks', 'Run checks')).toBe('')
  })

  it('updates canCloseTab dynamically across status changes and distinguishes synthetic vs live Bot Workers', () => {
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
      chatSessionId: 'atlas-home',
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
      readAt: NOW,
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
    const sideSession = 'side-dynamic'
    const workerSession = 'worker-dynamic'

    const baseInfo: HostWorktreeInfo = {
      hostId: 'mac',
      totalWorktrees: 2,
      activeCount: 2,
      agents: [
        makeEntry(
          makeAgent(chatPaneKey(sideSession), { state: 'working', orcaSessionId: sideSession }),
          {
            worktreeId: `folder:${bot.folderWorkspaceId}`,
            worktreeBot: bot.name,
            worktreeBotHome: true
          }
        ),
        makeEntry(
          makeAgent(chatPaneKey(workerSession), {
            state: 'working',
            orcaSessionId: workerSession,
            parentPaneKey: chatPaneKey(bot.chatSessionId!)
          }),
          { worktreeId: 'wt-worker-dyn', worktreeBot: bot.name }
        )
      ]
    }

    const whileWorking = buildActivityCommandModel(
      {
        hosts: [hostProfile('mac', 'Mac')],
        hostStates: { mac: 'connected' },
        worktreeInfo: { mac: baseInfo },
        now: NOW,
        marks: {},
        statusByRowKey: new Map(),
        lastMessageCache: new Map(),
        botIndex
      },
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )
    for (const row of whileWorking.sections.flatMap((s) => s.data)) {
      expect(row.canCloseTab, row.key).toBe(false)
    }

    // Overlay flips to usage-limit on sideSession -> still not closable; overlay flips to done on worker -> closable!
    const statusByRowKey = new Map<string, AgentSessionStatusSummary>([
      [
        `mac:${chatPaneKey(sideSession)}`,
        makeOverlay(sideSession, {
          status: 'idle',
          usageLimitContinue: { turnItemId: 't1', resetsAt: NOW + 60_000, state: 'scheduled' }
        })
      ],
      [
        `mac:${chatPaneKey(workerSession)}`,
        makeOverlay(workerSession, { status: 'idle', turnOutcome: 'success' })
      ]
    ])
    const afterOverlay = buildActivityCommandModel(
      {
        hosts: [hostProfile('mac', 'Mac')],
        hostStates: { mac: 'connected' },
        worktreeInfo: { mac: baseInfo },
        now: NOW,
        marks: {},
        statusByRowKey,
        lastMessageCache: new Map(),
        botIndex
      },
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )
    const rowsByKey = new Map(
      afterOverlay.sections.flatMap((s) => s.data).map((r) => [r.entry.agent.paneKey, r])
    )
    expect(rowsByKey.get(chatPaneKey(sideSession))?.canCloseTab).toBe(false)
    expect(rowsByKey.get(chatPaneKey(workerSession))?.depth).toBe(0)
    expect(rowsByKey.get(chatPaneKey(workerSession))?.canCloseTab).toBe(true)

    // Once sideSession truly settles (no usage-limit), it becomes closable
    statusByRowKey.set(
      `mac:${chatPaneKey(sideSession)}`,
      makeOverlay(sideSession, { status: 'idle', turnOutcome: 'success' })
    )
    const settled = buildActivityCommandModel(
      {
        hosts: [hostProfile('mac', 'Mac')],
        hostStates: { mac: 'connected' },
        worktreeInfo: { mac: baseInfo },
        now: NOW,
        marks: {},
        statusByRowKey,
        lastMessageCache: new Map(),
        botIndex
      },
      { view: DEFAULT_AGENT_LIST_VIEW, statusFilter: 'all', hostFilter: null, query: '' }
    )
    const settledSide = settled.sections
      .flatMap((s) => s.data)
      .find((r) => r.entry.agent.paneKey === chatPaneKey(sideSession))
    expect(settledSide?.canCloseTab).toBe(true)
  })
})
