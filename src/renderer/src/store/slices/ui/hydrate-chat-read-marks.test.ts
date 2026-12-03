import { expect, it, vi } from 'vitest'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { createUIStore, makePersistedUI } from './ui-slice-test-harness'

it('caps desktop acknowledgements at hydration when a saved alias has no matching chat', () => {
  vi.stubGlobal('window', undefined)
  try {
    const alias = `agent-chat-tab-v1-abc:${chatPaneKey('closed-chat').split(':').at(-1)}`
    const acknowledgements: Record<string, number> = { [alias]: 501 }
    for (let index = 1; index <= 500; index++) {
      acknowledgements[`terminal-${index}:pane`] = index
    }
    const store = createUIStore()
    store
      .getState()
      .hydratePersistedUI(
        makePersistedUI({ acknowledgedAgentsByPaneKey: acknowledgements }),
        'startup'
      )

    const hydrated = store.getState().acknowledgedAgentsByPaneKey
    expect(Object.keys(hydrated)).toHaveLength(500)
    expect(hydrated['terminal-1:pane']).toBeUndefined()
    expect(hydrated[alias]).toBe(501)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('retains a live chat read and cleared-at mark across hydration even after 500 newer marks', () => {
  vi.stubGlobal('window', undefined)
  try {
    const liveChat = chatPaneKey('live-chat')
    const liveLeaf = '11111111-1111-4111-8111-111111111111'
    const liveLaunchPane = makePaneKey('term-launch', liveLeaf)
    const cleared: Record<string, number> = { [liveChat]: 1, [liveLaunchPane]: 2 }
    for (let index = 1; index <= 500; index++) {
      cleared[`terminal-${index}:pane`] = index + 10
    }
    const store = createUIStore()
    store.setState({
      unifiedTabsByWorktree: {
        'wt-1': [
          {
            id: 'tab-1',
            entityId: 'live-chat',
            groupId: 'group-1',
            worktreeId: 'wt-1',
            contentType: 'agent-session',
            agentSessionAgent: 'claude',
            label: 'Chat',
            customLabel: null,
            color: null,
            sortOrder: 0,
            createdAt: 0
          }
        ]
      },
      tabsByWorktree: {
        'wt-1': [
          {
            id: 'term-launch',
            ptyId: null,
            worktreeId: 'wt-1',
            title: 'Claude',
            customTitle: null,
            color: null,
            sortOrder: 0,
            createdAt: 0,
            launchAgent: 'claude'
          }
        ]
      },
      terminalLayoutsByTabId: {
        'term-launch': {
          root: { type: 'leaf', leafId: liveLeaf },
          activeLeafId: liveLeaf,
          expandedLeafId: null
        }
      }
    })
    store.getState().hydratePersistedUI(
      makePersistedUI({
        activityClearedAtByPaneKey: cleared,
        acknowledgedAgentsByPaneKey: { ...cleared },
        sessionCompletedAtByPaneKey: { ...cleared }
      }),
      'startup'
    )

    for (const field of [
      'activityClearedAtByPaneKey',
      'acknowledgedAgentsByPaneKey',
      'sessionCompletedAtByPaneKey'
    ] as const) {
      const hydrated = store.getState()[field]
      expect(hydrated[liveChat]).toBe(1)
      expect(hydrated[liveLaunchPane]).toBe(2)
      expect(Object.keys(hydrated)).toHaveLength(500)
    }
  } finally {
    vi.unstubAllGlobals()
  }
})

it('restores preferredSidebarBody on startup without clobbering sidebarBody on sync, and defaults Completed collapsed', () => {
  vi.stubGlobal('window', undefined)
  try {
    const store = createUIStore()
    expect(store.getState().sessionsCompletedSectionCollapsed).toBe(true)

    store.getState().hydratePersistedUI(
      makePersistedUI({
        sidebarBody: 'agents',
        preferredSidebarBody: 'sessions',
        sessionsShowChildAgents: true,
        sessionsShowBotSessions: true,
        sessionsCompactMode: true,
        lastQuickSessionProjectId: 'repo-42'
      }),
      'startup'
    )

    expect(store.getState().sidebarBody).toBe('sessions')
    expect(store.getState().preferredSidebarBody).toBe('sessions')
    expect(store.getState().sessionsShowChildAgents).toBe(true)
    expect(store.getState().sessionsShowBotSessions).toBe(true)
    expect(store.getState().sessionsCompactMode).toBe(true)
    expect(store.getState().lastQuickSessionProjectId).toBe('repo-42')
    expect(store.getState().sessionsCompletedSectionCollapsed).toBe(true)

    // Window switches to 'agents'; an incoming sync broadcast must not clobber this window's body.
    store.getState().setSidebarBody('agents')
    store
      .getState()
      .hydratePersistedUI(
        makePersistedUI({ sidebarBody: 'workspaces', preferredSidebarBody: 'workspaces' }),
        'sync'
      )
    expect(store.getState().sidebarBody).toBe('agents')
  } finally {
    vi.unstubAllGlobals()
  }
})
