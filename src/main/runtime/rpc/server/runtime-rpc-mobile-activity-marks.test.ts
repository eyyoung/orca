import { describe, expect, it } from 'vitest'
import type { PersistedUIState } from '../../../../shared/orca-profiles/persisted-ui-state-types'
import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RuntimeClientEvent } from '../../../../shared/remote-runtime/session-graph/runtime-client-events'
import { publishActivityMarkChanges } from '../../client/activity-marks/activity-mark-registry'
import { RpcDispatcher } from '../dispatcher'
import { AGENT_ACTIVITY_METHODS } from '../methods/workspaces/agent-activity-methods'
import { CLIENT_EVENT_METHODS } from '../methods/client-events/client-events'
import { MOBILE_RPC_METHOD_ALLOWLIST } from './runtime-rpc-mobile-method-allowlist'
import { MOBILE_RPC_METHOD_ROUTES } from './runtime-rpc-mobile-method-routing'
import { createMobileRpcSurfaceRuntime } from './runtime-rpc-mobile-method-allowlist-fixtures'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readWriteResult(value: unknown): { epoch: string; revision: number } {
  if (!isRecord(value) || typeof value.epoch !== 'string' || typeof value.revision !== 'number') {
    throw new Error('Expected epoch/revision result from agentActivity.mark')
  }
  return { epoch: value.epoch, revision: value.revision }
}

function createFakeUiStore() {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mark registry reads only the four mark fields.
  let ui = {} as PersistedUIState
  return {
    getUI: () => ui,
    updateUI: (updates: Partial<PersistedUIState>) => {
      ui = { ...ui, ...updates }
    }
  }
}

describe('mobile agentActivity marks RPC allowlist and client events', () => {
  it('routes agentActivity.marks and agentActivity.mark as execution-host methods for mobile callers', () => {
    expect(MOBILE_RPC_METHOD_ALLOWLIST.has('agentActivity.marks')).toBe(true)
    expect(MOBILE_RPC_METHOD_ALLOWLIST.has('agentActivity.mark')).toBe(true)
    expect(MOBILE_RPC_METHOD_ROUTES.get('agentActivity.marks')).toBe('execution-host')
    expect(MOBILE_RPC_METHOD_ROUTES.get('agentActivity.mark')).toBe('execution-host')
    expect(MOBILE_RPC_METHOD_ROUTES.get('agentActivity.clear')).toBe('execution-host')
    expect(MOBILE_RPC_METHOD_ROUTES.get('agentActivity.setRead')).toBe('execution-host')
  })

  it('allows direct and delegated mobile callers to write and read sessionCompletedAtByPaneKey marks', async () => {
    const { runtime } = createMobileRpcSurfaceRuntime()
    const dispatcher = new RpcDispatcher({
      runtime,
      methods: AGENT_ACTIVITY_METHODS
    })

    const paneKey = 'tab-1:11111111-1111-4111-8111-111111111111'
    const stamp = Date.now() - 1_000
    const write = await dispatcher.dispatch(
      {
        id: 'req-write',
        authToken: '',
        method: 'agentActivity.mark',
        params: {
          patch: {
            sessionCompletedAtByPaneKey: { [paneKey]: stamp }
          }
        }
      },
      { clientKind: 'mobile', callerScope: { kind: 'mobile' } }
    )
    expect(write.ok).toBe(true)
    if (!write.ok) {
      return
    }
    const written = readWriteResult(write.result)
    expect(written.revision).toBeGreaterThanOrEqual(1)

    const readFull = await dispatcher.dispatch(
      {
        id: 'req-read-full',
        authToken: '',
        method: 'agentActivity.marks',
        params: {}
      },
      { clientKind: 'mobile', callerScope: { kind: 'mobile', delegated: true } }
    )
    expect(readFull.ok).toBe(true)
    if (!readFull.ok) {
      return
    }
    expect(readFull.result).toMatchObject({
      epoch: written.epoch,
      revision: written.revision,
      reset: true,
      marks: {
        sessionCompletedAtByPaneKey: { [paneKey]: stamp }
      }
    })

    const reopen = await dispatcher.dispatch(
      {
        id: 'req-reopen',
        authToken: '',
        method: 'agentActivity.mark',
        params: {
          patch: {
            sessionCompletedAtByPaneKey: { [paneKey]: null }
          }
        }
      },
      { clientKind: 'mobile', callerScope: { kind: 'mobile' } }
    )
    expect(reopen.ok).toBe(true)

    const readDelta = await dispatcher.dispatch(
      {
        id: 'req-read-delta',
        authToken: '',
        method: 'agentActivity.marks',
        params: { epoch: written.epoch, sinceRevision: written.revision }
      },
      { clientKind: 'mobile', callerScope: { kind: 'mobile' } }
    )
    expect(readDelta.ok).toBe(true)
    if (!readDelta.ok) {
      return
    }
    expect(readDelta.result).toMatchObject({
      epoch: written.epoch,
      reset: false,
      marks: {
        sessionCompletedAtByPaneKey: { [paneKey]: null }
      }
    })
  })

  it('delivers activityMarksChanged to mobile runtime.clientEvents.subscribe while suppressing desktop-only noise', async () => {
    const uiStore = createFakeUiStore()
    const listeners = new Set<(event: RuntimeClientEvent) => void>()
    const cleanups = new Map<string, () => void>()
    const emitEvent = (event: RuntimeClientEvent): void => {
      listeners.forEach((listener) => listener(event))
    }
    publishActivityMarkChanges(uiStore, emitEvent)

    const runtime = {
      getRuntimeId: () => 'host-mobile-marks',
      requireStore: () => uiStore,
      onClientEvent: (listener: (event: RuntimeClientEvent) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      registerSubscriptionCleanup: (id: string, cleanup: () => void) => {
        cleanups.set(id, cleanup)
      },
      cleanupSubscription: (id: string) => {
        const cleanup = cleanups.get(id)
        cleanups.delete(id)
        cleanup?.()
      },
      getClientSettings: () => ({
        nativeChatQueueFollowUps: false,
        nativeChatCiResultLines: false
      })
    }

    const dispatcher = new RpcDispatcher({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests exercise only client-event subscription and activity-mark store methods.
      runtime: runtime as unknown as OrcaRuntimeService,
      methods: [...CLIENT_EVENT_METHODS, ...AGENT_ACTIVITY_METHODS]
    })

    const receivedTypes: string[] = []
    let subscriptionId = ''
    const stream = dispatcher.dispatchStreaming(
      {
        id: 'sub-mobile',
        authToken: '',
        method: 'runtime.clientEvents.subscribe',
        params: {}
      },
      (wire) => {
        const parsed: unknown = JSON.parse(wire)
        if (!isRecord(parsed) || parsed.ok !== true || !isRecord(parsed.result)) {
          return
        }
        if (typeof parsed.result.type === 'string') {
          receivedTypes.push(parsed.result.type)
        }
        if (parsed.result.type === 'ready' && typeof parsed.result.subscriptionId === 'string') {
          subscriptionId = parsed.result.subscriptionId
        }
      },
      { clientKind: 'mobile', callerScope: { kind: 'mobile' }, connectionId: 'conn-1' }
    )

    await Promise.resolve()
    expect(subscriptionId).not.toBe('')

    emitEvent({ type: 'agentOrchestrationChanged' })
    emitEvent({ type: 'agentCliUpdateFinished', agent: 'claude' })

    const markWrite = await dispatcher.dispatch(
      {
        id: 'mark-1',
        authToken: '',
        method: 'agentActivity.mark',
        params: {
          patch: {
            sessionCompletedAtByPaneKey: {
              'tab-1:22222222-2222-4222-8222-222222222222': Date.now() - 100
            }
          }
        }
      },
      { clientKind: 'mobile', callerScope: { kind: 'mobile' } }
    )
    expect(markWrite.ok).toBe(true)

    expect(receivedTypes).toContain('activityMarksChanged')
    expect(receivedTypes).not.toContain('agentOrchestrationChanged')
    expect(receivedTypes).not.toContain('agentCliUpdateFinished')

    runtime.cleanupSubscription(subscriptionId)
    await stream
  })
})
