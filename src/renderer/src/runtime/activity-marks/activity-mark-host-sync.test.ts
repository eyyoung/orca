import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { connectedRuntimeStatus } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import {
  clearRuntimeCompatibilityCache,
  markRuntimeEnvironmentCompatible
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import {
  AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY,
  AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
} from '../../../../shared/remote-runtime/protocol/activity-marks-runtime-capabilities'
import { RUNTIME_PROTOCOL_VERSION } from '../../../../shared/remote-runtime/protocol/protocol-version'
import {
  applyActivityMarkPatch,
  type ActivityMarkPatch,
  type ActivityMarks
} from '../../../../shared/agent-status/activity-marks/activity-mark-patch'
import { startActivityMarkHostSync } from './activity-mark-host-sync'
import { activityMarkSeedKey } from '../../../../shared/agent-status/activity-marks/activity-mark-seeds'
import {
  noteRemoteActivityMarksChanged,
  readHostActivityMarks,
  toClientPaneKey
} from './activity-mark-host-reads'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc }))

function cacheCapabilities(environmentId: string, capabilities: readonly string[]): void {
  const status = connectedRuntimeStatus('runtime', 0).status
  if (!status) {
    throw new Error('expected runtime status')
  }
  markRuntimeEnvironmentCompatible(environmentId, {
    ...status,
    protocolVersion: RUNTIME_PROTOCOL_VERSION,
    capabilities: [...capabilities]
  })
}

afterEach(() => {
  rpc.mockReset()
  clearRuntimeCompatibilityCache()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('keeps the newest local pane edit through a failed send and stale host snapshots', async () => {
  vi.useFakeTimers()
  const host = 'activity-mark-retry-host'
  const pane = toClientPaneKey('tab:11111111-1111-4111-8111-111111111111')
  const restoredChat = chatPaneKey('restored-chat')
  const status: AgentStatusEntry = {
    connectionId: host,
    state: 'working',
    prompt: 'working',
    agentType: 'claude',
    paneKey: pane,
    worktreeId: 'workspace',
    updatedAt: 1,
    stateStartedAt: 1,
    stateHistory: []
  }
  useAppStore.setState({
    persistedUIReady: true,
    // This device once sent the host its own marks, so the host's full read answers restored ones.
    activityMarkSeeds: [activityMarkSeedKey('host', host)],
    acknowledgedAgentsByPaneKey: {},
    activityClearedAtByPaneKey: { [pane]: 10, [restoredChat]: 15, 'other-host:leaf': 20 },
    manuallyUnreadTurnsByPaneKey: {},
    sessionCompletedAtByPaneKey: {},
    agentStatusByPaneKey: acceptedAgentStatuses([[pane, status]]),
    removedRuntimeEnvironmentIds: new Set(),
    unifiedTabsByWorktree: {
      workspace: [
        makeStructuredChatTab({
          id: 'restored-tab',
          entityId: 'restored-chat',
          worktreeId: 'workspace',
          executionHostId: toRuntimeExecutionHostId(host)
        })
      ]
    }
  })
  useAppStore.getState().setRuntimeEnvironmentStatus(host, connectedRuntimeStatus('runtime', 0))
  let marks: ActivityMarks = {
    acknowledgedAgentsByPaneKey: {},
    activityClearedAtByPaneKey: {},
    manuallyUnreadTurnsByPaneKey: {},
    sessionCompletedAtByPaneKey: {}
  }
  const failedSend = Promise.withResolvers<void>()
  let first = true
  rpc.mockImplementation(async (_target, method, params: { patch: ActivityMarkPatch }) => {
    if (method === 'agentActivity.mark') {
      if (first) {
        first = false
        await failedSend.promise
      }
      marks = applyActivityMarkPatch(marks, params.patch, Date.now()).marks
      return { epoch: 'host', revision: 1 }
    }
    return { epoch: 'host', revision: 1, reset: true, marks }
  })
  const stop = startActivityMarkHostSync(noteRemoteActivityMarksChanged)
  try {
    readHostActivityMarks(host)
    await vi.advanceTimersByTimeAsync(0)
    expect(useAppStore.getState().activityClearedAtByPaneKey).toEqual({ 'other-host:leaf': 20 })

    useAppStore.setState({ activityClearedAtByPaneKey: { [pane]: 30, 'other-host:leaf': 20 } })
    await vi.advanceTimersByTimeAsync(100)
    readHostActivityMarks(host)
    await vi.advanceTimersByTimeAsync(0)
    expect(useAppStore.getState().activityClearedAtByPaneKey[pane]).toBe(30)

    useAppStore.setState({ activityClearedAtByPaneKey: { [pane]: 40, 'other-host:leaf': 20 } })
    await vi.advanceTimersByTimeAsync(100)
    failedSend.reject(new Error('offline'))
    await vi.advanceTimersByTimeAsync(0)
    readHostActivityMarks(host)
    await vi.advanceTimersByTimeAsync(0)
    expect(useAppStore.getState().activityClearedAtByPaneKey[pane]).toBe(40)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(marks.activityClearedAtByPaneKey).toEqual({
      'tab:11111111-1111-4111-8111-111111111111': 40
    })
    expect(useAppStore.getState().activityClearedAtByPaneKey).toEqual({
      [pane]: 40,
      'other-host:leaf': 20
    })
  } finally {
    stop()
  }
})

it('syncs sessionCompletedAtByPaneKey across devices when the host advertises agent-activity.marks.v2', async () => {
  vi.useFakeTimers()
  const host = 'activity-mark-v2-host'
  const hostPane = 'tab-v2:22222222-2222-4222-8222-222222222222'
  const clientPane = toClientPaneKey(hostPane)
  const openChatKey = chatPaneKey('open-v2-chat')
  const status: AgentStatusEntry = {
    connectionId: host,
    state: 'done',
    prompt: 'Finished',
    agentType: 'claude',
    paneKey: clientPane,
    worktreeId: 'workspace',
    updatedAt: 50,
    stateStartedAt: 50,
    stateHistory: []
  }
  useAppStore.setState({
    persistedUIReady: true,
    activityMarkSeeds: [activityMarkSeedKey('host', host), activityMarkSeedKey('host-v2', host)],
    acknowledgedAgentsByPaneKey: {},
    activityClearedAtByPaneKey: {},
    manuallyUnreadTurnsByPaneKey: {},
    sessionCompletedAtByPaneKey: {},
    agentStatusByPaneKey: acceptedAgentStatuses([[clientPane, status]]),
    removedRuntimeEnvironmentIds: new Set(),
    unifiedTabsByWorktree: {
      workspace: [
        makeStructuredChatTab({
          id: 'open-v2-tab',
          entityId: 'open-v2-chat',
          worktreeId: 'workspace',
          executionHostId: toRuntimeExecutionHostId(host)
        })
      ]
    }
  })
  useAppStore.getState().setRuntimeEnvironmentStatus(host, connectedRuntimeStatus('runtime', 0))
  cacheCapabilities(host, [
    AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY,
    AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
  ])

  let marks: ActivityMarks = {
    acknowledgedAgentsByPaneKey: {},
    activityClearedAtByPaneKey: {},
    manuallyUnreadTurnsByPaneKey: {},
    sessionCompletedAtByPaneKey: { [hostPane]: 500 }
  }
  let revision = 1
  const sentPatches: ActivityMarkPatch[] = []
  rpc.mockImplementation(
    async (
      _target,
      method,
      params: { patch?: ActivityMarkPatch; epoch?: string; sinceRevision?: number }
    ) => {
      if (method === 'agentActivity.mark' && params.patch) {
        sentPatches.push(params.patch)
        marks = applyActivityMarkPatch(marks, params.patch, 5_000).marks
        revision += 1
        return { epoch: 'v2-epoch', revision }
      }
      if (params.epoch === 'v2-epoch' && params.sinceRevision === revision) {
        return { epoch: 'v2-epoch', revision, unchanged: true }
      }
      return { epoch: 'v2-epoch', revision, reset: true, marks }
    }
  )

  const stop = startActivityMarkHostSync(noteRemoteActivityMarksChanged)
  try {
    // 1. Initial v2 snapshot folds host's sessionCompletedAtByPaneKey in client pane keys.
    readHostActivityMarks(host)
    await vi.advanceTimersByTimeAsync(0)
    expect(useAppStore.getState().sessionCompletedAtByPaneKey).toEqual({ [clientPane]: 500 })

    // 2. Marking an open status-less chat done + updating terminal pane sends v2 patch with host pane keys.
    useAppStore.getState().applySessionCompletedAt({ [clientPane]: 1_200, [openChatKey]: 1_300 })
    await vi.advanceTimersByTimeAsync(100)
    expect(sentPatches.at(-1)).toEqual({
      sessionCompletedAtByPaneKey: { [hostPane]: 1_200, [openChatKey]: 1_300 }
    })
    expect(marks.sessionCompletedAtByPaneKey).toEqual({ [hostPane]: 1_200, [openChatKey]: 1_300 })

    // 3. Undo rollback to earlier timestamp + sending a message (noteSessionUserActivity) sends lower/null to host.
    useAppStore.getState().applySessionCompletedAt({ [clientPane]: 500 })
    useAppStore.getState().noteSessionUserActivity(openChatKey, 2_000)
    await vi.advanceTimersByTimeAsync(100)
    expect(sentPatches.at(-1)).toEqual({
      sessionCompletedAtByPaneKey: { [hostPane]: 500, [openChatKey]: null }
    })
    expect(marks.sessionCompletedAtByPaneKey).toEqual({ [hostPane]: 500 })

    // 4. Remote device's incremental update lands on this client without echoing back.
    const countBeforeRemote = sentPatches.length
    marks = applyActivityMarkPatch(
      marks,
      { sessionCompletedAtByPaneKey: { [hostPane]: null, [openChatKey]: 2_500 } },
      5_000
    ).marks
    revision += 1
    readHostActivityMarks(host)
    await vi.advanceTimersByTimeAsync(300)
    expect(useAppStore.getState().sessionCompletedAtByPaneKey).toEqual({ [openChatKey]: 2_500 })
    expect(sentPatches.length).toBe(countBeforeRemote)
  } finally {
    stop()
  }
})

it('strictly strips sessionCompletedAtByPaneKey for v1-only hosts and preserves local completion marks', async () => {
  vi.useFakeTimers()
  const host = 'activity-mark-v1-only-host'
  const hostPane = 'tab-v1:33333333-3333-4333-8333-333333333333'
  const clientPane = toClientPaneKey(hostPane)
  const status: AgentStatusEntry = {
    connectionId: host,
    state: 'done',
    prompt: 'Done on old host',
    agentType: 'claude',
    paneKey: clientPane,
    worktreeId: 'workspace',
    updatedAt: 50,
    stateStartedAt: 50,
    stateHistory: []
  }
  useAppStore.setState({
    persistedUIReady: true,
    activityMarkSeeds: [activityMarkSeedKey('host', host)],
    acknowledgedAgentsByPaneKey: {},
    activityClearedAtByPaneKey: {},
    manuallyUnreadTurnsByPaneKey: {},
    sessionCompletedAtByPaneKey: { [clientPane]: 900 },
    agentStatusByPaneKey: acceptedAgentStatuses([[clientPane, status]]),
    removedRuntimeEnvironmentIds: new Set(),
    unifiedTabsByWorktree: {}
  })
  useAppStore.getState().setRuntimeEnvironmentStatus(host, connectedRuntimeStatus('runtime', 0))
  // Older orcad host advertises v1 ONLY (no agent-activity.marks.v2).
  cacheCapabilities(host, [AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY])

  const sentPatches: ActivityMarkPatch[] = []
  rpc.mockImplementation(async (_target, method, params: { patch?: ActivityMarkPatch }) => {
    if (method === 'agentActivity.mark' && params.patch) {
      // Simulate old host's .strict() Zod rejection if v2 field ever leaks onto the wire.
      if ('sessionCompletedAtByPaneKey' in params.patch) {
        throw new Error('Unrecognized key(s) in object: sessionCompletedAtByPaneKey')
      }
      sentPatches.push(params.patch)
      return { epoch: 'v1-epoch', revision: 2 }
    }
    return {
      epoch: 'v1-epoch',
      revision: 1,
      reset: true,
      marks: {
        acknowledgedAgentsByPaneKey: {},
        activityClearedAtByPaneKey: {},
        manuallyUnreadTurnsByPaneKey: {}
      }
    }
  })

  const stop = startActivityMarkHostSync(noteRemoteActivityMarksChanged)
  try {
    // Reading a v1 host's reset snapshot must NOT wipe locally persisted sessionCompletedAtByPaneKey.
    readHostActivityMarks(host)
    await vi.advanceTimersByTimeAsync(0)
    expect(useAppStore.getState().sessionCompletedAtByPaneKey).toEqual({ [clientPane]: 900 })

    // Changing BOTH acknowledgedAgentsByPaneKey and sessionCompletedAtByPaneKey sends ONLY v1 fields.
    useAppStore.setState({
      acknowledgedAgentsByPaneKey: { [clientPane]: 1_000 },
      sessionCompletedAtByPaneKey: { [clientPane]: 1_100 }
    })
    await vi.advanceTimersByTimeAsync(150)
    expect(sentPatches).toEqual([{ acknowledgedAgentsByPaneKey: { [hostPane]: 1_000 } }])
    expect(Object.hasOwn(sentPatches[0]!, 'sessionCompletedAtByPaneKey')).toBe(false)

    // Changing ONLY sessionCompletedAtByPaneKey (e.g. reopen / undo) sends zero RPC calls to the v1 host.
    const callCountAfterAck = sentPatches.length
    useAppStore.getState().applySessionCompletedAt({ [clientPane]: null })
    await vi.advanceTimersByTimeAsync(150)
    expect(sentPatches.length).toBe(callCountAfterAck)
    expect(useAppStore.getState().sessionCompletedAtByPaneKey).toEqual({})
  } finally {
    stop()
  }
})

it('seeds local sessionCompletedAtByPaneKey on first v2 sync even when v1 was already seeded, and never sends v2 before capabilities are known', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { api: { ui: { set: vi.fn().mockResolvedValue(undefined) } } })
  const host = 'activity-mark-v1-to-v2-upgrade-host'
  const hostPane = 'tab-upg:44444444-4444-4444-8444-444444444444'
  const clientPane = toClientPaneKey(hostPane)
  const status: AgentStatusEntry = {
    connectionId: host,
    state: 'done',
    prompt: 'Upgraded host',
    agentType: 'claude',
    paneKey: clientPane,
    worktreeId: 'workspace',
    updatedAt: 50,
    stateStartedAt: 50,
    stateHistory: []
  }
  useAppStore.setState({
    persistedUIReady: true,
    // Already seeded for v1, NOT yet seeded for host-v2.
    activityMarkSeeds: [activityMarkSeedKey('host', host)],
    acknowledgedAgentsByPaneKey: {},
    activityClearedAtByPaneKey: {},
    manuallyUnreadTurnsByPaneKey: {},
    sessionCompletedAtByPaneKey: { [clientPane]: 777 },
    agentStatusByPaneKey: acceptedAgentStatuses([[clientPane, status]]),
    removedRuntimeEnvironmentIds: new Set(),
    unifiedTabsByWorktree: {}
  })
  useAppStore.getState().setRuntimeEnvironmentStatus(host, connectedRuntimeStatus('runtime', 0))

  const sentPatches: ActivityMarkPatch[] = []
  rpc.mockImplementation(async (_target, method, params: { patch?: ActivityMarkPatch }) => {
    if (method === 'agentActivity.mark' && params.patch) {
      sentPatches.push(params.patch)
      return { epoch: 'upg-epoch', revision: 2 }
    }
    return {
      epoch: 'upg-epoch',
      revision: 1,
      reset: true,
      marks: {
        acknowledgedAgentsByPaneKey: {},
        activityClearedAtByPaneKey: {},
        manuallyUnreadTurnsByPaneKey: {},
        sessionCompletedAtByPaneKey: {}
      }
    }
  })

  const stop = startActivityMarkHostSync(noteRemoteActivityMarksChanged)
  try {
    // Capabilities are still unknown (null): local edit must NOT send sessionCompletedAtByPaneKey.
    useAppStore.getState().applySessionCompletedAt({ [clientPane]: 888 })
    await vi.advanceTimersByTimeAsync(150)
    expect(sentPatches).toEqual([])

    // Host capabilities arrive declaring v2 -> readHostActivityMarks triggers a full reset read
    // and seeds the client's local sessionCompletedAtByPaneKey instead of wiping it!
    cacheCapabilities(host, [
      AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY,
      AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
    ])
    readHostActivityMarks(host)
    await vi.advanceTimersByTimeAsync(200)
    expect(sentPatches).toEqual([{ sessionCompletedAtByPaneKey: { [hostPane]: 888 } }])
    expect(useAppStore.getState().sessionCompletedAtByPaneKey).toEqual({ [clientPane]: 888 })
    expect(useAppStore.getState().activityMarkSeeds).toContain(activityMarkSeedKey('host-v2', host))
  } finally {
    stop()
  }
})
