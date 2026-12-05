import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import {
  AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY,
  AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
} from '../../../../src/shared/remote-runtime/protocol/activity-marks-runtime-capabilities'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import { homeSessionTargetKey } from './home-global-session-types'
import {
  HomeActivityMarksCoordinator,
  resolveHomeActivityMarkRoute,
  toParentDesktopRelayedPaneKey
} from './home-activity-marks-sync'
import {
  setHomeSessionsDeviceStoreForTest,
  type HomeSessionsDeviceStore
} from './home-sessions-store'

function createMemoryDeviceStore(): HomeSessionsDeviceStore & {
  data: Map<string, string>
} {
  const data = new Map<string, string>()
  const slot = (hostId: string, table: string, key: string) => `${hostId}::${table}::${key}`
  return {
    data,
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

type FakeClientHarness = {
  client: RpcClient
  calls: { method: string; params: unknown }[]
  emitClientEvent: (event: unknown) => void
  setState: (state: ConnectionState) => void
}

function createFakeRpcClient(
  handler: (method: string, params: unknown) => Promise<RpcResponse> | RpcResponse
): FakeClientHarness {
  let state: ConnectionState = 'connected'
  let connectedAt: number | null = 1_000
  let generation = 1
  const stateListeners = new Set<(next: ConnectionState) => void>()
  const clientEventListeners = new Set<(payload: unknown) => void>()
  const calls: { method: string; params: unknown }[] = []

  const client: RpcClient = {
    sendRequest: async (method, params) => {
      calls.push({ method, params })
      return await handler(method, params)
    },
    subscribe: (method, _params, onData) => {
      if (method === 'runtime.clientEvents.subscribe') {
        clientEventListeners.add(onData)
        queueMicrotask(() => onData({ type: 'ready', subscriptionId: 'sub-1' }))
        return () => {
          clientEventListeners.delete(onData)
        }
      }
      return () => {}
    },
    updateTerminalSubscriptionViewport: () => {},
    getState: () => state,
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => connectedAt,
    getGeneration: () => generation,
    onStateChange: (listener) => {
      stateListeners.add(listener)
      return () => stateListeners.delete(listener)
    },
    notifyForeground: () => {},
    close: () => {}
  }

  return {
    client,
    calls,
    emitClientEvent: (event) => {
      for (const listener of clientEventListeners) {
        listener(event)
      }
    },
    setState: (next) => {
      state = next
      if (next === 'connected') {
        generation += 1
        connectedAt = Date.now()
      }
      for (const listener of stateListeners) {
        listener(next)
      }
    }
  }
}

function readMarksRequestParams(params: unknown): { epoch?: string; sinceRevision?: number } {
  if (typeof params !== 'object' || params === null) {
    return {}
  }
  const epoch = 'epoch' in params && typeof params.epoch === 'string' ? params.epoch : undefined
  const sinceRevision =
    'sinceRevision' in params && typeof params.sinceRevision === 'number'
      ? params.sinceRevision
      : undefined
  return { epoch, sinceRevision }
}

function readCompletionPatch(params: unknown): Record<string, number | null> {
  if (typeof params !== 'object' || params === null || !('patch' in params)) {
    return {}
  }
  const patch = params.patch
  if (typeof patch !== 'object' || patch === null || !('sessionCompletedAtByPaneKey' in patch)) {
    return {}
  }
  const raw = patch.sessionCompletedAtByPaneKey
  if (typeof raw !== 'object' || raw === null) {
    return {}
  }
  const result: Record<string, number | null> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value === null || typeof value === 'number') {
      result[key] = value
    }
  }
  return result
}

describe('HomeActivityMarksCoordinator three-tier sync', () => {
  let store: ReturnType<typeof createMemoryDeviceStore>

  beforeEach(() => {
    vi.useFakeTimers()
    store = createMemoryDeviceStore()
    setHomeSessionsDeviceStoreForTest(store)
  })

  afterEach(() => {
    setHomeSessionsDeviceStoreForTest(undefined)
    vi.useRealTimers()
  })

  it('translates relayed child terminal keys to parent desktop web-terminal keys while keeping chat keys intact', () => {
    const terminalKey = 'tab-wsl:11111111-1111-4111-8111-111111111111'
    expect(toParentDesktopRelayedPaneKey(terminalKey)).toBe(
      'web-terminal-tab-wsl:11111111-1111-4111-8111-111111111111'
    )
    const chatKey = chatPaneKey('chat-wsl-42')
    expect(toParentDesktopRelayedPaneKey(chatKey)).toBe(chatKey)
  })

  it('Tier 1 (v2 host): pulls marks, syncs completion bidirectionally via activityMarksChanged, and mirrors locally', async () => {
    const hostId = 'host-v2'
    const targetKey = homeSessionTargetKey(hostId, LOCAL_EXECUTION_HOST_ID)
    const remotePane = 'tab-a:11111111-1111-4111-8111-111111111111'
    const phonePane = chatPaneKey('chat-phone-1')
    const serverMarks: Record<string, number> = { [remotePane]: 2_000 }
    let revision = 1

    const harness = createFakeRpcClient((method, params) => {
      if (method === 'agentActivity.marks') {
        const p = readMarksRequestParams(params)
        if (p.epoch === 'ep-1' && p.sinceRevision === revision) {
          return { id: '1', ok: true, result: { epoch: 'ep-1', revision, unchanged: true } }
        }
        return {
          id: '1',
          ok: true,
          result: {
            epoch: 'ep-1',
            revision,
            reset: true,
            marks: { sessionCompletedAtByPaneKey: { ...serverMarks } }
          }
        }
      }
      if (method === 'agentActivity.mark') {
        for (const [key, value] of Object.entries(readCompletionPatch(params))) {
          if (value === null) {
            delete serverMarks[key]
          } else {
            serverMarks[key] = value
          }
        }
        revision += 1
        return { id: '2', ok: true, result: { epoch: 'ep-1', revision } }
      }
      return { id: 'x', ok: false, error: { code: 'method_not_found', message: 'unknown' } }
    })

    const coordinator = new HomeActivityMarksCoordinator()
    try {
      await coordinator.hydrateHosts([hostId])
      coordinator.syncTargets([
        {
          targetKey,
          hostId,
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          isRelayed: false,
          client: harness.client,
          targetCapabilities: [
            AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY,
            AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
          ]
        }
      ])

      await vi.advanceTimersByTimeAsync(10)
      expect(coordinator.getCompletedAt(targetKey, remotePane)).toBe(2_000)

      // Phone marks a chat completed -> sends agentActivity.mark with v2 field + read ack.
      coordinator.applyCompletionWrites([
        {
          targetKey,
          hostId,
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          paneKey: phonePane,
          completedAt: 3_500,
          acknowledgeRead: true
        }
      ])
      expect(coordinator.getCompletedAt(targetKey, phonePane)).toBe(3_500)
      await vi.advanceTimersByTimeAsync(150)
      expect(serverMarks[phonePane]).toBe(3_500)
      const markCall = harness.calls.find((c) => c.method === 'agentActivity.mark')
      expect(markCall?.params).toEqual({
        patch: {
          sessionCompletedAtByPaneKey: { [phonePane]: 3_500 },
          acknowledgedAgentsByPaneKey: { [phonePane]: 3_500 }
        }
      })

      // Desktop reopens remotePane and emits activityMarksChanged -> phone pulls and sees reopen.
      delete serverMarks[remotePane]
      revision += 1
      harness.emitClientEvent({ type: 'activityMarksChanged' })
      await vi.advanceTimersByTimeAsync(300)
      expect(coordinator.getCompletedAt(targetKey, remotePane)).toBeUndefined()
      expect(coordinator.getCompletedAt(targetKey, phonePane)).toBe(3_500)

      // Flush local mirror to DeviceStore and verify offline cold-start restoration.
      await coordinator.flushPersistenceForHost(hostId)
      const coldCoordinator = new HomeActivityMarksCoordinator()
      await coldCoordinator.hydrateHosts([hostId])
      expect(coldCoordinator.getCompletedAt(targetKey, phonePane)).toBe(3_500)
      coldCoordinator.dispose()
    } finally {
      coordinator.dispose()
    }
  })

  it('Tier 2 (modified desktop proxying legacy v1 WSL2 child): routes completion marks to parent desktop with mirrored keys and never calls marks RPC on child', async () => {
    const hostId = 'win-desktop'
    const childExecutionHost: ExecutionHostId = 'runtime:wsl-ubuntu'
    const desktopTargetKey = homeSessionTargetKey(hostId, LOCAL_EXECUTION_HOST_ID)
    const wslTargetKey = homeSessionTargetKey(hostId, childExecutionHost)

    const wslTerminalPane = 'tab-wsl:22222222-2222-4222-8222-222222222222'
    const wslDesktopKey = toParentDesktopRelayedPaneKey(wslTerminalPane)
    const wslChatPane = chatPaneKey('wsl-chat-99')

    const desktopRegistryMarks: Record<string, number> = {
      [wslDesktopKey]: 4_000
    }
    let desktopRevision = 1

    const parentHarness = createFakeRpcClient((method, params) => {
      if (method === 'agentActivity.marks') {
        return {
          id: '1',
          ok: true,
          result: {
            epoch: 'win-ep',
            revision: desktopRevision,
            reset: true,
            marks: { sessionCompletedAtByPaneKey: { ...desktopRegistryMarks } }
          }
        }
      }
      if (method === 'agentActivity.mark') {
        for (const [key, value] of Object.entries(readCompletionPatch(params))) {
          if (value === null) {
            delete desktopRegistryMarks[key]
          } else {
            desktopRegistryMarks[key] = value
          }
        }
        desktopRevision += 1
        return { id: '2', ok: true, result: { epoch: 'win-ep', revision: desktopRevision } }
      }
      return { id: 'x', ok: false, error: { code: 'method_not_found', message: 'unknown' } }
    })

    // Legacy WSL2 child server: MUST NEVER receive agentActivity.marks or agentActivity.mark!
    const childHarness = createFakeRpcClient(() => {
      throw new Error('Legacy WSL2 child must never receive agentActivity marks RPC')
    })

    const coordinator = new HomeActivityMarksCoordinator()
    try {
      await coordinator.hydrateHosts([hostId])
      coordinator.syncTargets([
        {
          targetKey: desktopTargetKey,
          hostId,
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          isRelayed: false,
          client: parentHarness.client,
          targetCapabilities: [
            AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY,
            AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
          ]
        },
        {
          targetKey: wslTargetKey,
          hostId,
          executionHostId: childExecutionHost,
          isRelayed: true,
          client: childHarness.client,
          parentClient: parentHarness.client,
          // Old WSL2 child advertises v1 only (no v2!).
          targetCapabilities: [AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY],
          parentCapabilities: [
            AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY,
            AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
          ]
        }
      ])

      expect(coordinator.getRoute(wslTargetKey)?.tier).toBe('parent-desktop-proxy')

      // Initial pull from parent desktop reflects desktop's completion mark for the WSL2 terminal.
      await vi.advanceTimersByTimeAsync(10)
      expect(coordinator.getCompletedAt(wslTargetKey, wslTerminalPane)).toBe(4_000)

      // Phone marks the WSL2 native chat completed and reopens the WSL2 terminal -> routed to parent desktop!
      coordinator.applyCompletionWrites([
        {
          targetKey: wslTargetKey,
          hostId,
          executionHostId: childExecutionHost,
          paneKey: wslChatPane,
          completedAt: 5_000
        },
        {
          targetKey: wslTargetKey,
          hostId,
          executionHostId: childExecutionHost,
          paneKey: wslTerminalPane,
          completedAt: null
        }
      ])
      await vi.advanceTimersByTimeAsync(150)

      expect(desktopRegistryMarks).toEqual({ [wslChatPane]: 5_000 })
      expect(childHarness.calls).toEqual([])

      // Desktop marks WSL2 terminal completed again and pushes activityMarksChanged -> phone receives it!
      desktopRegistryMarks[wslDesktopKey] = 6_200
      desktopRevision += 1
      parentHarness.emitClientEvent({ type: 'activityMarksChanged' })
      await vi.advanceTimersByTimeAsync(300)
      expect(coordinator.getCompletedAt(wslTargetKey, wslTerminalPane)).toBe(6_200)
      expect(childHarness.calls).toEqual([])

      // Offline cold restart still remembers WSL2 terminal completion mark from parent mirror!
      await coordinator.flushPersistenceForHost(hostId)
      const cold = new HomeActivityMarksCoordinator()
      await cold.hydrateHosts([hostId])
      expect(cold.getCompletedAt(wslTargetKey, wslTerminalPane)).toBe(6_200)
      cold.dispose()
    } finally {
      coordinator.dispose()
    }
  })

  it('Tier 3 (unmodified official standalone server): stays strictly local in processDeviceStore() and sends zero marks RPCs', async () => {
    const hostId = 'official-server'
    const targetKey = homeSessionTargetKey(hostId, LOCAL_EXECUTION_HOST_ID)
    const paneKey = chatPaneKey('official-chat-1')

    const officialHarness = createFakeRpcClient(() => {
      throw new Error('Official server without v2 must never receive agentActivity.marks / mark')
    })

    expect(
      resolveHomeActivityMarkRoute({
        targetKey,
        hostId,
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        isRelayed: false,
        client: officialHarness.client,
        targetCapabilities: [AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY]
      }).tier
    ).toBe('local-only')

    const coordinator = new HomeActivityMarksCoordinator()
    try {
      await coordinator.hydrateHosts([hostId])
      coordinator.syncTargets([
        {
          targetKey,
          hostId,
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          isRelayed: false,
          client: officialHarness.client,
          targetCapabilities: [AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY]
        }
      ])

      coordinator.applyCompletionWrites([
        {
          targetKey,
          hostId,
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          paneKey,
          completedAt: 8_000
        }
      ])
      expect(coordinator.getCompletedAt(targetKey, paneKey)).toBe(8_000)
      await vi.advanceTimersByTimeAsync(500)
      expect(officialHarness.calls).toEqual([])

      // Cold restart restores Tier 3 local completion mark intact.
      await coordinator.flushPersistenceForHost(hostId)
      const cold = new HomeActivityMarksCoordinator()
      await cold.hydrateHosts([hostId])
      expect(cold.getCompletedAt(targetKey, paneKey)).toBe(8_000)

      // Reopening clears local mark and persists deletion.
      cold.applyCompletionWrites([
        {
          targetKey,
          hostId,
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          paneKey,
          completedAt: null
        }
      ])
      await cold.flushPersistenceForHost(hostId)
      expect(cold.getCompletedAt(targetKey, paneKey)).toBeUndefined()
      cold.dispose()
    } finally {
      coordinator.dispose()
    }
  })
})
