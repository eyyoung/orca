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

import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { ActivityCommandRow } from '../activity/activity-row-builder'
import type { HostProfile } from '../host-catalog/host-profile'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { HomeAgentEntry } from '../worktree/catalog/home-worktree-info'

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
      onConfirm?: () => void
      onCancel: () => void
    } | null
    sheetProps: {
      visible: boolean
      title?: ReactNode
      actions: { id?: string; label: string; destructive?: boolean; onPress: () => void }[]
      onClose: () => void
    } | null
  } => ({
    confirmProps: null,
    sheetProps: null
  })
)

vi.mock('../platform/haptics/haptics', () => haptics)
vi.mock('../session/use-open-mobile-session', () => ({
  useOpenMobileSession: () => vi.fn()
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

const { useAgentListRowActions } = await import('./use-agent-list-row-actions')
const { getActivityDismissedSnapshot, resetActivityDismissedStoreForTests } =
  await import('../activity/mobile-activity-dismissed-store')

let renderer: ReactTestRenderer | null = null

beforeEach(() => {
  vi.clearAllMocks()
  storage.clear()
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
    paneKey: 'structured-agent-session-w1:leaf',
    orcaSessionId: 'w1',
    parentPaneKey: null,
    state: 'done',
    agentType: 'claude',
    prompt: 'Worker task',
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
    worktreeId: 'wt-worker-1',
    workspaceName: 'worker-wt',
    repo: 'orca',
    branch: 'feat/worker',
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
    title: 'Worker task',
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

describe('useAgentListRowActions long-press mutual exclusion & multi-key Remove', () => {
  it('enforces Close tab vs Remove from list mutual exclusion and removes synthetic/live Bot Workers with 0 RPCs & multi-key tombstones', async () => {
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
    const sendRequest = vi.fn()
    const client: RpcClient = {
      sendRequest,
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

    let result!: ReturnType<typeof useAgentListRowActions>
    function Harness() {
      result = useAgentListRowActions(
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
      return result.sheet
    }

    await act(async () => {
      renderer = create(createElement(Harness))
    })

    // 1. Settled Bot non-Home & live Bot Worker (`canCloseTab: true`) show Close tab only
    for (const closableRow of [
      makeRow({ canCloseTab: true, botRole: 'home' }),
      makeRow({ canCloseTab: true, botRole: 'worker', dispatchId: 'disp-live' })
    ]) {
      await act(async () => {
        result.handlers.onLongPress(closableRow)
      })
      expect(modalSpy.sheetProps?.actions.some((a) => a.id === 'close-tab')).toBe(true)
      expect(modalSpy.sheetProps?.actions.some((a) => a.id === 'remove-from-list')).toBe(false)
    }

    // 2. Settled synthetic Bot Worker (`canCloseTab: false`) shows Remove from list only;
    // direct onRemove confirms with 0 RPCs and dismisses row.key + dispatchId + botChatSessionId
    const syntheticWorker = makeRow({
      key: 'mac:bot-worker:dispatch:disp-synth',
      canCloseTab: false,
      botRole: 'worker',
      dispatchId: 'disp-synth',
      botChatSessionId: 'synth-chat-1',
      synthetic: true,
      entry: makeEntry({
        dispatchId: 'disp-synth',
        botChatSessionId: 'synth-chat-1',
        synthetic: true,
        agent: makeAgent({ paneKey: 'bot-worker:dispatch:disp-synth', orcaSessionId: undefined })
      })
    })
    await act(async () => {
      result.handlers.onLongPress(syntheticWorker)
    })
    expect(modalSpy.sheetProps?.actions.some((a) => a.id === 'close-tab')).toBe(false)
    expect(modalSpy.sheetProps?.actions.some((a) => a.id === 'remove-from-list')).toBe(true)

    await act(async () => {
      result.handlers.onRemove(syntheticWorker)
    })
    expect(modalSpy.confirmProps?.visible).toBe(true)
    expect(sendRequest).not.toHaveBeenCalled()
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
    })
    expect(sendRequest).not.toHaveBeenCalled()
    const snap = getActivityDismissedSnapshot()
    expect(snap['mac:bot-worker:dispatch:disp-synth']).toBeDefined()
    expect(snap[`mac:${chatPaneKey('synth-chat-1')}`]).toBeDefined()

    // 3. Long-press Remove from list on an active live Bot Worker also writes multi-key dismiss targets
    const activeLiveWorker = makeRow({
      key: 'mac:structured-agent-session-w2:slot',
      canCloseTab: false,
      dotState: 'working',
      clearable: false,
      botRole: 'worker',
      dispatchId: 'disp-active-w2',
      entry: makeEntry({
        dispatchId: 'disp-active-w2',
        agent: makeAgent({
          paneKey: 'structured-agent-session-w2:slot',
          orcaSessionId: 'w2',
          state: 'working'
        })
      })
    })
    await act(async () => {
      result.handlers.onLongPress(activeLiveWorker)
    })
    const removeAction = modalSpy.sheetProps?.actions.find((a) => a.id === 'remove-from-list')
    expect(removeAction).toBeDefined()
    await act(async () => {
      removeAction?.onPress()
    })
    await act(async () => {
      modalSpy.confirmProps?.onConfirm?.()
    })
    const snap2 = getActivityDismissedSnapshot()
    expect(snap2[activeLiveWorker.key]).toBeDefined()
    expect(snap2['mac:bot-worker:dispatch:disp-active-w2']).toBeDefined()
    expect(snap2[`mac:${chatPaneKey('w2')}`]).toBeDefined()
  })
})
