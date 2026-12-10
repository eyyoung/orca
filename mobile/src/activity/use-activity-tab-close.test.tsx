import { createElement, type ReactNode } from 'react'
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

import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { HostProfile } from '../host-catalog/host-profile'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'
import type { ActivityCommandRow } from './activity-row-builder'

const haptics = vi.hoisted(() => ({
  triggerMediumImpact: vi.fn(),
  triggerError: vi.fn()
}))

const navigation = vi.hoisted(() => ({
  openMobileSession: vi.fn()
}))

type MockConfirmProps = {
  visible: boolean
  title: string
  message?: string
  confirmLabel?: string
  destructive?: boolean
  onConfirm?: () => void
  onCancel: () => void
}

type MockSheetProps = {
  visible: boolean
  title?: ReactNode
  actions: {
    id?: string
    label: string
    destructive?: boolean
    closeBeforePress?: boolean
    onPress: () => void
  }[]
  onClose: () => void
}

const modalSpy = vi.hoisted(
  (): { confirmProps: MockConfirmProps | null; sheetProps: MockSheetProps | null } => ({
    confirmProps: null,
    sheetProps: null
  })
)

vi.mock('../platform/haptics/haptics', () => haptics)
vi.mock('../session/use-open-mobile-session', () => ({
  useOpenMobileSession: () => navigation.openMobileSession
}))
vi.mock('../platform/clipboard/clipboard', () => ({
  useClipboardWriter: () => ({ writeText: vi.fn(async () => {}) })
}))
vi.mock('../components/sheets/ConfirmModal', () => ({
  ConfirmModal: (props: NonNullable<typeof modalSpy.confirmProps>) => {
    modalSpy.confirmProps = props
    return null
  }
}))
vi.mock('../components/sheets/ActionSheetModal', () => ({
  ActionSheetModal: (props: NonNullable<typeof modalSpy.sheetProps>) => {
    modalSpy.sheetProps = props
    return null
  }
}))
vi.mock('../components/feedback/TransientToast', () => ({
  TransientToast: () => null,
  useTransientToast: () => ({
    message: null,
    action: undefined,
    showToast: vi.fn(),
    showActionToast: vi.fn()
  })
}))

const { useActivityTabClose } = await import('./use-activity-tab-close')
const { useAgentListRowActions } = await import('../agents/use-agent-list-row-actions')
const { ActivitySectionHeader } = await import('./ActivitySectionHeader')
const { getActivityMarksSnapshot, markActivityRowsCleared, resetActivityMarksStoreForTests } =
  await import('./mobile-activity-marks-store')
const { getActivityDismissedSnapshot, resetActivityDismissedStoreForTests } =
  await import('./mobile-activity-dismissed-store')

let renderer: ReactTestRenderer | null = null

beforeEach(() => {
  vi.clearAllMocks()
  storage.clear()
  resetActivityMarksStoreForTests()
  resetActivityDismissedStoreForTests()
  modalSpy.confirmProps = null
  modalSpy.sheetProps = null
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
    state: 'working',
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
    dotState: 'working',
    timeAt: 2000,
    stale: false,
    offline: false,
    unread: false,
    clearable: false,
    depth: 0,
    reason: null,
    stopping: false,
    locallyCleared: false,
    canCloseTab: true,
    naturalPartition: 'working',
    naturalSubRank: 0,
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

describe('useActivityTabClose & long-press integration', () => {
  it('resolves slot-minted pinned chat on relayed executionHost, confirms via ConfirmModal, passes force: true, and hides row pending refresh', async () => {
    const refetchHostAgents = vi.fn(async () => {})
    const addPending = vi.fn()
    const removePending = vi.fn()
    const showToast = vi.fn()

    const { client, calls } = makeFakeClient(async (method) => {
      if (method === 'session.tabs.list') {
        return {
          id: 'req-1',
          ok: true,
          result: {
            tabs: [{ type: 'agent-session', id: 'slot-chat-99', sessionId: 's1', isPinned: true }]
          }
        }
      }
      if (method === 'session.tabs.close') {
        return { id: 'req-2', ok: true, result: { closed: true, retirementConfirmed: true } }
      }
      return { id: 'req-err', ok: false, error: { code: 'unexpected', message: method } }
    })

    let api!: ReturnType<typeof useActivityTabClose>
    function Harness() {
      api = useActivityTabClose({
        clients: [{ hostId: 'mac', client }],
        refetchHostAgents,
        onAddPendingClosedKey: addPending,
        onRemovePendingClosedKey: removePending,
        showToast
      })
      return api.closeModal
    }

    await act(async () => {
      renderer = create(createElement(Harness))
    })

    const relayedRow = makeRow({
      entry: makeEntry({
        executionHost: { id: 'runtime:linux-box', label: 'Linux Box' },
        agent: makeAgent({ paneKey: 'structured-agent-session-s1:slot-leaf', orcaSessionId: 's1' })
      })
    })

    await act(async () => {
      api.requestCloseTab(relayedRow)
      await flushAsync()
    })

    expect(calls[0]).toEqual({
      method: 'session.tabs.list',
      params: { worktree: 'id:wt-1' },
      executionHost: 'runtime:linux-box'
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    expect(modalSpy.confirmProps?.destructive).toBe(true)
    expect(modalSpy.confirmProps?.title).toContain('Stop and close')
    expect(modalSpy.confirmProps?.message).toContain('pinned')

    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
      await flushAsync()
    })

    expect(haptics.triggerMediumImpact).toHaveBeenCalledTimes(1)
    expect(calls[1]).toEqual({
      method: 'session.tabs.close',
      params: { worktree: 'id:wt-1', tabId: 'slot-chat-99', reason: 'user', force: true },
      executionHost: 'runtime:linux-box'
    })
    expect(addPending).toHaveBeenCalledWith(relayedRow.key)
    expect(refetchHostAgents).toHaveBeenCalledWith('mac', 'runtime:linux-box')
    expect(removePending).not.toHaveBeenCalled()
    expect(getActivityDismissedSnapshot()).toEqual({})
  })

  it('closes single split terminal pane via parentTabId::leafId and handles missing/refused tabs', async () => {
    const refetchHostAgents = vi.fn(async () => {})
    const addPending = vi.fn()
    const removePending = vi.fn()
    const showToast = vi.fn()

    let mode: 'split' | 'missing' | 'refused' = 'split'
    const { client, calls } = makeFakeClient(async (method) => {
      if (method === 'session.tabs.list') {
        if (mode === 'missing') {
          return { id: 'req-1', ok: true, result: { tabs: [] } }
        }
        return {
          id: 'req-1',
          ok: true,
          result: {
            tabs: [
              { type: 'terminal', id: 'p1::l1', parentTabId: 'p1', leafId: 'l1', terminal: 't1' },
              { type: 'terminal', id: 'p1::l2', parentTabId: 'p1', leafId: 'l2', terminal: 't2' }
            ]
          }
        }
      }
      if (method === 'session.tabs.close') {
        if (mode === 'refused') {
          return {
            id: 'req-2',
            ok: true,
            result: { closed: true, refused: true, refusalReason: 'terminal_tab_pinned' }
          }
        }
        return { id: 'req-2', ok: true, result: { closed: true } }
      }
      return { id: 'req-err', ok: false, error: { code: 'unexpected', message: method } }
    })

    let api!: ReturnType<typeof useActivityTabClose>
    function Harness() {
      api = useActivityTabClose({
        clients: [{ hostId: 'mac', client }],
        refetchHostAgents,
        onAddPendingClosedKey: addPending,
        onRemovePendingClosedKey: removePending,
        showToast
      })
      return api.closeModal
    }
    await act(async () => {
      renderer = create(createElement(Harness))
    })

    const splitRow = makeRow({
      dotState: 'done',
      naturalPartition: 'recent',
      entry: makeEntry({
        agent: makeAgent({
          paneKey: 'p1:l2',
          orcaSessionId: undefined,
          address: 't2',
          state: 'done'
        })
      })
    })

    // 1. Split pane confirm
    await act(async () => {
      api.requestCloseTab(splitRow)
      await flushAsync()
    })
    expect(modalSpy.confirmProps?.message).toContain('split terminal pane')
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
      await flushAsync()
    })
    expect(calls[1]?.params).toEqual({ worktree: 'id:wt-1', tabId: 'p1::l2', reason: 'user' })

    // 2. Missing tab (tabs: []) opens remove-missing ConfirmModal; cancel only refreshes without dismissing
    mode = 'missing'
    await act(async () => {
      api.requestCloseTab(splitRow)
      await flushAsync()
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    expect(modalSpy.confirmProps?.title).toBe('Remove missing session?')
    await act(async () => {
      modalSpy.confirmProps?.onCancel()
      await flushAsync()
    })
    expect(refetchHostAgents).toHaveBeenCalledWith('mac', undefined)
    expect(getActivityDismissedSnapshot()[splitRow.key]).toBeUndefined()

    // 2b. Confirming remove-missing writes dismissedAt, clears clearedAt, triggers medium haptic, and refreshes
    markActivityRowsCleared([{ key: splitRow.key, at: splitRow.timeAt }], splitRow.timeAt)
    refetchHostAgents.mockClear()
    haptics.triggerMediumImpact.mockClear()
    await act(async () => {
      api.requestCloseTab(splitRow)
      await flushAsync()
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
      await flushAsync()
    })
    expect(haptics.triggerMediumImpact).toHaveBeenCalledTimes(1)
    expect(getActivityDismissedSnapshot()[splitRow.key]?.dismissedAt).toBeGreaterThanOrEqual(
      splitRow.timeAt
    )
    expect(getActivityMarksSnapshot()[splitRow.key]?.clearedAt).toBeUndefined()
    expect(refetchHostAgents).toHaveBeenCalledWith('mac', undefined)

    // 3. Refused close restores row, triggers error haptic, shows pinned error toast
    mode = 'refused'
    await act(async () => {
      api.requestCloseTab(splitRow)
      await flushAsync()
    })
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
      await flushAsync()
    })
    expect(removePending).toHaveBeenCalledWith(splitRow.key)
    expect(haptics.triggerError).toHaveBeenCalledTimes(1)
    expect(showToast).toHaveBeenLastCalledWith('Couldn’t close a pinned tab.')
  })

  it('prompts remove-missing ConfirmModal when session.tabs.list returns worktree_not_found', async () => {
    const refetchHostAgents = vi.fn(async () => {})
    const { client } = makeFakeClient(async () => ({
      id: 'req-wt-gone',
      ok: false,
      error: { code: 'worktree_not_found', message: 'Worktree removed' }
    }))

    let api!: ReturnType<typeof useActivityTabClose>
    function Harness() {
      api = useActivityTabClose({
        clients: [{ hostId: 'mac', client }],
        refetchHostAgents,
        onAddPendingClosedKey: vi.fn(),
        onRemovePendingClosedKey: vi.fn(),
        showToast: vi.fn()
      })
      return api.closeModal
    }

    await act(async () => {
      renderer = create(createElement(Harness))
    })

    const row = makeRow()
    await act(async () => {
      api.requestCloseTab(row)
      await flushAsync()
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    expect(modalSpy.confirmProps?.title).toBe('Remove missing session?')
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
      await flushAsync()
    })
    expect(getActivityDismissedSnapshot()[row.key]).toBeDefined()
    expect(refetchHostAgents).toHaveBeenCalledWith('mac', undefined)
  })

  it('includes destructive Close tab with closeBeforePress: true only for close-eligible rows in ActionSheetModal', async () => {
    const hosts: HostProfile[] = [
      {
        id: 'mac',
        name: 'Mac',
        endpoint: 'https://example.invalid',
        deviceToken: 'tok',
        publicKeyB64: 'pub',
        lastConnected: 1
      }
    ]
    const { client } = makeFakeClient(async () => ({
      id: 'req-1',
      ok: true,
      result: { tabs: [{ type: 'terminal', id: 'tab-1', parentTabId: 'tab-1', leafId: 'leaf-1' }] }
    }))

    let actionsResult!: ReturnType<typeof useAgentListRowActions>
    function Harness() {
      actionsResult = useAgentListRowActions(
        0,
        hosts,
        vi.fn(async () => []),
        vi.fn(() => ({})),
        vi.fn(),
        {
          clients: [{ hostId: 'mac', client }],
          refetchHostAgents: vi.fn(async () => {}),
          onAddPendingClosedKey: vi.fn(),
          onRemovePendingClosedKey: vi.fn()
        }
      )
      return actionsResult.sheet
    }

    await act(async () => {
      renderer = create(createElement(Harness))
    })

    // Close-eligible row exposes destructive Close tab and hides Remove from list
    await act(async () => {
      actionsResult.handlers.onLongPress(makeRow({ canCloseTab: true }))
    })
    const closeAction = modalSpy.sheetProps?.actions.find((item) => item.id === 'close-tab')
    expect(closeAction).toMatchObject({
      id: 'close-tab',
      destructive: true,
      closeBeforePress: true
    })
    expect(modalSpy.sheetProps?.actions.some((item) => item.id === 'remove-from-list')).toBe(false)

    // Worker / Bot Home row (canCloseTab: false) hides Close tab and exposes destructive Remove from list
    const workerRow = makeRow({ canCloseTab: false, botRole: 'worker', worktreeMissing: true })
    await act(async () => {
      actionsResult.handlers.onLongPress(workerRow)
    })
    expect(modalSpy.sheetProps?.actions.some((item) => item.id === 'close-tab')).toBe(false)
    const removeAction = modalSpy.sheetProps?.actions.find((item) => item.id === 'remove-from-list')
    expect(removeAction).toMatchObject({
      id: 'remove-from-list',
      destructive: true,
      closeBeforePress: true
    })

    // Confirming Remove from list writes dismissedAt
    await act(async () => {
      removeAction?.onPress()
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    expect(modalSpy.confirmProps?.message).toContain('no longer exists')
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
    })
    expect(getActivityDismissedSnapshot()[workerRow.key]).toBeDefined()

    // Offline row never exposes Remove from list
    await act(async () => {
      actionsResult.handlers.onLongPress(makeRow({ offline: true, canCloseTab: false }))
    })
    expect(modalSpy.sheetProps?.actions.some((item) => item.id === 'remove-from-list')).toBe(false)

    // Batch Clear all cleared rows confirms and dismisses ONLY online locallyCleared rows (never idle or offline)
    const clearedOnline = makeRow({
      key: 'mac:cleared-1',
      locallyCleared: true,
      canCloseTab: false
    })
    const idleOnline = makeRow({
      key: 'mac:idle-1',
      locallyCleared: false,
      canCloseTab: false,
      dotState: 'idle'
    })
    const offlineRow = makeRow({
      key: 'mac:offline-1',
      locallyCleared: true,
      offline: true,
      canCloseTab: false
    })
    markActivityRowsCleared(
      [{ key: clearedOnline.key, at: clearedOnline.timeAt }],
      clearedOnline.timeAt
    )
    await act(async () => {
      actionsResult.handlers.onRemoveCleared([clearedOnline, idleOnline, offlineRow])
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    expect(modalSpy.confirmProps?.message).toContain('Idle and offline')
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
    })
    expect(getActivityDismissedSnapshot()[clearedOnline.key]).toBeDefined()
    expect(getActivityMarksSnapshot()[clearedOnline.key]?.clearedAt).toBeUndefined()
    expect(getActivityDismissedSnapshot()[idleOnline.key]).toBeUndefined()
    expect(getActivityDismissedSnapshot()[offlineRow.key]).toBeUndefined()
  })

  it('renders Clear all in ActivitySectionHeader collapsed bar and calls stopPropagation without toggling collapse', async () => {
    const onToggleCollapsed = vi.fn()
    const onClearAllCleared = vi.fn()
    const stopPropagation = vi.fn()

    await act(async () => {
      renderer = create(
        createElement(ActivitySectionHeader, {
          kind: 'collapsed',
          count: 3,
          first: false,
          collapsedOpen: false,
          counts: {
            all: 0,
            needsYou: 0,
            working: 0,
            done: 0,
            idle: 1,
            cleared: 2,
            offline: 1
          },
          offlineHostsCount: 0,
          onToggleCollapsed,
          onClearAllCleared
        })
      )
    })

    const clearAllButton = renderer?.root.find(
      (node) => node.props.accessibilityLabel === 'Clear all'
    )
    expect(clearAllButton).toBeDefined()
    await act(async () => {
      clearAllButton?.props.onPress({ stopPropagation })
    })
    expect(stopPropagation).toHaveBeenCalledTimes(1)
    expect(onClearAllCleared).toHaveBeenCalledTimes(1)
    expect(onToggleCollapsed).not.toHaveBeenCalled()
  })
})
