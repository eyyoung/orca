// @vitest-environment happy-dom

import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  AI_VAULT_AGENTS,
  type AiVaultAgent,
  type AiVaultSession
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  filterAiVaultSessions,
  groupAiVaultSessions,
  type AiVaultSessionProject
} from '../../../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import { useAiVaultPanelSessions, type AiVaultPanelListMode } from './ai-vault-session-filters'
import { buildAiVaultListRows } from './ai-vault-virtual-rows'
import {
  countAiVaultViewAdjustments,
  DEFAULT_AI_VAULT_GROUP,
  DEFAULT_AI_VAULT_HIDE_EMPTY_SESSIONS,
  DEFAULT_AI_VAULT_SHOW_SUBAGENT_SESSIONS
} from '../scope/ai-vault-view-defaults'
import {
  AI_VAULT_VIEW_OPTIONS_STORAGE_KEY,
  createDefaultAiVaultViewOptions,
  readAiVaultViewOptions,
  writeAiVaultViewOptions
} from '../scope/ai-vault-view-options-persistence'
import { DEFAULT_AI_VAULT_SESSION_LIMIT } from './ai-vault-session-limit'
import { resolveAiVaultSessionRowContextDisplay } from './ai-vault-session-row-context'

function session(id: string, agent: AiVaultAgent, messageCount: number): AiVaultSession {
  return {
    id,
    executionHostId: 'local',
    agent,
    sessionId: id,
    title: '',
    cwd: '/repo',
    branch: null,
    model: null,
    filePath: `/sessions/${id}`,
    codexHome: null,
    createdAt: null,
    updatedAt: null,
    modifiedAt: '2026-12-01T00:00:00.000Z',
    messageCount,
    totalTokens: 0,
    previewMessages: [],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: '',
    subagent: null
  }
}

// An older index can report no turns for a conversation whose preview shows one.
const previewOnly: AiVaultSession = {
  ...session('preview-only', 'claude', 0),
  previewMessages: [{ role: 'user', text: 'hi', timestamp: null }]
}

// A 'Not saved' row whose queued prompt can still be recovered.
const recoverable: AiVaultSession = {
  ...session('recoverable', 'claude', 0),
  queuedMessageCount: 1
}

// The blank session OpenCode 2 saves on /clear (#54545), and an empty row of another agent.
const sessions = [
  session('conversation', 'opencode2', 4),
  session('cleared', 'opencode2', 0),
  session('claude-empty', 'claude', 0),
  previewOnly,
  recoverable
]

const textEvidence = { snippet: 'hi', role: 'user' as const, timestamp: null }

function listedIds(
  rows: readonly AiVaultSession[],
  mode: AiVaultPanelListMode,
  alwaysHideEmptySessions: boolean,
  searchHits?: ReadonlyMap<string, { evidence: typeof textEvidence | null }>
): string[] {
  const { result } = renderHook(() =>
    useAiVaultPanelSessions(rows, mode, 'agent', {
      query: '',
      agents: ['opencode2', 'claude'],
      scope: 'all',
      sort: 'updated',
      activeWorktreePaths: [],
      hideEmptySessions: false,
      alwaysHideEmptySessions,
      searchHits
    })
  )
  return result.current.filteredSessions.map((row) => row.id)
}

describe('useAiVaultPanelSessions alwaysHideEmptySessions', () => {
  it('drops only truly empty rows and empty hits without a text match, leaving the sidebar unchanged', () => {
    expect(listedIds(sessions, 'browse', true)).toEqual([
      'conversation',
      'preview-only',
      'recoverable'
    ])

    const hitRows = sessions.filter((row) => row !== recoverable)
    const hits = new Map<string, { evidence: typeof textEvidence | null }>(
      hitRows.map((row) => [row.id, { evidence: null }])
    )
    hits.set('claude-empty', { evidence: textEvidence })
    expect(listedIds(hitRows, 'search-hits', true, hits)).toEqual([
      'conversation',
      'claude-empty',
      'preview-only'
    ])

    const allIds = sessions.map((row) => row.id)
    expect(listedIds(sessions, 'browse', false)).toEqual(allIds)
    expect(listedIds(sessions, 'search-hits', false, hits)).toEqual(allIds)
  })
})

describe('AI Vault flat recency grouping and view option persistence', () => {
  it('returns a single headerless flat-recent group preserving global recency order when group is none', () => {
    const olderOrca: AiVaultSession = {
      ...session('s-1', 'claude', 3),
      cwd: '/repos/orca',
      updatedAt: '2026-12-01T10:00:00.000Z'
    }
    const newestWeb: AiVaultSession = {
      ...session('s-2', 'codex', 5),
      cwd: '/repos/web',
      updatedAt: '2026-12-03T10:00:00.000Z'
    }
    const middleOrca: AiVaultSession = {
      ...session('s-3', 'claude', 2),
      cwd: '/repos/orca',
      updatedAt: '2026-12-02T10:00:00.000Z'
    }
    const projectMap = new Map<string, AiVaultSessionProject>([
      ['s-1', { kind: 'repo', key: 'project:orca', label: 'orca', repoId: 'repo-orca' }],
      ['s-2', { kind: 'repo', key: 'project:web', label: 'web', repoId: 'repo-web' }],
      ['s-3', { kind: 'repo', key: 'project:orca', label: 'orca', repoId: 'repo-orca' }]
    ])

    const ordered = filterAiVaultSessions([olderOrca, newestWeb, middleOrca], {
      query: '',
      agents: ['claude', 'codex'],
      scope: 'all',
      sort: 'updated',
      activeWorktreePaths: [],
      sessionProjectById: projectMap,
      hideEmptySessions: false
    })
    const flatGroups = groupAiVaultSessions(ordered, 'none', { sessionProjectById: projectMap })
    expect(flatGroups).toEqual([
      {
        key: 'flat-recent',
        label: null,
        sessions: [newestWeb, middleOrca, olderOrca]
      }
    ])
    expect(groupAiVaultSessions([], 'none')).toEqual([])

    const rows = buildAiVaultListRows(flatGroups, new Set(['flat-recent']))
    expect(
      rows.map((row) => (row.type === 'session' ? row.session.id : `group:${row.group.key}`))
    ).toEqual(['s-2', 's-3', 's-1'])
  })

  it('defaults grouping to none and preserves legacy persisted group values while round-tripping none', () => {
    expect(DEFAULT_AI_VAULT_GROUP).toBe('none')
    expect(
      countAiVaultViewAdjustments({
        agents: AI_VAULT_AGENTS,
        group: 'none',
        hideEmptySessions: DEFAULT_AI_VAULT_HIDE_EMPTY_SESSIONS,
        sessionLimit: DEFAULT_AI_VAULT_SESSION_LIMIT
      })
    ).toBe(0)
    expect(
      countAiVaultViewAdjustments({
        agents: AI_VAULT_AGENTS,
        group: 'project',
        hideEmptySessions: DEFAULT_AI_VAULT_HIDE_EMPTY_SESSIONS,
        sessionLimit: DEFAULT_AI_VAULT_SESSION_LIMIT
      })
    ).toBe(1)

    const backing = new Map<string, string>()
    const storage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value)
      }
    }

    expect(readAiVaultViewOptions(storage).group).toBe('none')

    for (const legacyGroup of ['project', 'folder', 'agent'] as const) {
      backing.set(AI_VAULT_VIEW_OPTIONS_STORAGE_KEY, JSON.stringify({ group: legacyGroup }))
      expect(readAiVaultViewOptions(storage).group).toBe(legacyGroup)
    }

    backing.set(AI_VAULT_VIEW_OPTIONS_STORAGE_KEY, JSON.stringify({ group: 'invalid-group' }))
    expect(readAiVaultViewOptions(storage).group).toBe('none')

    const noneOptions = { ...createDefaultAiVaultViewOptions(), group: 'none' as const }
    expect(writeAiVaultViewOptions(noneOptions, storage)).toBe(true)
    expect(readAiVaultViewOptions(storage).group).toBe('none')
  })

  it('hides subagent, worker, and bot background sessions by default in browse and search modes and reports hiddenBySubagentFilter', () => {
    expect(DEFAULT_AI_VAULT_SHOW_SUBAGENT_SESSIONS).toBe(false)
    expect(createDefaultAiVaultViewOptions().showSubagentSessions).toBe(false)
    expect(
      countAiVaultViewAdjustments({
        agents: AI_VAULT_AGENTS,
        group: 'none',
        hideEmptySessions: DEFAULT_AI_VAULT_HIDE_EMPTY_SESSIONS,
        showSubagentSessions: true,
        sessionLimit: DEFAULT_AI_VAULT_SESSION_LIMIT
      })
    ).toBe(1)

    const backing = new Map<string, string>()
    const storage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value)
      }
    }
    backing.set(AI_VAULT_VIEW_OPTIONS_STORAGE_KEY, JSON.stringify({ group: 'none' }))
    expect(readAiVaultViewOptions(storage).showSubagentSessions).toBe(false)
    expect(
      writeAiVaultViewOptions(
        { ...createDefaultAiVaultViewOptions(), showSubagentSessions: true },
        storage
      )
    ).toBe(true)
    expect(readAiVaultViewOptions(storage).showSubagentSessions).toBe(true)

    const userRow = { ...session('user-1', 'claude', 4), title: 'Normal session' }
    const workerRow = {
      ...session('worker-1', 'claude', 4),
      title: 'Worker task',
      automationKind: 'worker' as const
    }
    const subagentRow = {
      ...session('agy-sub', 'antigravity', 3),
      title: 'Antigravity 0649faa6',
      cwd: null,
      previewMessages: [{ role: 'assistant' as const, text: 'Internal work', timestamp: null }]
    }

    const browseHidden = renderHook(() =>
      useAiVaultPanelSessions([userRow, workerRow, subagentRow], 'browse', 'none', {
        query: '',
        agents: ['claude', 'antigravity'],
        scope: 'all',
        sort: 'updated',
        activeWorktreePaths: [],
        hideEmptySessions: false,
        showSubagentSessions: false
      })
    )
    expect(browseHidden.result.current.filteredSessions.map((r) => r.id)).toEqual(['user-1'])
    expect(browseHidden.result.current.hiddenBySubagentFilter).toBe(false)

    const allAutomatedHidden = renderHook(() =>
      useAiVaultPanelSessions([workerRow, subagentRow], 'browse', 'none', {
        query: '',
        agents: ['claude', 'antigravity'],
        scope: 'all',
        sort: 'updated',
        activeWorktreePaths: [],
        hideEmptySessions: false,
        showSubagentSessions: false
      })
    )
    expect(allAutomatedHidden.result.current.filteredSessions).toEqual([])
    expect(allAutomatedHidden.result.current.hiddenBySubagentFilter).toBe(true)

    const searchHitsHidden = renderHook(() =>
      useAiVaultPanelSessions([workerRow], 'search-hits', 'none', {
        query: 'Worker',
        agents: ['claude'],
        scope: 'all',
        sort: 'updated',
        activeWorktreePaths: [],
        hideEmptySessions: false,
        showSubagentSessions: false
      })
    )
    expect(searchHitsHidden.result.current.filteredSessions).toEqual([])
    expect(searchHitsHidden.result.current.hiddenBySubagentFilter).toBe(true)

    const searchHitsShown = renderHook(() =>
      useAiVaultPanelSessions([workerRow], 'search-hits', 'none', {
        query: 'Worker',
        agents: ['claude'],
        scope: 'all',
        sort: 'updated',
        activeWorktreePaths: [],
        hideEmptySessions: false,
        showSubagentSessions: true
      })
    )
    expect(searchHitsShown.result.current.filteredSessions.map((r) => r.id)).toEqual(['worker-1'])
    expect(searchHitsShown.result.current.hiddenBySubagentFilter).toBe(false)
  })
})

describe('resolveAiVaultSessionRowContextDisplay', () => {
  const orcaProject: AiVaultSessionProject = {
    kind: 'repo',
    key: 'project:orca',
    label: 'orca',
    repoId: 'repo-orca'
  }

  it('shows the matched project name without a lone main label on main checkouts in flat mode', () => {
    expect(
      resolveAiVaultSessionRowContextDisplay({
        sessionProject: orcaProject,
        worktreeInfo: {
          status: 'active',
          label: 'main',
          path: '/repos/orca',
          worktreeId: 'repo-orca::/repos/orca',
          isMainWorktree: true
        },
        vaultScope: 'all',
        vaultGroup: 'none',
        searching: false
      })
    ).toEqual({
      worktreeStatus: 'active',
      worktreeId: 'repo-orca::/repos/orca',
      repoId: 'repo-orca',
      primaryLabel: 'orca',
      secondaryLabel: null,
      isProjectPrimary: true
    })

    expect(
      resolveAiVaultSessionRowContextDisplay({
        sessionProject: orcaProject,
        worktreeInfo: {
          status: 'unavailable',
          label: 'repos/orca',
          path: '/repos/orca'
        },
        vaultScope: 'all',
        vaultGroup: 'none',
        searching: false
      })
    ).toEqual({
      worktreeStatus: 'unavailable',
      worktreeId: null,
      repoId: 'repo-orca',
      primaryLabel: 'orca',
      secondaryLabel: null,
      isProjectPrimary: true
    })
  })

  it('shows matched project plus secondary worktree/branch label for non-main worktrees in flat and search modes', () => {
    const featureWorktree = {
      status: 'active' as const,
      label: 'feat/global-sessions',
      path: '/repos/orca/.worktrees/global-sessions',
      worktreeId: 'repo-orca::/repos/orca/.worktrees/global-sessions',
      isMainWorktree: false
    }

    expect(
      resolveAiVaultSessionRowContextDisplay({
        sessionProject: orcaProject,
        worktreeInfo: featureWorktree,
        vaultScope: 'all',
        vaultGroup: 'none',
        searching: false
      })
    ).toEqual({
      worktreeStatus: 'active',
      worktreeId: featureWorktree.worktreeId,
      repoId: 'repo-orca',
      primaryLabel: 'orca',
      secondaryLabel: 'feat/global-sessions',
      isProjectPrimary: true
    })

    expect(
      resolveAiVaultSessionRowContextDisplay({
        sessionProject: orcaProject,
        worktreeInfo: featureWorktree,
        vaultScope: 'all',
        vaultGroup: 'project',
        searching: true
      })
    ).toEqual({
      worktreeStatus: 'active',
      worktreeId: featureWorktree.worktreeId,
      repoId: 'repo-orca',
      primaryLabel: 'orca',
      secondaryLabel: 'feat/global-sessions',
      isProjectPrimary: true
    })

    expect(
      resolveAiVaultSessionRowContextDisplay({
        sessionProject: orcaProject,
        worktreeInfo: {
          status: 'unavailable',
          label: 'orca/old-feature',
          path: '/workspaces/orca/old-feature'
        },
        vaultScope: 'all',
        vaultGroup: 'none',
        searching: false
      })
    ).toEqual({
      worktreeStatus: 'unavailable',
      worktreeId: null,
      repoId: 'repo-orca',
      primaryLabel: 'orca',
      secondaryLabel: 'old-feature',
      isProjectPrimary: true
    })
  })

  it('falls back cleanly for external folders and stays non-redundant in project-grouped or single-workspace modes', () => {
    const externalFolder: AiVaultSessionProject = {
      kind: 'folder',
      key: 'folder:/tmp/scratch',
      label: 'tmp/scratch'
    }

    expect(
      resolveAiVaultSessionRowContextDisplay({
        sessionProject: externalFolder,
        worktreeInfo: {
          status: 'unavailable',
          label: 'tmp/scratch',
          path: '/tmp/scratch'
        },
        vaultScope: 'all',
        vaultGroup: 'none',
        searching: false
      })
    ).toEqual({
      worktreeStatus: 'unavailable',
      worktreeId: null,
      repoId: null,
      primaryLabel: 'tmp/scratch',
      secondaryLabel: null,
      isProjectPrimary: false
    })

    expect(
      resolveAiVaultSessionRowContextDisplay({
        sessionProject: { kind: 'unknown', key: 'unknown', label: '' },
        worktreeInfo: null,
        vaultScope: 'all',
        vaultGroup: 'none',
        searching: false
      })
    ).toBeNull()

    expect(
      resolveAiVaultSessionRowContextDisplay({
        sessionProject: orcaProject,
        worktreeInfo: {
          status: 'active',
          label: 'feat/global-sessions',
          path: '/repos/orca/.worktrees/global-sessions',
          worktreeId: 'repo-orca::/repos/orca/.worktrees/global-sessions',
          isMainWorktree: false
        },
        vaultScope: 'all',
        vaultGroup: 'project',
        searching: false
      })
    ).toEqual({
      worktreeStatus: 'active',
      worktreeId: 'repo-orca::/repos/orca/.worktrees/global-sessions',
      repoId: 'repo-orca',
      primaryLabel: 'feat/global-sessions',
      secondaryLabel: null,
      isProjectPrimary: false
    })

    expect(
      resolveAiVaultSessionRowContextDisplay({
        sessionProject: orcaProject,
        worktreeInfo: {
          status: 'current',
          label: 'main',
          path: '/repos/orca',
          worktreeId: 'repo-orca::/repos/orca',
          isMainWorktree: true
        },
        vaultScope: 'workspace',
        vaultGroup: 'none',
        searching: false
      })
    ).toBeNull()
  })
})
