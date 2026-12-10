import { describe, expect, it, vi } from 'vitest'
import {
  AGENT_LAUNCH_REPLAY_REQUIRED_RUNTIME_CAPABILITY,
  AGENT_LAUNCH_RUNTIME_CAPABILITY
} from '../../../../src/shared/agent-launch/contracts/agent-launch-runtime-capability'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import { STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY } from '../../../../src/shared/agent-session/capabilities/agent-session-runtime-capabilities'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { AggregatedProjectInstance } from './sessions-grouping-types'
import {
  launchDirectMainWorktreeSession,
  parseCreatedTerminalPaneKey,
  pickDefaultProjectInstance,
  QUICK_LAUNCH_TERMINAL_ID
} from './sessions-quick-launch'

function makeInstance(
  pairedHostId: string,
  overrides: Partial<AggregatedProjectInstance> = {}
): AggregatedProjectInstance {
  return {
    instanceKey: `${pairedHostId}\nlocal\nr1`,
    targetKey: `${pairedHostId}\nlocal`,
    pairedHostId,
    executionHostId: 'local',
    hostLabel: pairedHostId,
    hostStatus: 'online',
    hostConnected: true,
    repoId: 'r1',
    repoName: 'Orca',
    repoPath: '/work/orca',
    kind: 'git',
    source: 'catalog',
    lastActivityAt: 0,
    ...overrides
  }
}

function makeRpcClient(
  handler: (
    method: string,
    params: unknown
  ) => Promise<
    { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } }
  >
): RpcClient {
  return {
    sendRequest: (method, params) =>
      handler(method, params).then((res) => ({ id: 'req-1', ...res })),
    subscribe: () => () => {},
    updateTerminalSubscriptionViewport: () => {},
    getState: () => 'connected',
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => 1,
    onStateChange: () => () => {},
    notifyForeground: () => {},
    close: () => {}
  }
}

describe('pickDefaultProjectInstance', () => {
  it('follows priority: active hostFilter -> most recently active online -> last remembered online -> first online', () => {
    const a = makeInstance('mac-a', { lastActivityAt: 100 })
    const b = makeInstance('mac-b', { lastActivityAt: 500 })
    const c = makeInstance('mac-c', {
      hostConnected: false,
      hostStatus: 'offline',
      lastActivityAt: 999
    })

    // 1. Active hostFilter wins over activity
    expect(
      pickDefaultProjectInstance([a, b, c], {
        hostFilter: { pairedHostId: 'mac-a', executionHostId: 'local' },
        lastTargetKey: 'mac-b\nlocal'
      })?.pairedHostId
    ).toBe('mac-a')

    // 2. Most recently active online wins when filter is All (offline c ignored)
    expect(
      pickDefaultProjectInstance([a, b, c], {
        hostFilter: null,
        lastTargetKey: 'mac-a\nlocal'
      })?.pairedHostId
    ).toBe('mac-b')

    // 3. Remembered target wins when no online instance has recent activity
    const idleA = makeInstance('mac-a')
    const idleB = makeInstance('mac-b')
    expect(
      pickDefaultProjectInstance([idleA, idleB], {
        hostFilter: null,
        lastTargetKey: 'mac-b\nlocal'
      })?.pairedHostId
    ).toBe('mac-b')

    // 4. First online wins when nothing remembered
    expect(
      pickDefaultProjectInstance([c, idleA, idleB], {
        hostFilter: null
      })?.pairedHostId
    ).toBe('mac-a')
  })
})

describe('parseCreatedTerminalPaneKey', () => {
  it('builds paneKey only when leafId is a valid UUID', () => {
    const uuid = '11111111-1111-4111-8111-111111111111'
    expect(
      parseCreatedTerminalPaneKey({ id: 'tab-1', parentTabId: 'parent-1', leafId: uuid })
    ).toBe(`parent-1:${uuid}`)
    expect(parseCreatedTerminalPaneKey({ id: 'tab-1', leafId: '0' })).toBeUndefined()
  })
})

describe('launchDirectMainWorktreeSession', () => {
  it('uses agent.launchReplay and returns structured chat paneKey when host supports replay', async () => {
    const sendRequest = vi.fn(async (method: string) => {
      if (method === 'agent.launchReplay') {
        return {
          ok: true as const,
          result: {
            worktreeId: 'r1::/work/orca',
            outcome: { kind: 'structured', handle: 'sess-new-1', sessionId: 'sess-new-1' },
            receipt: {
              mode: 'structured',
              preferred: 'structured',
              reason: 'user_default',
              detail: 'Opened in structured chat.'
            }
          }
        }
      }
      return { ok: false as const, error: { code: 'method_not_found', message: 'unexpected' } }
    })

    const outcome = await launchDirectMainWorktreeSession({
      client: makeRpcClient(sendRequest),
      hostCapabilities: [
        AGENT_LAUNCH_RUNTIME_CAPABILITY,
        AGENT_LAUNCH_REPLAY_REQUIRED_RUNTIME_CAPABILITY
      ],
      worktreeId: 'r1::/work/orca',
      choice: { agent: 'claude', nativeChatDefault: true },
      uuid: () => '22222222-2222-4222-8222-222222222222'
    })

    expect(sendRequest).toHaveBeenCalledTimes(1)
    expect(sendRequest.mock.calls[0]?.[0]).toBe('agent.launchReplay')
    expect(outcome).toEqual({ kind: 'navigate', paneKey: chatPaneKey('sess-new-1') })
  })

  it('creates blank terminal via session.tabs.createTerminal and returns its paneKey', async () => {
    const leafUuid = '33333333-3333-4333-8333-333333333333'
    const sendRequest = vi.fn(async (method: string) => {
      if (method === 'session.tabs.createTerminal') {
        return {
          ok: true as const,
          result: {
            tab: {
              type: 'terminal',
              id: 'tab-9',
              parentTabId: 'tab-9',
              leafId: leafUuid,
              terminal: 'pty-9',
              title: 'zsh'
            }
          }
        }
      }
      return { ok: false as const, error: { code: 'method_not_found', message: 'unexpected' } }
    })

    const outcome = await launchDirectMainWorktreeSession({
      client: makeRpcClient(sendRequest),
      hostCapabilities: [
        AGENT_LAUNCH_RUNTIME_CAPABILITY,
        AGENT_LAUNCH_REPLAY_REQUIRED_RUNTIME_CAPABILITY
      ],
      worktreeId: 'r1::/work/orca',
      choice: QUICK_LAUNCH_TERMINAL_ID,
      uuid: () => '44444444-4444-4444-8444-444444444444'
    })

    expect(sendRequest).toHaveBeenCalledWith(
      'session.tabs.createTerminal',
      expect.objectContaining({ worktree: 'id:r1::/work/orca', select: true, navigation: 'caller' })
    )
    expect(outcome).toEqual({ kind: 'navigate', paneKey: `tab-9:${leafUuid}` })
  })

  it('falls back to agentSession.create when host lacks agent.launchReplay', async () => {
    const sendRequest = vi.fn(async (method: string) => {
      if (method === 'agentSession.createSupport') {
        return { ok: true as const, result: { supported: true } }
      }
      if (method === 'agentSession.create') {
        return {
          ok: true as const,
          result: { ok: true, value: { sessionId: 'sess-created-2' } }
        }
      }
      return { ok: false as const, error: { code: 'method_not_found', message: 'unexpected' } }
    })

    const outcome = await launchDirectMainWorktreeSession({
      client: makeRpcClient(sendRequest),
      hostCapabilities: [STRUCTURED_AGENT_SESSION_RUNTIME_CAPABILITY],
      worktreeId: 'r1::/work/orca',
      choice: { agent: 'claude' },
      uuid: () => '55555555-5555-4555-8555-555555555555'
    })

    expect(outcome).toEqual({ kind: 'navigate', paneKey: chatPaneKey('sess-created-2') })
  })

  it('degrades gracefully to fallback-open when terminal creation is unavailable on an old host', async () => {
    const sendRequest = vi.fn(async () => ({
      ok: false as const,
      error: { code: 'method_not_found', message: 'Method not available to mobile clients' }
    }))

    const outcome = await launchDirectMainWorktreeSession({
      client: makeRpcClient(sendRequest),
      hostCapabilities: [],
      worktreeId: 'r1::/work/orca',
      choice: QUICK_LAUNCH_TERMINAL_ID,
      uuid: () => '66666666-6666-4666-8666-666666666666'
    })

    expect(outcome).toEqual({ kind: 'fallback-open' })
  })
})
