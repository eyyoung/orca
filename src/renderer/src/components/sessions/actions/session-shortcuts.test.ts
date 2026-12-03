// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import {
  createAppCommandHandlers,
  type AppShortcutState
} from '@/lib/app-commands/app-command-handlers'
import { textFieldClaimsActionKey } from '@/lib/keyboard/text-field-shortcut-policy'
import { keybindingMatchesAction } from '../../../../../shared/keybindings/matching'
import { nativeChatPromptClaimsShortcut } from '../../../../../shared/keybindings/text-input-shortcut-policy'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import {
  getFocusedGlobalSessionPaneKey,
  resolveFocusedGlobalSession
} from './focused-session-target'
import { resetSessionCompletionUndoBatchForTest } from './session-completion-actions'

const initial = useAppStore.getState()

function buildHandlers(): Map<string, () => boolean> {
  const s = useAppStore.getState()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests invoke only session.toggleComplete and sidebar.sessions.toggle.
  const state = {
    activeView: s.activeView,
    activeWorktreeId: s.activeWorktreeId,
    actions: { toggleSidebar: () => useAppStore.getState().toggleSidebar() },
    creationLayoutActive: false,
    floatingWorkspaceShortcutsActive: false,
    floatingTerminalOpen: false,
    floatingVisibleTabCount: 0,
    keybindings: s.keybindings,
    openFloatingWorkspaceMaximized: () => {},
    pluginCommands: [],
    setFloatingTerminalOpen: () => {},
    terminalShortcutPolicy: undefined,
    workspaceChromeActive: true
  } as unknown as AppShortcutState
  return createAppCommandHandlers(state, undefined, 'app', true)
}

beforeEach(() => {
  useAppStore.setState(initial, true)
  resetSessionCompletionUndoBatchForTest()
})

afterEach(() => {
  useAppStore.setState(initial, true)
  resetSessionCompletionUndoBatchForTest()
})

describe('session.toggleComplete keybinding policy', () => {
  it('matches Mod+Shift+K in terminals under both terminal shortcut policies', () => {
    const macInput = { key: 'K', code: 'KeyK', metaKey: true, shiftKey: true }
    const linuxInput = { key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }

    expect(
      keybindingMatchesAction('session.toggleComplete', macInput, 'darwin', undefined, {
        context: 'terminal',
        terminalShortcutPolicy: 'orca-first'
      })
    ).toBe(true)
    expect(
      keybindingMatchesAction('session.toggleComplete', macInput, 'darwin', undefined, {
        context: 'terminal',
        terminalShortcutPolicy: 'terminal-first'
      })
    ).toBe(true)
    expect(
      keybindingMatchesAction('session.toggleComplete', linuxInput, 'linux', undefined, {
        context: 'terminal',
        terminalShortcutPolicy: 'terminal-first'
      })
    ).toBe(true)
  })

  it('penetrates Native Chat prompt and terminal proxy, while yielding to regular text fields', () => {
    const chord = { key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true, metaKey: false }

    expect(nativeChatPromptClaimsShortcut(chord, 'linux', 'session.toggleComplete', true)).toBe(
      false
    )

    const terminalProxy = document.createElement('textarea')
    terminalProxy.className = 'xterm-helper-textarea'
    document.body.appendChild(terminalProxy)
    expect(
      textFieldClaimsActionKey({ ...chord, target: terminalProxy }, 'session.toggleComplete')
    ).toBe(false)

    const chatRoot = document.createElement('div')
    chatRoot.setAttribute('data-native-chat-root', '')
    const chatEditor = document.createElement('div')
    chatEditor.setAttribute('data-native-chat-prompt-editor', '')
    chatEditor.setAttribute('contenteditable', 'true')
    chatRoot.appendChild(chatEditor)
    document.body.appendChild(chatRoot)
    expect(
      textFieldClaimsActionKey({ ...chord, target: chatEditor }, 'session.toggleComplete')
    ).toBe(false)

    const plainInput = document.createElement('input')
    document.body.appendChild(plainInput)
    expect(
      textFieldClaimsActionKey({ ...chord, target: plainInput }, 'session.toggleComplete')
    ).toBe(true)

    terminalProxy.remove()
    chatRoot.remove()
    plainInput.remove()
  })
})

describe('focused session resolution and global shortcut handlers', () => {
  it('resolves newly opened empty Native Chat and hookless launchAgent TUI tabs, ignoring plain shells', () => {
    const worktreeId = 'wt-1'
    const chatTab: Tab = {
      id: 'tab-chat-1',
      groupId: 'group-1',
      entityId: 'sess-empty-1',
      contentType: 'agent-session',
      worktreeId,
      label: 'Fresh chat',
      customLabel: null,
      color: null,
      sortOrder: 0,
      agentSessionAgent: 'claude',
      createdAt: 1000
    }
    const leafUuid = '11111111-1111-4111-8111-111111111111'
    const agentTermTab: TerminalTab = {
      id: 'tab-term-agent',
      ptyId: null,
      worktreeId,
      title: 'Codex',
      customTitle: null,
      color: null,
      sortOrder: 0,
      launchAgent: 'codex',
      createdAt: 2000
    }
    const plainTermTab: TerminalTab = {
      id: 'tab-term-shell',
      ptyId: null,
      worktreeId,
      title: 'zsh',
      customTitle: null,
      color: null,
      sortOrder: 1,
      createdAt: 3000
    }

    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: worktreeId,
      activeTabType: 'agent-session',
      activeTabId: chatTab.id,
      unifiedTabsByWorktree: { [worktreeId]: [chatTab] },
      tabsByWorktree: { [worktreeId]: [agentTermTab, plainTermTab] },
      terminalLayoutsByTabId: {
        [agentTermTab.id]: {
          root: { type: 'leaf', leafId: leafUuid },
          activeLeafId: leafUuid,
          expandedLeafId: null
        },
        [plainTermTab.id]: {
          root: { type: 'leaf', leafId: leafUuid },
          activeLeafId: leafUuid,
          expandedLeafId: null
        }
      },
      getActiveTab: () => chatTab
    })

    const expectedChatKey = chatPaneKey('sess-empty-1')
    expect(getFocusedGlobalSessionPaneKey(useAppStore.getState(), worktreeId)).toBe(expectedChatKey)
    expect(resolveFocusedGlobalSession(useAppStore.getState())?.paneKey).toBe(expectedChatKey)

    // Toggle active -> completed -> active via global command handler.
    expect(buildHandlers().get('session.toggleComplete')?.()).toBe(true)
    expect(useAppStore.getState().sessionCompletedAtByPaneKey[expectedChatKey]).toBeGreaterThan(0)
    expect(resolveFocusedGlobalSession(useAppStore.getState())?.isCompleted).toBe(true)

    expect(buildHandlers().get('session.toggleComplete')?.()).toBe(true)
    expect(useAppStore.getState().sessionCompletedAtByPaneKey[expectedChatKey]).toBeUndefined()
    expect(resolveFocusedGlobalSession(useAppStore.getState())?.isCompleted).toBe(false)

    // Hookless launchAgent terminal resolves to its paneKey.
    useAppStore.setState({
      activeTabType: 'terminal',
      activeTabId: agentTermTab.id
    })
    expect(getFocusedGlobalSessionPaneKey(useAppStore.getState(), worktreeId)).toBe(
      makePaneKey(agentTermTab.id, leafUuid)
    )

    // Plain shell terminal is not a session; shortcut does not claim it.
    useAppStore.setState({
      activeTabType: 'terminal',
      activeTabId: plainTermTab.id
    })
    expect(getFocusedGlobalSessionPaneKey(useAppStore.getState(), worktreeId)).toBeNull()
    expect(buildHandlers().get('session.toggleComplete')?.()).toBe(false)
  })

  it('toggles between sessions and workspaces via sidebar.sessions.toggle and auto-expands collapsed sidebar', () => {
    useAppStore.setState({
      settings: {
        ...(initial.settings ?? getDefaultSettings('/home')),
        experimentalAppRail: true
      },
      activeView: 'terminal',
      sidebarOpen: false,
      sidebarBody: 'workspaces'
    })

    expect(buildHandlers().get('sidebar.sessions.toggle')?.()).toBe(true)
    expect(useAppStore.getState()).toMatchObject({
      sidebarBody: 'sessions',
      sidebarOpen: true
    })

    expect(buildHandlers().get('sidebar.sessions.toggle')?.()).toBe(true)
    expect(useAppStore.getState()).toMatchObject({
      sidebarBody: 'workspaces',
      sidebarOpen: true
    })

    // From a rail page hiding the sidebar, switches to terminal + sessions and expands.
    useAppStore.getState().openAutomationsPage()
    useAppStore.getState().setSidebarOpen(false)
    expect(buildHandlers().get('sidebar.sessions.toggle')?.()).toBe(true)
    expect(useAppStore.getState()).toMatchObject({
      activeView: 'terminal',
      sidebarBody: 'sessions',
      sidebarOpen: true
    })

    // Settings view does not claim sidebar.sessions.toggle.
    useAppStore.setState({ activeView: 'settings' })
    expect(buildHandlers().get('sidebar.sessions.toggle')?.()).toBe(false)
  })
})
