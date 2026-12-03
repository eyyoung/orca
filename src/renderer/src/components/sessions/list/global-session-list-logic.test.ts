import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { TerminalTab } from '../../../../../shared/workspace-layout/terminal-tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type {
  PendingWorktreeCreation,
  WorktreeCreationRequest
} from '@/lib/workspace/creation/pending-worktree-creation'
import type { GlobalSessionItem } from '../projection/global-session-types'
import {
  buildGlobalSessionVirtualItems,
  findGlobalSessionItemIndex,
  getGlobalSessionVirtualItemKey,
  getOrderedRenderedSessionPaneKeys,
  selectGlobalSessionPendingCreationKeys,
  toGlobalSessionPendingCreationRefs
} from './global-session-virtual-items'
import {
  planGlobalSessionsKeyAction,
  resolveNextFocusAfterCompleteToggle
} from './global-sessions-keyboard-plan'
import { getGlobalSessionWorktreeSubLabel } from './global-session-presentation'

function makeWorktree(overrides: Partial<Worktree> = {}): Worktree {
  return {
    id: 'wt-main',
    repoId: 'repo-1',
    path: '/repo',
    head: 'abc123',
    branch: 'main',
    isBare: false,
    isMainWorktree: true,
    displayName: 'orca',
    comment: '',
    linkedIssue: null,
    linkedLinearIssue: null,
    linkedPR: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1000,
    ...overrides
  }
}

function makeRepo(overrides: Partial<Repo> = {}): Repo {
  return {
    id: 'repo-1',
    displayName: 'orca',
    kind: 'git',
    path: '/repo',
    badgeColor: '#3b82f6',
    addedAt: 1,
    ...overrides
  }
}

function makeTerminalTab(id: string, worktreeId: string, title: string): TerminalTab {
  return {
    id,
    ptyId: null,
    worktreeId,
    title,
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 1000
  }
}

function makeSession(
  paneKey: string,
  overrides: Partial<GlobalSessionItem> = {}
): GlobalSessionItem {
  const worktree = makeWorktree()
  const repo = makeRepo()
  return {
    paneKey,
    kind: 'agent-session',
    sessionId: paneKey,
    tabId: `tab-${paneKey}`,
    leafId: null,
    worktreeId: worktree.id,
    worktree,
    repo,
    executionHostId: undefined,
    tab: makeTerminalTab(`tab-${paneKey}`, worktree.id, paneKey),
    agentType: 'claude',
    title: paneKey,
    preview: '',
    status: 'idle',
    liveState: null,
    needsAttention: false,
    unread: false,
    sleeping: false,
    entry: null,
    migrationUnsupportedPtyId: undefined,
    isChildAgent: false,
    isBotSession: false,
    bot: null,
    createdAt: 1000,
    sortAt: 1000,
    reopenActivityAt: 0,
    completedAt: null,
    isCompleted: false,
    ...overrides
  }
}

function makeCreationRequest(
  name: string,
  repoId: string,
  agent: 'claude' | null
): WorktreeCreationRequest {
  return {
    repoId,
    name,
    setupDecision: 'skip',
    agent,
    pendingFirstAgentMessageRename: false,
    note: '',
    startupPlan: null,
    quickPrompt: '',
    quickTelemetry: null
  }
}

function makePending(
  creationId: string,
  overrides: Partial<PendingWorktreeCreation> & { agent?: 'claude' | null; repoId?: string } = {}
): PendingWorktreeCreation {
  const { agent = 'claude', repoId = 'repo-1', ...rest } = overrides
  return {
    creationId,
    phase: 'creating',
    status: 'creating',
    startedAt: 100,
    indeterminate: false,
    loaderVisible: true,
    request: makeCreationRequest(creationId, repoId, agent),
    ...rest
  }
}

describe('buildGlobalSessionVirtualItems', () => {
  it('omits the Completed header when completedSessions is empty and renders active sessions flat', () => {
    const a = makeSession('a')
    const b = makeSession('b')
    const items = buildGlobalSessionVirtualItems({
      activeSessions: [a, b],
      completedSessions: [],
      completedCollapsed: true
    })
    expect(items.map(getGlobalSessionVirtualItemKey)).toEqual(['s:a', 's:b'])
    expect(findGlobalSessionItemIndex(items, 'b')).toBe(1)
    expect(findGlobalSessionItemIndex(items, 'missing')).toBeNull()
  })

  it('pins pending creations above active rows and collapses/expands Completed rows cleanly', () => {
    const a = makeSession('a')
    const c1 = makeSession('c1', { isCompleted: true, completedAt: 500 })
    const c2 = makeSession('c2', { isCompleted: true, completedAt: 400 })
    const pendingCreations = [{ creationId: 'p1', repoId: 'repo-1' }]

    const collapsed = buildGlobalSessionVirtualItems({
      pendingCreations,
      activeSessions: [a],
      completedSessions: [c1, c2],
      completedCollapsed: true
    })
    expect(collapsed.map(getGlobalSessionVirtualItemKey)).toEqual(['p:p1', 's:a', 'h:completed'])
    expect(getOrderedRenderedSessionPaneKeys(collapsed)).toEqual({
      activeKeys: ['a'],
      completedKeys: [],
      orderedKeys: ['a']
    })

    const expanded = buildGlobalSessionVirtualItems({
      pendingCreations,
      activeSessions: [a],
      completedSessions: [c1, c2],
      completedCollapsed: false
    })
    expect(expanded.map(getGlobalSessionVirtualItemKey)).toEqual([
      'p:p1',
      's:a',
      'h:completed',
      's:c1',
      's:c2'
    ])
    expect(getOrderedRenderedSessionPaneKeys(expanded)).toEqual({
      activeKeys: ['a'],
      completedKeys: ['c1', 'c2'],
      orderedKeys: ['a', 'c1', 'c2']
    })
  })

  it('filters pending creations to visible agent launches or errored creations sorted newest first', () => {
    const pendingMap: Record<string, PendingWorktreeCreation> = {
      olderAgent: makePending('olderAgent', { startedAt: 100, agent: 'claude' }),
      newerAgent: makePending('newerAgent', { startedAt: 300, agent: 'claude' }),
      hiddenAgent: makePending('hiddenAgent', {
        startedAt: 400,
        agent: 'claude',
        loaderVisible: false
      }),
      shellOnly: makePending('shellOnly', { startedAt: 500, agent: null }),
      failedShell: makePending('failedShell', {
        startedAt: 200,
        agent: null,
        status: 'error',
        loaderVisible: false
      })
    }
    const keys = selectGlobalSessionPendingCreationKeys(pendingMap)
    expect(toGlobalSessionPendingCreationRefs(keys)).toEqual([
      { creationId: 'newerAgent', repoId: 'repo-1' },
      { creationId: 'failedShell', repoId: 'repo-1' },
      { creationId: 'olderAgent', repoId: 'repo-1' }
    ])
    // Cached per map reference.
    expect(selectGlobalSessionPendingCreationKeys(pendingMap)).toBe(keys)
  })
})

describe('planGlobalSessionsKeyAction', () => {
  it('navigates across active and expanded completed keys with J/K/arrows and opens on Enter', () => {
    const activeKeys = ['a1', 'a2']
    const completedKeys = ['c1']
    expect(
      planGlobalSessionsKeyAction({
        key: 'j',
        currentPaneKey: null,
        activeKeys,
        completedKeys,
        hasSelection: false
      })
    ).toEqual({ kind: 'move', targetKey: 'a1' })
    expect(
      planGlobalSessionsKeyAction({
        key: 'ArrowDown',
        currentPaneKey: 'a2',
        activeKeys,
        completedKeys,
        hasSelection: false
      })
    ).toEqual({ kind: 'move', targetKey: 'c1' })
    expect(
      planGlobalSessionsKeyAction({
        key: 'k',
        currentPaneKey: 'c1',
        activeKeys,
        completedKeys,
        hasSelection: false
      })
    ).toEqual({ kind: 'move', targetKey: 'a2' })
    expect(
      planGlobalSessionsKeyAction({
        key: 'Enter',
        currentPaneKey: 'a1',
        activeKeys,
        completedKeys,
        hasSelection: false
      })
    ).toEqual({ kind: 'open', paneKey: 'a1' })
  })

  it('keeps focus inside the same section when E toggles completion even if Completed is expanded', () => {
    expect(
      resolveNextFocusAfterCompleteToggle({
        paneKey: 'a2',
        activeKeys: ['a1', 'a2'],
        completedKeys: ['c1', 'c2']
      })
    ).toBe('a1')

    expect(
      resolveNextFocusAfterCompleteToggle({
        paneKey: 'a1',
        activeKeys: ['a1', 'a2'],
        completedKeys: ['c1']
      })
    ).toBe('a2')

    expect(
      resolveNextFocusAfterCompleteToggle({
        paneKey: 'a1',
        activeKeys: ['a1'],
        completedKeys: ['c1']
      })
    ).toBe('c1')

    expect(
      planGlobalSessionsKeyAction({
        key: 'e',
        currentPaneKey: 'c1',
        activeKeys: ['a1', 'a2'],
        completedKeys: ['c1'],
        hasSelection: false
      })
    ).toEqual({ kind: 'toggle-complete', paneKey: 'c1', nextFocusKey: 'a2' })
  })

  it('clears multi-selection on Escape only when a selection exists', () => {
    expect(
      planGlobalSessionsKeyAction({
        key: 'Escape',
        currentPaneKey: 'a1',
        activeKeys: ['a1'],
        completedKeys: [],
        hasSelection: true
      })
    ).toEqual({ kind: 'clear-selection' })
    expect(
      planGlobalSessionsKeyAction({
        key: 'Escape',
        currentPaneKey: 'a1',
        activeKeys: ['a1'],
        completedKeys: [],
        hasSelection: false
      })
    ).toBeNull()
  })
})

describe('getGlobalSessionWorktreeSubLabel', () => {
  it('stays quiet for main git checkout and shows branch/worktree label for secondary worktrees', () => {
    const mainSession = makeSession('main')
    expect(getGlobalSessionWorktreeSubLabel(mainSession)).toBeNull()

    const featureSession = makeSession('feat', {
      worktree: makeWorktree({
        id: 'wt-feat',
        isMainWorktree: false,
        displayName: 'feat-auth',
        branch: 'feat/auth'
      })
    })
    expect(getGlobalSessionWorktreeSubLabel(featureSession)).toBe('feat-auth')

    const folderSession = makeSession('folder', {
      repo: makeRepo({ kind: 'folder', displayName: 'notes' }),
      worktree: makeWorktree({
        isMainWorktree: false,
        displayName: 'notes',
        branch: ''
      })
    })
    expect(getGlobalSessionWorktreeSubLabel(folderSession)).toBeNull()

    const floatingSession = makeSession('float', {
      repo: null,
      worktree: makeWorktree({ displayName: 'Floating', branch: '' })
    })
    expect(getGlobalSessionWorktreeSubLabel(floatingSession)).toBe('Floating')
  })
})
