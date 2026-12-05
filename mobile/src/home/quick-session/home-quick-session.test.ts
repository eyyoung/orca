// Tests Stage 5 Quick Session project fusion, worktree-free launch, legacy fallback, and blank terminal.
import { describe, expect, it } from 'vitest'
import {
  AGENT_LAUNCH_REPLAY_REQUIRED_RUNTIME_CAPABILITY,
  AGENT_LAUNCH_RUNTIME_CAPABILITY
} from '../../../../src/shared/agent-launch/contracts/agent-launch-runtime-capability'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { RpcResponse } from '../../transport/rpc/rpc-wire-types'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import {
  buildQuickSessionProjects,
  submitHomeQuickSession,
  type QuickSessionProjectOption
} from './home-quick-session-submit'

function makeWorktree(worktreeId: string, extra: Partial<Worktree> = {}): Worktree {
  return {
    worktreeId,
    repoId: 'repo-1',
    repo: 'orca',
    branch: 'main',
    displayName: worktreeId,
    path: `/repo/${worktreeId}`,
    liveTerminalCount: 0,
    hasAttachedPty: false,
    status: 'inactive',
    unread: false,
    isPinned: false,
    linkedPR: null,
    isMainWorktree: false,
    isArchived: false,
    isActive: false,
    ...extra
  }
}

function okReply(result: unknown): RpcResponse {
  return { id: 'req-1', ok: true, result }
}

function errReply(code: string, message: string): RpcResponse {
  return { id: 'req-1', ok: false, error: { code, message } }
}

function makeFakeClient(
  handler: (method: string, params: unknown) => Promise<RpcResponse> | RpcResponse
): { client: RpcClient; calls: { method: string; params: unknown }[] } {
  const calls: { method: string; params: unknown }[] = []
  const client: RpcClient = {
    sendRequest: async (method, params) => {
      calls.push({ method, params })
      return await handler(method, params)
    },
    subscribe: () => () => {},
    updateTerminalSubscriptionViewport: () => {},
    getState: () => 'connected',
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => 1_000,
    getGeneration: () => 1,
    onStateChange: () => () => {},
    notifyForeground: () => {},
    close: () => {}
  }
  return { client, calls }
}

describe('Stage 5 HomeQuickSessionSheet projects and submission', () => {
  it('resolves Git repos to main checkout, includes non-bot folders, and excludes archived/bot folders', () => {
    const projects = buildQuickSessionProjects({
      repos: [{ id: 'repo-1', displayName: 'orca' }],
      folders: [
        { id: 'notes', name: 'Notes', folderPath: '/home/u/notes' },
        { id: 'bot-a', name: 'Atlas', botOwned: true },
        { id: 'old', name: 'Old', archived: true }
      ],
      worktrees: [
        makeWorktree('wt-feat', {
          repoId: 'repo-1',
          repo: 'orca',
          branch: 'feat/x',
          isMainWorktree: false
        }),
        makeWorktree('wt-main', {
          repoId: 'repo-1',
          repo: 'orca',
          branch: 'main',
          isMainWorktree: true
        }),
        makeWorktree('wt-arch', { repoId: 'repo-2', repo: 'gone', isArchived: true }),
        makeWorktree('folder:notes', { workspaceKind: 'folder-workspace', displayName: 'Notes' })
      ]
    })

    expect(projects).toEqual([
      {
        id: 'folder:notes',
        kind: 'folder',
        name: 'Notes',
        worktreeId: 'folder:notes',
        isMainWorktree: false
      },
      {
        id: 'repo:repo-1',
        kind: 'repo',
        name: 'orca',
        worktreeId: 'wt-main',
        repoId: 'repo-1',
        branch: 'main',
        isMainWorktree: true
      }
    ])
  })

  it('activates worktree and launches via agent.launchReplay on capable relayed target', async () => {
    const project: QuickSessionProjectOption = {
      id: 'repo:r1',
      kind: 'repo',
      name: 'orca',
      worktreeId: 'wt-main',
      repoId: 'r1',
      branch: 'main',
      isMainWorktree: true
    }
    const { client, calls } = makeFakeClient(async (method) => {
      if (method === 'worktree.activate') {
        return okReply({ ok: true })
      }
      if (method === 'agent.launchReplay') {
        return okReply({
          worktreeId: 'wt-main',
          outcome: { kind: 'structured', sessionId: 'sess-new-1', handle: 'h-1' },
          receipt: {
            mode: 'structured',
            preferred: 'structured',
            reason: 'requested',
            detail: 'Started structured chat.'
          },
          prompt: { delivery: 'submit', outcome: 'journaled', messageId: 'msg-1' }
        })
      }
      return errReply('method_not_found', 'unexpected')
    })

    const res = await submitHomeQuickSession({
      client,
      hostId: 'desktop-1',
      executionHostId: 'runtime:wsl2',
      isRelayed: true,
      hostCapabilities: [
        AGENT_LAUNCH_RUNTIME_CAPABILITY,
        AGENT_LAUNCH_REPLAY_REQUIRED_RUNTIME_CAPABILITY
      ],
      project,
      selection: { kind: 'agent', agent: 'claude' },
      prompt: 'Check build status',
      mintId: () => 'op-123'
    })

    expect(calls.map((c) => c.method)).toEqual(['worktree.activate', 'agent.launchReplay'])
    expect(calls[1]?.params).toMatchObject({
      agent: 'claude',
      operationId: 'op-123',
      target: { kind: 'existing', worktree: 'id:wt-main' },
      prompt: { text: 'Check build status', delivery: 'submit' }
    })
    expect(res).toEqual({
      kind: 'opened',
      hostId: 'desktop-1',
      executionHostId: 'runtime:wsl2',
      isRelayed: true,
      worktreeId: 'wt-main',
      worktreeName: 'orca',
      paneKey: chatPaneKey('sess-new-1')
    })
  })

  it('falls back to session.tabs.createTerminal when agent.launchReplay and agentSession.create are unsupported', async () => {
    const project: QuickSessionProjectOption = {
      id: 'repo:r1',
      kind: 'repo',
      name: 'orca',
      worktreeId: 'wt-main',
      isMainWorktree: true
    }
    const { client, calls } = makeFakeClient(async (method) => {
      if (method === 'worktree.activate') {
        return okReply({ ok: true })
      }
      if (method === 'agentSession.createSupport') {
        return okReply({ supported: false, reason: 'terminal-only' })
      }
      if (method === 'session.tabs.createTerminal') {
        return okReply({
          tab: {
            type: 'terminal',
            id: 'term-tab-7',
            leafId: '11111111-1111-4111-8111-111111111111',
            terminal: 'pty-7',
            title: 'codex'
          }
        })
      }
      return errReply('method_not_found', 'not found')
    })

    const res = await submitHomeQuickSession({
      client,
      hostId: 'desktop-1',
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      isRelayed: false,
      hostCapabilities: [],
      project,
      selection: { kind: 'agent', agent: 'codex' },
      prompt: 'Run tests',
      mintId: () => 'mut-1'
    })

    expect(calls.map((c) => c.method)).toEqual([
      'worktree.activate',
      'agentSession.createSupport',
      'session.tabs.createTerminal'
    ])
    expect(res).toEqual({
      kind: 'opened',
      hostId: 'desktop-1',
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      isRelayed: false,
      worktreeId: 'wt-main',
      worktreeName: 'orca',
      paneKey: 'term-tab-7:11111111-1111-4111-8111-111111111111'
    })
  })

  it('creates a blank terminal without invoking agent.launchReplay', async () => {
    const project: QuickSessionProjectOption = {
      id: 'folder:docs',
      kind: 'folder',
      name: 'docs',
      worktreeId: 'folder:docs',
      isMainWorktree: false
    }
    const { client, calls } = makeFakeClient(async (method) => {
      if (method === 'worktree.activate') {
        return okReply({ ok: true })
      }
      if (method === 'session.tabs.createTerminal') {
        return okReply({
          tab: { type: 'terminal', id: 'term-9', terminal: 'pty-9', title: 'zsh' }
        })
      }
      return errReply('method_not_found', 'unexpected')
    })

    const res = await submitHomeQuickSession({
      client,
      hostId: 'desktop-1',
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      isRelayed: false,
      hostCapabilities: [
        AGENT_LAUNCH_RUNTIME_CAPABILITY,
        AGENT_LAUNCH_REPLAY_REQUIRED_RUNTIME_CAPABILITY
      ],
      project,
      selection: { kind: 'terminal' },
      mintId: () => 'mut-term'
    })

    expect(calls.map((c) => c.method)).toEqual(['worktree.activate', 'session.tabs.createTerminal'])
    expect(res).toEqual({
      kind: 'opened',
      hostId: 'desktop-1',
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      isRelayed: false,
      worktreeId: 'folder:docs',
      worktreeName: 'docs'
    })
  })
})
