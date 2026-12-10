import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../src/shared/bots/bot-sidebar-view'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { phoneBotSchema, type PhoneBot } from '../bots/host-bots-operations'
import type { HomeComputerEntry } from '../home/bots/home-computer-record'
import type { Translate } from '../i18n/mobile-i18n'
import { paletteForScheme } from '../theme/mobile-theme'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import { buildActivityBotIndex } from './activity-bot-index'
import type { ActivityCommandRow } from './activity-row-builder'
import {
  buildActivityCloseConfirmCopy,
  buildActivityCloseMissingConfirmCopy,
  buildActivityRowSwipeActions,
  canCloseActivityRowTab,
  canSwipeRemoveActivityRow,
  matchActivityRowTab,
  parseActivitySessionTabsList
} from './activity-tab-close'
import {
  buildActivityClearAllClearedConfirmCopy,
  buildActivityRemoveConfirmCopy
} from './activity-remove-copy'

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

describe('Activity tab close eligibility and tab matching', () => {
  it('enforces conservative boundaries in canCloseActivityRowTab', () => {
    const bot = makeBot()
    const botIndex = buildActivityBotIndex([makeComputer([bot])])
    const botHomePaneKey = chatPaneKey(bot.chatSessionId!)

    // Allowed: ordinary PTY, native Chat, split terminal pane, ordinary non-bot pinned tab
    expect(canCloseActivityRowTab(makeRow(), botIndex)).toBe(true)
    expect(
      canCloseActivityRowTab(
        makeRow({
          entry: makeEntry({ agent: makeAgent({ paneKey: chatPaneKey('chat-user-1') }) })
        }),
        botIndex
      )
    ).toBe(true)
    expect(
      canCloseActivityRowTab(
        makeRow({ entry: makeEntry({ agent: makeAgent({ paneKey: 'tab-1::leaf-2' }) }) }),
        botIndex
      )
    ).toBe(true)

    // Blocked: offline & locallyCleared & nested depth > 0
    expect(canCloseActivityRowTab(makeRow({ offline: true }), botIndex)).toBe(false)
    expect(canCloseActivityRowTab(makeRow({ locallyCleared: true }), botIndex)).toBe(false)
    expect(canCloseActivityRowTab(makeRow({ depth: 1 }), botIndex)).toBe(false)

    // Blocked: Bot Home Chat matched precisely by chatPaneKey(bot.chatSessionId) or orcaSessionId
    expect(
      canCloseActivityRowTab(
        makeRow({
          botRole: undefined,
          entry: makeEntry({
            worktreeId: 'wt-other',
            agent: makeAgent({ paneKey: botHomePaneKey })
          })
        }),
        botIndex
      )
    ).toBe(false)
    expect(
      canCloseActivityRowTab(
        makeRow({
          botRole: undefined,
          entry: makeEntry({
            worktreeId: 'wt-other',
            agent: makeAgent({
              paneKey: 'structured-agent-session-custom:slot',
              orcaSessionId: bot.chatSessionId ?? 'chat-bot-home-1'
            })
          })
        }),
        botIndex
      )
    ).toBe(false)

    // Allowed: settled non-Home background chat inside bot's folderWorkspaceId (`folder:<id>` and raw id)
    expect(
      canCloseActivityRowTab(
        makeRow({
          botRole: 'home',
          bot: { id: bot.id, name: bot.name, avatar: bot.avatar },
          entry: makeEntry({
            worktreeId: `folder:${bot.folderWorkspaceId}`,
            worktreeBotHome: true,
            agent: makeAgent({ paneKey: chatPaneKey('side-chat-in-bot-folder') })
          })
        }),
        botIndex
      )
    ).toBe(true)
    expect(
      canCloseActivityRowTab(
        makeRow({
          botRole: undefined,
          entry: makeEntry({
            worktreeId: bot.folderWorkspaceId,
            agent: makeAgent({
              paneKey: 'agent-chat-tab-v1-abc',
              orcaSessionId: 'side-chat-in-bot-folder'
            })
          })
        }),
        botIndex
      )
    ).toBe(true)
    // Allowed: standalone PTY inside Bot folder with explicit hasLivePty identity
    expect(
      canCloseActivityRowTab(
        makeRow({
          botRole: 'home',
          bot: { id: bot.id, name: bot.name, avatar: bot.avatar },
          entry: makeEntry({
            worktreeId: `folder:${bot.folderWorkspaceId}`,
            worktreeBotHome: true,
            agent: makeAgent({
              paneKey: 'tab-9:leaf-1',
              address: 'term-9',
              hasLivePty: true
            })
          })
        }),
        botIndex
      )
    ).toBe(true)

    // Allowed: settled non-synthetic flattened top-level Bot Worker in its own worktree
    expect(
      canCloseActivityRowTab(
        makeRow({
          depth: 0,
          botRole: 'worker',
          entry: makeEntry({ worktreeId: 'wt-worker-1' })
        }),
        botIndex
      )
    ).toBe(true)
    // Blocked: synthetic bots.chatTree worker, nested depth > 0 worker, and unattributed worktreeBot row with ambiguous paneKey
    expect(
      canCloseActivityRowTab(
        makeRow({
          depth: 0,
          synthetic: true,
          dispatchId: 'disp-1',
          entry: makeEntry({ dispatchId: 'disp-1', synthetic: true, worktreeId: 'wt-worker-1' })
        }),
        botIndex
      )
    ).toBe(false)
    expect(
      canCloseActivityRowTab(
        makeRow({
          depth: 1,
          botRole: 'worker',
          entry: makeEntry({ worktreeId: 'wt-worker-1' })
        }),
        botIndex
      )
    ).toBe(false)
    expect(
      canCloseActivityRowTab(
        makeRow({
          entry: makeEntry({ worktreeBot: 'Atlas', worktreeId: 'wt-worker-1' })
        }),
        botIndex
      )
    ).toBe(false)
  })

  it('parses session.tabs.list and matches slot-minted chat IDs, split terminals, and pinned tabs', () => {
    const tabs = parseActivitySessionTabsList({
      tabs: [
        {
          type: 'terminal',
          id: 'tab-1::leaf-1',
          parentTabId: 'tab-1',
          leafId: 'leaf-1',
          terminal: 'term-1',
          isPinned: false
        },
        {
          type: 'terminal',
          id: 'tab-1::leaf-2',
          parentTabId: 'tab-1',
          leafId: 'leaf-2',
          terminal: 'term-2',
          isPinned: true
        },
        {
          type: 'agent-session',
          id: 'slot-tab-77',
          sessionId: 'sess-new-clear',
          replacesSessionId: 'sess-old-1',
          isPinned: true
        }
      ]
    })
    expect(tabs).not.toBeNull()

    // Split terminal pane #2 matches exact tab.id and pinned + split flags
    const splitMatch = matchActivityRowTab(
      makeRow({
        entry: makeEntry({
          agent: makeAgent({ paneKey: 'tab-1:leaf-2', address: 'term-2' })
        })
      }),
      tabs!
    )
    expect(splitMatch).toEqual({
      tabId: 'tab-1::leaf-2',
      isPinned: true,
      isSplitTerminalPane: true
    })

    // Non-split single terminal returns isSplitTerminalPane: false
    const singleMatch = matchActivityRowTab(
      makeRow({ entry: makeEntry({ agent: makeAgent({ paneKey: 'tab-solo:leaf-a' }) }) }),
      [
        {
          type: 'terminal',
          id: 'tab-solo',
          parentTabId: 'tab-solo',
          leafId: 'leaf-a',
          terminal: 'term-solo',
          isPinned: false
        }
      ]
    )
    expect(singleMatch).toEqual({
      tabId: 'tab-solo',
      isPinned: false,
      isSplitTerminalPane: false
    })

    // Native chat matches minted slot tabId even when sessionId came from pre-/clear paneKey
    const chatMatch = matchActivityRowTab(
      makeRow({
        entry: makeEntry({
          agent: makeAgent({ paneKey: chatPaneKey('sess-old-1') })
        })
      }),
      tabs!
    )
    expect(chatMatch).toEqual({
      tabId: 'slot-tab-77',
      isPinned: true,
      isSplitTerminalPane: false
    })

    // Missing tab returns null
    expect(
      matchActivityRowTab(
        makeRow({ entry: makeEntry({ agent: makeAgent({ paneKey: 'missing:leaf' }) }) }),
        tabs!
      )
    ).toBeNull()
  })

  it('builds active/settled ConfirmModal copy and conservative swipe actions', () => {
    const activeCopy = buildActivityCloseConfirmCopy({
      title: 'Deploy script',
      dotState: 'working',
      isPinned: true,
      isSplitTerminalPane: true,
      t
    })
    expect(activeCopy.title).toContain('Stop and close')
    expect(activeCopy.confirmLabel).toBe('Stop & Close')
    expect(activeCopy.message).toContain('Deploy script')
    expect(activeCopy.message).toContain('split terminal pane')
    expect(activeCopy.message).toContain('pinned')

    const settledCopy = buildActivityCloseConfirmCopy({
      title: 'Build log',
      dotState: 'done',
      isPinned: false,
      isSplitTerminalPane: false,
      t
    })
    expect(settledCopy.title).toBe('Close this tab?')
    expect(settledCopy.confirmLabel).toBe('Close Tab')
    expect(settledCopy.message).toContain('cannot be undone')

    const colors = paletteForScheme('dark')
    const handlers = {
      onSetRead: vi.fn(),
      onClear: vi.fn(),
      onRestore: vi.fn(),
      onCloseTab: vi.fn(),
      onRemove: vi.fn()
    }

    // Online closeable clearable row: red leading Close, trailing [Read/Unread, Clear]
    const fullSwipe = buildActivityRowSwipeActions({
      row: makeRow({ canCloseTab: true, clearable: true, unread: true }),
      colors,
      t,
      handlers
    })
    expect(fullSwipe.leadingSwipe?.label).toBe('Close')
    expect(fullSwipe.leadingSwipe?.background).toBe(colors.statusRed)
    expect(Array.isArray(fullSwipe.trailingSwipe)).toBe(true)
    if (!Array.isArray(fullSwipe.trailingSwipe)) {
      throw new Error('Expected trailingSwipe array for clearable online row')
    }
    expect(fullSwipe.trailingSwipe.map((a) => a.label)).toEqual(['Read', 'Clear'])

    // Disallowed close (e.g. Bot Worker) has no leadingSwipe
    const workerSwipe = buildActivityRowSwipeActions({
      row: makeRow({ canCloseTab: false, clearable: false, unread: false }),
      colors,
      t,
      handlers
    })
    expect(workerSwipe.leadingSwipe).toBeUndefined()
    expect(Array.isArray(workerSwipe.trailingSwipe)).toBe(false)
    if (!workerSwipe.trailingSwipe || !('label' in workerSwipe.trailingSwipe)) {
      throw new Error('Expected single trailingSwipe action')
    }
    expect(workerSwipe.trailingSwipe.label).toBe('Unread')

    // Online locally cleared row has red leading Remove + blue trailing Restore
    const onRemove = vi.fn()
    const clearedSwipe = buildActivityRowSwipeActions({
      row: makeRow({ canCloseTab: false, locallyCleared: true, offline: false }),
      colors,
      t,
      handlers: { ...handlers, onRemove }
    })
    expect(clearedSwipe.leadingSwipe?.label).toBe('Remove')
    expect(clearedSwipe.leadingSwipe?.background).toBe(colors.statusRed)
    clearedSwipe.leadingSwipe?.onPress()
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(Array.isArray(clearedSwipe.trailingSwipe)).toBe(false)
    if (!clearedSwipe.trailingSwipe || !('label' in clearedSwipe.trailingSwipe)) {
      throw new Error('Expected single Restore trailingSwipe action')
    }
    expect(clearedSwipe.trailingSwipe.label).toBe('Restore')

    // Offline locally cleared row has no leadingSwipe
    const offlineClearedSwipe = buildActivityRowSwipeActions({
      row: makeRow({ offline: true, canCloseTab: false, locallyCleared: true }),
      colors,
      t,
      handlers
    })
    expect(offlineClearedSwipe.leadingSwipe).toBeUndefined()

    // Offline row has neither
    const offlineSwipe = buildActivityRowSwipeActions({
      row: makeRow({ offline: true, canCloseTab: false }),
      colors,
      t,
      handlers
    })
    expect(offlineSwipe.leadingSwipe).toBeUndefined()
    expect(offlineSwipe.trailingSwipe).toBeUndefined()

    // Settled synthetic depth-0 Bot Worker routes directly to red leading Remove (0 RPCs)
    const onSyntheticRemove = vi.fn()
    const settledSyntheticWorker = makeRow({
      canCloseTab: false,
      depth: 0,
      dotState: 'done',
      botRole: 'worker',
      dispatchId: 'disp-synth-1',
      synthetic: true,
      entry: makeEntry({ dispatchId: 'disp-synth-1', synthetic: true })
    })
    expect(canSwipeRemoveActivityRow(settledSyntheticWorker)).toBe(true)
    const synthSwipe = buildActivityRowSwipeActions({
      row: settledSyntheticWorker,
      colors,
      t,
      handlers: { ...handlers, onRemove: onSyntheticRemove }
    })
    expect(synthSwipe.leadingSwipe?.label).toBe('Remove')
    expect(synthSwipe.leadingSwipe?.background).toBe(colors.statusRed)
    synthSwipe.leadingSwipe?.onPress()
    expect(onSyntheticRemove).toHaveBeenCalledWith(settledSyntheticWorker)
    expect(handlers.onCloseTab).not.toHaveBeenCalled()

    // Active / usage-limit / stopping / nested / stale synthetic Bot Workers and Bot Home Chats get no leadingSwipe
    for (const disallowedRow of [
      { ...settledSyntheticWorker, dotState: 'working' as const },
      { ...settledSyntheticWorker, dotState: 'waiting' as const },
      { ...settledSyntheticWorker, dotState: 'done' as const, reason: 'usage-limit' as const },
      { ...settledSyntheticWorker, dotState: 'done' as const, stopping: true },
      { ...settledSyntheticWorker, depth: 1 },
      { ...settledSyntheticWorker, stale: true },
      makeRow({ canCloseTab: false, botRole: 'home', dotState: 'done' })
    ]) {
      expect(canSwipeRemoveActivityRow(disallowedRow)).toBe(false)
      expect(
        buildActivityRowSwipeActions({ row: disallowedRow, colors, t, handlers }).leadingSwipe
      ).toBeUndefined()
    }

    // Removal confirm copies
    expect(
      buildActivityRemoveConfirmCopy({
        title: 'Orphan',
        locallyCleared: true,
        worktreeMissing: true,
        t
      }).message
    ).toContain('no longer exists')
    expect(buildActivityClearAllClearedConfirmCopy({ count: 3, t }).message).toContain(
      'Idle and offline'
    )
    expect(buildActivityCloseMissingConfirmCopy({ title: 'Gone', t }).title).toBe(
      'Remove missing session?'
    )
  })
})
