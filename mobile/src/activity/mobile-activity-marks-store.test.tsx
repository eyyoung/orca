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
  clearActivityRowsClearedMarks,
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
const {
  ACTIVITY_DISMISSED_TTL_MS,
  dismissActivityRows,
  getActivityDismissedSnapshot,
  isRowDismissedLocally,
  loadActivityDismissed,
  pruneActivityDismissed,
  resetActivityDismissedStoreForTests
} = await import('./mobile-activity-dismissed-store')
const { collectStaleClearedMarkKeys, STALE_CLEARED_GC_CONFIRM_MS, useStaleClearedMarksGc } =
  await import('./use-stale-cleared-marks-gc')
const { syncHostAcknowledgedReads } = await import('./use-host-acknowledged-reads')
const { isWindowlessActivityError, useAgentActivityWrites } =
  await import('../agents/use-agent-activity-writes')

describe('Hybrid mobile activity marks store', () => {
  beforeEach(() => {
    storage.clear()
    resetActivityMarksStoreForTests()
    resetActivityDismissedStoreForTests()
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

  it('persists dismissedAt in an isolated AsyncStorage store, strips clearedAt, enforces 30d TTL + 500 LRU, and stays immune to readAt churn', async () => {
    const baseNow = 10_000_000_000
    markActivityRowsRead([{ key: 'desk:bot-worker-1', at: baseNow - 500 }], baseNow - 500)
    markActivityRowsCleared([{ key: 'desk:bot-worker-1', at: baseNow - 100 }], baseNow)
    expect(getActivityMarksSnapshot()['desk:bot-worker-1']?.clearedAt).toBe(baseNow)

    // Normal Clear/Restore never touches dismissed store.
    expect(getActivityDismissedSnapshot()).toEqual({})

    // Dismiss writes isolated store, sets dismissedAt >= Math.max(at, now), and strips clearedAt while keeping readAt.
    dismissActivityRows([{ key: 'desk:bot-worker-1', at: baseNow + 200 }], baseNow + 100)
    expect(getActivityMarksSnapshot()['desk:bot-worker-1']?.clearedAt).toBeUndefined()
    expect(getActivityMarksSnapshot()['desk:bot-worker-1']?.readAt).toBe(baseNow - 500)
    const dismissedEntry = getActivityDismissedSnapshot()['desk:bot-worker-1']
    expect(dismissedEntry?.dismissedAt).toBe(baseNow + 200)
    expect(isRowDismissedLocally(dismissedEntry, baseNow + 200)).toBe(true)
    expect(isRowDismissedLocally(dismissedEntry, baseNow + 201)).toBe(false)

    // Flooding 600 readAt entries into marks store never evicts the dismissed entry.
    const bulkReads = Array.from({ length: 600 }, (_, i) => ({
      key: `desk:read-flood-${i}`,
      at: baseNow + 1_000 + i
    }))
    markActivityRowsRead(bulkReads, baseNow + 2_000)
    expect(Object.keys(getActivityMarksSnapshot())).toHaveLength(500)
    expect(getActivityDismissedSnapshot()['desk:bot-worker-1']?.dismissedAt).toBe(baseNow + 200)

    await vi.waitFor(() => {
      expect(storage.get('orca:mobileActivityDismissed:v1')).toBeTruthy()
    })

    // Reload preserves dismissed entry within TTL and prunes entries expired past 30d TTL.
    storage.set(
      'orca:mobileActivityDismissed:v1',
      JSON.stringify({
        'desk:bot-worker-1': { dismissedAt: baseNow + 200, touchedAt: baseNow + 200 },
        'desk:expired': {
          dismissedAt: baseNow - ACTIVITY_DISMISSED_TTL_MS - 1_000,
          touchedAt: baseNow - ACTIVITY_DISMISSED_TTL_MS - 1_000
        }
      })
    )
    resetActivityDismissedStoreForTests()
    const reloaded = await loadActivityDismissed(baseNow + 500)
    expect(reloaded['desk:bot-worker-1']?.dismissedAt).toBe(baseNow + 200)
    expect(reloaded['desk:expired']).toBeUndefined()

    // Dismissed store enforces its own 500-entry LRU cap.
    const many: Record<string, { dismissedAt: number; touchedAt: number }> = {}
    for (let i = 1; i <= 520; i += 1) {
      many[`h:d-${i}`] = { dismissedAt: baseNow + i, touchedAt: baseNow + i }
    }
    const pruned = pruneActivityDismissed(many, baseNow + 600)
    expect(Object.keys(pruned)).toHaveLength(500)
    expect(pruned['h:d-1']).toBeUndefined()
    expect(pruned['h:d-21']).toBeDefined()
    expect(pruned['h:d-520']).toBeDefined()
  })

  it('safely GCs stale clearedAt marks only after continuous online observation and never while offline or on transient misses', async () => {
    vi.useFakeTimers()
    try {
      const now = 50_000_000
      markActivityRowsRead([{ key: 'mac:pane-deleted', at: now - 1_000 }], now - 1_000)
      markActivityRowsCleared([{ key: 'mac:pane-deleted', at: now - 500 }], now)

      const makeInput = (opts: {
        connected: boolean
        catalogUnavailable?: boolean
        rows?: { worktreeId: string }[]
      }) => {
        const connectionState: 'connected' | 'disconnected' = opts.connected
          ? 'connected'
          : 'disconnected'
        return {
          hosts: [
            {
              id: 'mac',
              name: 'Mac',
              endpoint: 'https://example.invalid',
              deviceToken: 'tok',
              publicKeyB64: 'pub',
              lastConnected: now
            }
          ],
          hostStates: { mac: connectionState },
          worktreeInfo: {
            mac: {
              hostId: 'mac',
              totalWorktrees: opts.rows?.length ?? 0,
              activeCount: 0,
              ...(opts.catalogUnavailable ? { catalogUnavailable: true } : {}),
              ...(opts.rows
                ? {
                    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal catalog fixture for GC test.
                    rows: opts.rows as never
                  }
                : {}),
              agents: [
                {
                  worktreeId: 'wt-gone',
                  workspaceName: 'gone',
                  repo: 'orca',
                  branch: 'main',
                  agent: {
                    paneKey: 'pane-deleted',
                    parentPaneKey: null,
                    state: 'done' as const,
                    agentType: 'claude' as const,
                    prompt: 'p',
                    taskTitle: null,
                    displayName: null,
                    lastAssistantMessage: null,
                    toolName: null,
                    toolInput: null,
                    interrupted: false,
                    stateStartedAt: now - 500,
                    updatedAt: now - 500
                  }
                }
              ]
            }
          },
          now,
          marks: getActivityMarksSnapshot(),
          statusByRowKey: new Map(),
          lastMessageCache: new Map()
        }
      }

      // Offline / catalogUnavailable / rows undefined never produce stale keys
      expect(collectStaleClearedMarkKeys(makeInput({ connected: false, rows: [] }))).toEqual([])
      expect(
        collectStaleClearedMarkKeys(
          makeInput({ connected: true, catalogUnavailable: true, rows: [] })
        )
      ).toEqual([])
      expect(collectStaleClearedMarkKeys(makeInput({ connected: true }))).toEqual([])

      // Online with live empty rows detects stale key
      const candidates = collectStaleClearedMarkKeys(makeInput({ connected: true, rows: [] }))
      expect(candidates).toEqual(['mac:pane-deleted'])

      let keys = candidates
      function GcHarness() {
        useStaleClearedMarksGc(keys)
        return null
      }
      let gcRenderer!: ReturnType<typeof create>
      await act(async () => {
        gcRenderer = create(<GcHarness />)
      })

      // Single-frame transient miss (worktree reappears before confirmation window) does NOT clear mark!
      await act(async () => {
        vi.advanceTimersByTime(STALE_CLEARED_GC_CONFIRM_MS - 1_000)
      })
      expect(getActivityMarksSnapshot()['mac:pane-deleted']?.clearedAt).toBe(now)

      keys = []
      await act(async () => {
        gcRenderer.update(<GcHarness />)
      })
      await act(async () => {
        vi.advanceTimersByTime(STALE_CLEARED_GC_CONFIRM_MS)
      })
      expect(getActivityMarksSnapshot()['mac:pane-deleted']?.clearedAt).toBe(now)

      // Continuous online missing observation for full confirm window clears clearedAt while keeping readAt
      keys = ['mac:pane-deleted']
      await act(async () => {
        gcRenderer.update(<GcHarness />)
      })
      await act(async () => {
        vi.advanceTimersByTime(STALE_CLEARED_GC_CONFIRM_MS + 100)
      })
      expect(getActivityMarksSnapshot()['mac:pane-deleted']?.clearedAt).toBeUndefined()
      expect(getActivityMarksSnapshot()['mac:pane-deleted']?.readAt).toBe(now - 1_000)

      // Direct clearActivityRowsClearedMarks is safe and idempotent
      clearActivityRowsClearedMarks(['mac:non-existent'])
      await act(async () => {
        gcRenderer.unmount()
      })
    } finally {
      vi.useRealTimers()
    }
  })
})
