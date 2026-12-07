import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, create } from 'react-test-renderer'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'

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

const {
  clearManualUnreadMarks,
  getActivityMarksSnapshot,
  isRowClearedLocally,
  loadActivityMarks,
  markActivityRowsCleared,
  markActivityRowsRead,
  markActivityRowsUnread,
  mergeHostAcknowledgedReads,
  pruneActivityMarks,
  resetActivityMarksStoreForTests,
  resolveHybridUnread,
  restoreActivityRowsCleared
} = await import('./mobile-activity-marks-store')
const { syncHostAcknowledgedReads } = await import('./use-host-acknowledged-reads')
const { isWindowlessActivityError, useAgentActivityWrites } =
  await import('../agents/use-agent-activity-writes')

describe('Hybrid mobile activity marks store', () => {
  beforeEach(() => {
    storage.clear()
    resetActivityMarksStoreForTests()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('persists local read, unread, clear and undo restore across reloads', async () => {
    markActivityRowsRead([{ key: 'desk:pane-1', at: 1_000 }], 1_000)
    expect(
      resolveHybridUnread({
        dotState: 'done',
        timeAt: 1_000,
        serverUnread: undefined,
        mark: getActivityMarksSnapshot()['desk:pane-1']
      })
    ).toBe(false)

    // Marking unread overrides readAt even within the same millisecond.
    markActivityRowsUnread([{ key: 'desk:pane-1', turnAt: 1_000 }], 1_000)
    expect(
      resolveHybridUnread({
        dotState: 'done',
        timeAt: 1_000,
        serverUnread: undefined,
        mark: getActivityMarksSnapshot()['desk:pane-1']
      })
    ).toBe(true)

    // Clear returns previous clearedAt so Undo restores exact prior state.
    const previous = markActivityRowsCleared([{ key: 'desk:pane-1', at: 1_000 }], 2_000)
    expect(previous).toEqual({ 'desk:pane-1': undefined })
    expect(isRowClearedLocally(getActivityMarksSnapshot()['desk:pane-1'], 1_000, 'done')).toBe(true)
    // Live working turns are never hidden by an earlier clear.
    expect(isRowClearedLocally(getActivityMarksSnapshot()['desk:pane-1'], 1_000, 'working')).toBe(
      false
    )
    // A newer turn past clearedAt automatically resurfaces.
    expect(isRowClearedLocally(getActivityMarksSnapshot()['desk:pane-1'], 3_000, 'done')).toBe(
      false
    )

    restoreActivityRowsCleared(previous, 2_500)
    expect(isRowClearedLocally(getActivityMarksSnapshot()['desk:pane-1'], 1_000, 'done')).toBe(
      false
    )

    await vi.waitFor(() => {
      expect(storage.get('orca:mobileActivityMarks:v1')).toBeTruthy()
    })
    resetActivityMarksStoreForTests()
    const reloaded = await loadActivityMarks()
    expect(reloaded['desk:pane-1']?.readAt).toBe(1_000)
  })

  it('evicts oldest touched marks beyond the 500-entry LRU cap', () => {
    const marks: Record<string, { readAt: number; touchedAt: number }> = {}
    for (let i = 1; i <= 520; i += 1) {
      marks[`h:pane-${i}`] = { readAt: i, touchedAt: i }
    }
    const pruned = pruneActivityMarks(marks, 500)
    expect(Object.keys(pruned)).toHaveLength(500)
    expect(pruned['h:pane-1']).toBeUndefined()
    expect(pruned['h:pane-20']).toBeUndefined()
    expect(pruned['h:pane-21']).toBeDefined()
    expect(pruned['h:pane-520']).toBeDefined()
  })

  it('merges direct-host ui.get acknowledgedAgentsByPaneKey baseline without overwriting newer reads', async () => {
    markActivityRowsRead([{ key: 'desk:pane-new', at: 5_000 }], 5_000)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal mock client for ui.get read.
    const client = {
      sendRequest: vi.fn(async (method: string) =>
        method === 'ui.get'
          ? {
              ok: true,
              result: {
                ui: {
                  acknowledgedAgentsByPaneKey: {
                    'pane-old': 2_000,
                    'pane-new': 1_000
                  }
                }
              }
            }
          : { ok: false }
      )
    } as unknown as RpcClient

    await syncHostAcknowledgedReads('desk', client)
    const snap = getActivityMarksSnapshot()
    expect(snap['desk:pane-old']?.readAt).toBe(2_000)
    expect(snap['desk:pane-new']?.readAt).toBe(5_000)

    // Subsequent merge with a newer manual unread keeps manual unread intact if newer than ackAt.
    markActivityRowsUnread([{ key: 'desk:pane-old', turnAt: 2_000 }], 3_000)
    mergeHostAcknowledgedReads('desk', { 'pane-old': 2_500 }, 2_500)
    expect(getActivityMarksSnapshot()['desk:pane-old']?.manualUnreadAt).toBe(3_000)
    clearManualUnreadMarks(['desk:pane-old'])
    expect(getActivityMarksSnapshot()['desk:pane-old']?.manualUnreadAt).toBeUndefined()
  })

  it('routes relayed sub-host writes with executionHost envelope and degrades headless unread silently', async () => {
    const calls: { method: string; params: unknown; executionHost?: string }[] = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: mock RpcClient captures envelopes and simulates headless error.
    const client = {
      sendRequest: vi.fn(
        async (
          method: string,
          params: unknown,
          options?: { envelope?: { executionHost?: string } }
        ) => {
          calls.push({ method, params, executionHost: options?.envelope?.executionHost })
          if (
            method === 'agentActivity.setRead' &&
            typeof params === 'object' &&
            params !== null &&
            'read' in params &&
            params.read === false
          ) {
            return {
              ok: false,
              error: {
                code: 'agent_activity_needs_desktop_window',
                message: 'agent_activity_needs_desktop_window'
              }
            }
          }
          return { ok: true, result: { applied: true } }
        }
      ),
      subscribe: vi.fn(() => () => {}),
      updateTerminalSubscriptionViewport: vi.fn(),
      getState: () => 'connected' as const,
      getReconnectAttempt: () => 0,
      getLastConnectedAt: () => 1,
      onStateChange: () => () => {},
      notifyForeground: () => {},
      close: () => {}
    } as unknown as RpcClient

    expect(isWindowlessActivityError(new Error('agent_activity_needs_desktop_window'))).toBe(true)

    const refetchHost = vi.fn(async () => {})
    let api!: ReturnType<typeof useAgentActivityWrites>
    function Harness() {
      api = useAgentActivityWrites([{ hostId: 'desk', client }], refetchHost)
      return null
    }
    let renderer!: ReturnType<typeof create>
    await act(async () => {
      renderer = create(<Harness />)
    })

    const relayedRow = {
      key: 'desk:runtime:linux-dev:pane-9',
      hostId: 'desk',
      timeAt: 4_000,
      entry: {
        executionHost: { id: 'runtime:linux-dev' as const, label: 'Linux-Dev' },
        agent: { paneKey: 'pane-9', activity: undefined }
      }
    }

    // 1. Mark read on relayed sub-host -> routed with executionHost envelope.
    let failures: Awaited<ReturnType<typeof api.apply>> = []
    await act(async () => {
      failures = await api.apply([relayedRow], { unread: false })
    })
    expect(failures).toEqual([])
    expect(calls[0]).toMatchObject({
      method: 'agentActivity.setRead',
      executionHost: 'runtime:linux-dev',
      params: { paneKeys: ['pane-9'], read: true, upToTimestamp: 4_000 }
    })
    expect(refetchHost).toHaveBeenCalledWith('desk', 'runtime:linux-dev')

    // 2. Mark unread on headless/relayed sub-host -> windowless error degrades silently to localManualUnreadAt!
    await act(async () => {
      failures = await api.apply([relayedRow], { unread: true })
    })
    expect(failures).toEqual([])
    expect(getActivityMarksSnapshot()[relayedRow.key]?.manualUnreadAt).toBeGreaterThan(4_000)
    expect(
      resolveHybridUnread({
        dotState: 'done',
        timeAt: 4_000,
        serverUnread: undefined,
        mark: getActivityMarksSnapshot()[relayedRow.key]
      })
    ).toBe(true)

    await act(async () => {
      renderer.unmount()
    })
  })
})
