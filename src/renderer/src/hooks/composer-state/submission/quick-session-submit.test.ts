import { describe, expect, it, vi } from 'vitest'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { ExecutionHostRegistryEntry } from '../../../../../shared/execution-host/execution-host-registry-entry'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { Project, ProjectHostSetup } from '../../../../../shared/project/project-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { DetectedWorktreeListResult, Worktree } from '../../../../../shared/worktree/types'
import type { LaunchAgentInNewTabArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'
import { countConcurrentActiveSessionsInWorkspace } from './quick-session-concurrency'
import {
  resolveQuickSessionDefaultProjectTarget,
  resolveQuickSessionRememberedProjectId
} from './quick-session-default-project'
import {
  QUICK_SESSION_ACTIVATION_OPTIONS,
  submitQuickSession,
  type QuickSessionSubmitDeps
} from './quick-session-submit'
import {
  resolveEffectiveUseWorktree,
  resolveQuickSessionTarget
} from './quick-session-target-resolution'

function makeRepo(overrides: Partial<Repo> & { id: string; path: string }): Repo {
  return {
    displayName: overrides.id,
    badgeColor: '#666666',
    addedAt: 1,
    kind: 'git',
    ...overrides
  }
}

function makeWorktree(
  overrides: Partial<Worktree> & { id: string; repoId: string; path: string }
): Worktree {
  return {
    displayName: overrides.id,
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1,
    head: 'abc123',
    branch: 'refs/heads/main',
    isBare: false,
    isMainWorktree: true,
    ...overrides
  }
}

function makeProjectGroup(
  overrides: Partial<ProjectGroup> & { id: string; name: string }
): ProjectGroup {
  return {
    parentPath: '/workspace/group',
    parentGroupId: null,
    createdFrom: 'manual',
    tabOrder: 0,
    isCollapsed: false,
    color: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeFolderWorkspace(
  overrides: Partial<FolderWorkspace> & { id: string; projectGroupId: string; folderPath: string }
): FolderWorkspace {
  return {
    name: overrides.id,
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeDeps(overrides: Partial<QuickSessionSubmitDeps> = {}): QuickSessionSubmitDeps {
  const emptyState = {
    worktreesByRepo: {},
    detectedWorktreesByRepo: {},
    activeGroupIdByWorktree: {},
    groupsByWorktree: {},
    unifiedTabsByWorktree: {},
    tabsByWorktree: {},
    terminalLayoutsByTabId: {},
    activeTabId: null
  }
  return {
    getState: () => emptyState,
    fetchWorktrees: vi.fn(async () => true),
    activateWorkspace: vi.fn(() => ({ opened: { primaryTabId: null } })),
    launchAgentInNewTab: vi.fn((_args: LaunchAgentInNewTabArgs) => ({
      surface: { kind: 'local-chat' as const, tabId: 'chat-tab-1' },
      pasteDraftAfterLaunch: false
    })),
    createBlankTerminalTab: vi.fn(async () => true),
    captureFocusIntent: vi.fn(() => ({ request: vi.fn(), cancel: vi.fn() })),
    setLastQuickSessionProjectId: vi.fn(),
    noteSessionUserActivity: vi.fn(),
    ...overrides
  }
}

describe('resolveQuickSessionDefaultProjectTarget', () => {
  const repoA = makeRepo({ id: 'repo-a', path: '/repos/a' })
  const repoB = makeRepo({ id: 'repo-b', path: '/repos/b' })
  const repoBSsh = makeRepo({
    id: 'repo-b',
    path: '/srv/b',
    connectionId: 'box-1',
    executionHostId: 'ssh:box-1'
  })
  const projects: Project[] = [
    {
      id: 'proj-a',
      displayName: 'A',
      badgeColor: '#111',
      sourceRepoIds: ['repo-a'],
      createdAt: 1,
      updatedAt: 1
    },
    {
      id: 'proj-b',
      displayName: 'B',
      badgeColor: '#222',
      sourceRepoIds: ['repo-b'],
      createdAt: 1,
      updatedAt: 1
    }
  ]
  const setups: ProjectHostSetup[] = [
    {
      id: 'setup-a-local',
      projectId: 'proj-a',
      hostId: 'local',
      repoId: 'repo-a',
      path: '/repos/a',
      displayName: 'A',
      setupState: 'ready',
      setupMethod: 'imported-existing-folder',
      createdAt: 1,
      updatedAt: 1
    },
    {
      id: 'setup-b-local',
      projectId: 'proj-b',
      hostId: 'local',
      repoId: 'repo-b',
      path: '/repos/b',
      displayName: 'B',
      setupState: 'ready',
      setupMethod: 'imported-existing-folder',
      createdAt: 1,
      updatedAt: 1
    },
    {
      id: 'setup-b-ssh',
      projectId: 'proj-b',
      hostId: 'ssh:box-1',
      repoId: 'repo-b',
      path: '/srv/b',
      displayName: 'B (SSH)',
      setupState: 'ready',
      setupMethod: 'imported-existing-folder',
      createdAt: 1,
      updatedAt: 1
    }
  ]
  const group1 = makeProjectGroup({ id: 'grp-1', name: 'Group One', parentPath: '/groups/one' })
  const actionableHostIds = new Set<'local' | 'ssh:box-1'>(['local', 'ssh:box-1'])

  it('prefers explicit initial targets over active session, persisted id, and recents', () => {
    const result = resolveQuickSessionDefaultProjectTarget({
      initialRepoId: 'repo-a',
      activeSessionTarget: { kind: 'repo', repoId: 'repo-b', executionHostId: 'ssh:box-1' },
      lastQuickSessionProjectId: 'repo-b',
      recentProjectIds: ['proj-b'],
      eligibleRepos: [repoA, repoB, repoBSsh],
      projects,
      projectHostSetups: setups,
      projectGroups: [group1],
      actionableHostIds
    })
    expect(result).toEqual({ initialRepoId: 'repo-a' })
  })

  it('prefers the active session project and preserves its execution host across twin repo ids', () => {
    const result = resolveQuickSessionDefaultProjectTarget({
      activeSessionTarget: { kind: 'repo', repoId: 'repo-b', executionHostId: 'ssh:box-1' },
      lastQuickSessionProjectId: 'repo-a',
      recentProjectIds: ['proj-a'],
      eligibleRepos: [repoA, repoB, repoBSsh],
      projects,
      projectHostSetups: setups,
      projectGroups: [group1],
      actionableHostIds
    })
    expect(result).toEqual({
      initialRepoId: 'repo-b',
      initialWorkspaceTarget: {
        projectId: 'proj-b',
        hostId: 'ssh:box-1',
        projectHostSetupId: 'setup-b-ssh'
      }
    })
  })

  it('falls back to persisted lastQuickSessionProjectId (repo, project, or project-group) when no active session', () => {
    expect(
      resolveQuickSessionDefaultProjectTarget({
        lastQuickSessionProjectId: 'project-group:grp-1',
        recentProjectIds: ['proj-a'],
        eligibleRepos: [repoA, repoB],
        projects,
        projectHostSetups: setups,
        projectGroups: [group1],
        actionableHostIds
      })
    ).toEqual({ initialProjectGroupId: 'grp-1' })

    expect(
      resolveQuickSessionDefaultProjectTarget({
        lastQuickSessionProjectId: 'repo-b',
        recentProjectIds: ['proj-a'],
        eligibleRepos: [repoA, repoB],
        projects,
        projectHostSetups: setups,
        projectGroups: [group1],
        actionableHostIds
      })
    ).toMatchObject({ initialRepoId: 'repo-b' })
  })

  it('skips removed lastQuickSessionProjectId and falls back to recentProjectIds', () => {
    const result = resolveQuickSessionDefaultProjectTarget({
      lastQuickSessionProjectId: 'repo-deleted',
      recentProjectIds: ['proj-missing', 'proj-b', 'proj-a'],
      eligibleRepos: [repoA, repoB],
      projects,
      projectHostSetups: setups,
      projectGroups: [group1],
      actionableHostIds
    })
    expect(result).toEqual({
      initialRepoId: 'repo-b',
      initialWorkspaceTarget: {
        projectId: 'proj-b',
        hostId: 'local',
        projectHostSetupId: 'setup-b-local'
      }
    })
  })

  it('encodes remembered project ids consistently for repos and project groups', () => {
    expect(
      resolveQuickSessionRememberedProjectId({
        isProjectGroupTarget: false,
        repoId: 'repo-a'
      })
    ).toBe('repo-a')
    expect(
      resolveQuickSessionRememberedProjectId({
        isProjectGroupTarget: true,
        projectGroupId: 'grp-1',
        repoId: 'repo-a'
      })
    ).toBe('project-group:grp-1')
  })
})

describe('resolveQuickSessionTarget', () => {
  it('resolves non-bare Git main checkout isolated by executionHostId for twin repoIds', () => {
    const repoSsh = makeRepo({
      id: 'shared-repo',
      path: '/srv/shared',
      connectionId: 'box-1',
      executionHostId: 'ssh:box-1'
    })
    const localMain = makeWorktree({
      id: 'shared-repo::/local/shared',
      repoId: 'shared-repo',
      path: '/local/shared',
      hostId: 'local',
      branch: 'refs/heads/local-main'
    })
    const sshMain = makeWorktree({
      id: 'shared-repo::/srv/shared',
      repoId: 'shared-repo',
      path: '/srv/shared',
      hostId: 'ssh:box-1',
      branch: 'refs/heads/release'
    })
    const runtimeMain = makeWorktree({
      id: 'shared-repo::/remote/shared',
      repoId: 'shared-repo',
      path: '/remote/shared',
      runtimeOwnerEnvironmentId: 'env-1',
      hostId: 'runtime:env-1',
      branch: 'refs/heads/runtime-main'
    })

    const resolved = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: repoSsh,
      executionHostId: 'ssh:box-1',
      worktreesByRepo: { 'shared-repo': [localMain, runtimeMain, sshMain] }
    })

    expect(resolved.kind).toBe('git-default-checkout')
    if (resolved.kind === 'git-default-checkout') {
      expect(resolved.worktree?.id).toBe('shared-repo::/srv/shared')
      expect(resolved.branchLabel).toBe('release')
      expect(resolved.needsFetch).toBe(false)
      expect(resolved.worktreePolicy).toEqual({ mode: 'optional' })
      expect(resolveEffectiveUseWorktree(resolved.worktreePolicy, false)).toBe(false)
    }
  })

  it('forces useWorktree=true for bare Git repos and ephemeral VM recipes', () => {
    const repo = makeRepo({ id: 'bare-repo', path: '/repos/bare.git' })
    const bareMain = makeWorktree({
      id: 'bare-repo::/repos/bare.git',
      repoId: 'bare-repo',
      path: '/repos/bare.git',
      isBare: true,
      isMainWorktree: true,
      branch: ''
    })

    const bareResult = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: repo,
      executionHostId: 'local',
      worktreesByRepo: { 'bare-repo': [bareMain] }
    })
    expect(bareResult.worktreePolicy).toEqual({ mode: 'forced-on', reason: 'bare-repo' })
    expect(resolveEffectiveUseWorktree(bareResult.worktreePolicy, false)).toBe(true)

    const vmResult = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: makeRepo({ id: 'normal', path: '/repos/normal' }),
      executionHostId: 'local',
      selectedEphemeralVmRecipeId: 'recipe-1',
      worktreesByRepo: {}
    })
    expect(vmResult.worktreePolicy).toEqual({ mode: 'forced-on', reason: 'ephemeral-vm' })
    expect(resolveEffectiveUseWorktree(vmResult.worktreePolicy, false)).toBe(true)
  })

  it('does not falsely mark a repo bare when authoritative detected rows belong to another host', () => {
    const repoSsh = makeRepo({
      id: 'twin',
      path: '/srv/twin',
      connectionId: 'box-1',
      executionHostId: 'ssh:box-1'
    })
    const localDetected: DetectedWorktreeListResult = {
      repoId: 'twin',
      authoritative: true,
      source: 'git',
      worktrees: [
        {
          ...makeWorktree({
            id: 'twin::/local/twin',
            repoId: 'twin',
            path: '/local/twin',
            hostId: 'local',
            isMainWorktree: true
          }),
          ownership: 'orca-managed',
          selectedCheckout: true,
          visible: true
        }
      ]
    }
    const resolved = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: repoSsh,
      executionHostId: 'ssh:box-1',
      worktreesByRepo: {},
      detectedWorktreesByRepo: { twin: localDetected }
    })
    expect(resolved.kind).toBe('git-default-checkout')
    if (resolved.kind === 'git-default-checkout') {
      expect(resolved.worktreePolicy).toEqual({ mode: 'optional' })
      expect(resolved.needsFetch).toBe(true)
    }
  })

  it('disables Use worktree for folder repos and resolves their main folder workspace', () => {
    const folderRepo = makeRepo({ id: 'notes', path: '/docs/notes', kind: 'folder' })
    const folderWt = makeWorktree({
      id: 'notes::/docs/notes',
      repoId: 'notes',
      path: '/docs/notes',
      branch: '',
      isMainWorktree: true
    })
    const resolved = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: folderRepo,
      executionHostId: 'local',
      worktreesByRepo: { notes: [folderWt] }
    })
    expect(resolved.kind).toBe('folder-repo')
    expect(resolved.worktreePolicy).toEqual({ mode: 'disabled-off', reason: 'folder-repo' })
    expect(resolveEffectiveUseWorktree(resolved.worktreePolicy, true)).toBe(false)
    if (resolved.kind === 'folder-repo') {
      expect(resolved.worktree?.id).toBe('notes::/docs/notes')
      expect(resolved.targetPath).toBe('/docs/notes')
    }
  })

  it('reuses a non-archived root FolderWorkspace on the same host for ProjectGroup, else delegates folder create', () => {
    const group = makeProjectGroup({ id: 'grp-1', name: 'Monorepo', parentPath: '/work/mono/' })
    const archivedRoot = makeFolderWorkspace({
      id: 'fw-archived',
      projectGroupId: 'grp-1',
      folderPath: '/work/mono',
      isArchived: true
    })
    const childFolder = makeFolderWorkspace({
      id: 'fw-child',
      projectGroupId: 'grp-1',
      folderPath: '/work/mono/sub'
    })
    const remoteRoot = makeFolderWorkspace({
      id: 'fw-remote',
      projectGroupId: 'grp-1',
      folderPath: '/work/mono',
      executionHostId: 'runtime:env-1'
    })

    const createResult = resolveQuickSessionTarget({
      isProjectGroupTarget: true,
      selectedProjectGroup: group,
      selectedRepo: null,
      executionHostId: 'local',
      worktreesByRepo: {},
      folderWorkspaces: [archivedRoot, childFolder, remoteRoot],
      projectGroups: [group]
    })
    expect(createResult.kind).toBe('project-group-create-folder')

    const liveRoot = makeFolderWorkspace({
      id: 'fw-root',
      projectGroupId: 'grp-1',
      folderPath: '/work/mono'
    })
    const reuseResult = resolveQuickSessionTarget({
      isProjectGroupTarget: true,
      selectedProjectGroup: group,
      selectedRepo: null,
      executionHostId: 'local',
      worktreesByRepo: {},
      folderWorkspaces: [archivedRoot, liveRoot],
      projectGroups: [group]
    })
    expect(reuseResult.kind).toBe('project-group-existing-folder')
    if (reuseResult.kind === 'project-group-existing-folder') {
      expect(reuseResult.workspaceId).toBe('folder:fw-root')
    }
  })

  it('detects offline SSH, Remote Server, and stopped WSL hosts', () => {
    const runtimeRepo = makeRepo({
      id: 'r-1',
      path: '/home/dev/r-1',
      executionHostId: 'runtime:env-1'
    })
    const offlineHost: ExecutionHostRegistryEntry = {
      id: 'runtime:env-1',
      kind: 'runtime',
      label: 'Remote Box',
      detail: 'Orca server',
      health: 'disconnected'
    }

    const runtimeOffline = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: runtimeRepo,
      executionHostId: 'runtime:env-1',
      hostOptions: [offlineHost],
      worktreesByRepo: {}
    })
    expect(runtimeOffline.hostOffline).toEqual({
      kind: 'runtime-offline',
      environmentId: 'env-1',
      health: 'disconnected'
    })

    const wslStopped = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: runtimeRepo,
      executionHostId: 'runtime:env-1',
      wslHostStatuses: { 'env-1': { state: 'distro-stopped', distro: 'Ubuntu' } },
      worktreesByRepo: {}
    })
    expect(wslStopped.hostOffline).toEqual({
      kind: 'wsl-stopped',
      environmentId: 'env-1',
      distro: 'Ubuntu'
    })
  })
})

describe('countConcurrentActiveSessionsInWorkspace', () => {
  it('counts only active non-child non-bot sessions on the matching worktree and host', () => {
    const counts = countConcurrentActiveSessionsInWorkspace(
      [
        {
          worktreeId: 'wt-1',
          executionHostId: 'local',
          isCompleted: false,
          isChildAgent: false,
          isBotSession: false,
          status: 'working',
          liveState: 'working'
        },
        {
          worktreeId: 'wt-1',
          executionHostId: undefined,
          isCompleted: false,
          isChildAgent: false,
          isBotSession: false,
          status: 'idle',
          liveState: null
        },
        {
          worktreeId: 'wt-1',
          executionHostId: 'local',
          isCompleted: true,
          isChildAgent: false,
          isBotSession: false,
          status: 'done',
          liveState: null
        },
        {
          worktreeId: 'wt-1',
          executionHostId: 'local',
          isCompleted: false,
          isChildAgent: true,
          isBotSession: false,
          status: 'working',
          liveState: 'working'
        },
        {
          worktreeId: 'wt-1',
          executionHostId: 'ssh:box-1',
          isCompleted: false,
          isChildAgent: false,
          isBotSession: false,
          status: 'working',
          liveState: 'working'
        }
      ],
      'wt-1',
      'local'
    )
    expect(counts).toEqual({ activeCount: 2, workingCount: 1 })
  })
})

describe('submitQuickSession', () => {
  it('activates hidden main checkout without clearing sidebar filters or switching to workspaces', async () => {
    const repo = makeRepo({ id: 'repo-1', path: '/repos/repo-1' })
    const mainWt = makeWorktree({
      id: 'repo-1::/repos/repo-1',
      repoId: 'repo-1',
      path: '/repos/repo-1',
      hostId: 'local'
    })
    const target = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: repo,
      executionHostId: 'local',
      worktreesByRepo: { 'repo-1': [mainWt] }
    })
    const deps = makeDeps({
      getState: () => ({
        worktreesByRepo: { 'repo-1': [mainWt] },
        detectedWorktreesByRepo: {},
        activeGroupIdByWorktree: { 'repo-1::/repos/repo-1': 'grp-main' },
        groupsByWorktree: {},
        unifiedTabsByWorktree: {
          'repo-1::/repos/repo-1': [
            {
              id: 'chat-tab-1',
              entityId: 'session-42',
              groupId: 'grp-main',
              worktreeId: 'repo-1::/repos/repo-1',
              contentType: 'agent-session',
              label: 'Claude',
              customLabel: null,
              color: null,
              sortOrder: 0,
              createdAt: 100,
              isPreview: false
            }
          ]
        },
        tabsByWorktree: {},
        terminalLayoutsByTabId: {},
        activeTabId: null
      }),
      launchAgentInNewTab: vi.fn((args: LaunchAgentInNewTabArgs) => {
        expect(args.beforeSurfaceOpen?.({ kind: 'host-published' })).toBe(true)
        return {
          surface: { kind: 'local-chat' as const, tabId: 'chat-tab-1' },
          pasteDraftAfterLaunch: false
        }
      })
    })

    const outcome = await submitQuickSession({ target, quickAgent: 'claude' }, deps)

    expect(outcome).toEqual({
      status: 'launched',
      workspaceId: 'repo-1::/repos/repo-1',
      focusTerminalTabId: null
    })
    expect(deps.activateWorkspace).toHaveBeenCalledWith('repo-1::/repos/repo-1', {
      executionHostId: 'local',
      ...QUICK_SESSION_ACTIVATION_OPTIONS
    })
    expect(deps.launchAgentInNewTab).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'claude',
        worktreeId: 'repo-1::/repos/repo-1',
        groupId: 'grp-main',
        launchSource: 'global_sessions_composer'
      })
    )
    expect(deps.setLastQuickSessionProjectId).toHaveBeenCalledWith('repo-1')
    expect(deps.noteSessionUserActivity).toHaveBeenCalledWith(chatPaneKey('session-42'))
  })

  it('fetches authoritative worktrees when not loaded yet and fails cleanly if newly discovered bare', async () => {
    const repo = makeRepo({ id: 'repo-lazy', path: '/repos/lazy' })
    const bareMain = makeWorktree({
      id: 'repo-lazy::/repos/lazy',
      repoId: 'repo-lazy',
      path: '/repos/lazy',
      isBare: true,
      isMainWorktree: true
    })
    let loaded: Record<string, Worktree[]> = {}
    const deps = makeDeps({
      getState: () => ({
        worktreesByRepo: loaded,
        detectedWorktreesByRepo: {},
        activeGroupIdByWorktree: {},
        groupsByWorktree: {},
        unifiedTabsByWorktree: {},
        tabsByWorktree: {},
        terminalLayoutsByTabId: {},
        activeTabId: null
      }),
      fetchWorktrees: vi.fn(async () => {
        loaded = { 'repo-lazy': [bareMain] }
        return true
      })
    })
    const target = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: repo,
      executionHostId: 'local',
      worktreesByRepo: {}
    })

    const outcome = await submitQuickSession({ target, quickAgent: 'claude' }, deps)

    expect(deps.fetchWorktrees).toHaveBeenCalledWith('repo-lazy', {
      requireAuthoritative: true,
      executionHostId: 'local'
    })
    expect(outcome.status).toBe('failed')
    expect(deps.activateWorkspace).not.toHaveBeenCalled()
    expect(deps.setLastQuickSessionProjectId).not.toHaveBeenCalled()
  })

  it('opens a blank terminal tab when quickAgent is null and returns focusTerminalTabId', async () => {
    const repo = makeRepo({ id: 'repo-term', path: '/repos/term', kind: 'folder' })
    const folderWt = makeWorktree({
      id: 'repo-term::/repos/term',
      repoId: 'repo-term',
      path: '/repos/term',
      branch: ''
    })
    const target = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: repo,
      executionHostId: 'local',
      worktreesByRepo: { 'repo-term': [folderWt] }
    })
    const deps = makeDeps({
      getState: () => ({
        worktreesByRepo: { 'repo-term': [folderWt] },
        detectedWorktreesByRepo: {},
        activeGroupIdByWorktree: {},
        groupsByWorktree: {},
        unifiedTabsByWorktree: {},
        tabsByWorktree: {
          'repo-term::/repos/term': [
            {
              id: 'term-tab-9',
              ptyId: null,
              worktreeId: 'repo-term::/repos/term',
              title: 'Terminal',
              customTitle: null,
              color: null,
              sortOrder: 0,
              createdAt: 1
            }
          ]
        },
        terminalLayoutsByTabId: {},
        activeTabId: 'term-tab-9'
      })
    })

    const outcome = await submitQuickSession({ target, quickAgent: null }, deps)

    expect(outcome).toEqual({
      status: 'launched',
      workspaceId: 'repo-term::/repos/term',
      focusTerminalTabId: 'term-tab-9'
    })
    expect(deps.createBlankTerminalTab).toHaveBeenCalledWith('repo-term::/repos/term')
    expect(deps.setLastQuickSessionProjectId).toHaveBeenCalledWith('repo-term')
  })

  it('retains modal with error on launch refusal and delegates ProjectGroup without root folder', async () => {
    const repo = makeRepo({ id: 'repo-refused', path: '/repos/refused' })
    const mainWt = makeWorktree({
      id: 'repo-refused::/repos/refused',
      repoId: 'repo-refused',
      path: '/repos/refused'
    })
    const target = resolveQuickSessionTarget({
      isProjectGroupTarget: false,
      selectedProjectGroup: null,
      selectedRepo: repo,
      executionHostId: 'local',
      worktreesByRepo: { 'repo-refused': [mainWt] }
    })
    const deps = makeDeps({
      launchAgentInNewTab: vi.fn(() => ({
        refused: { delivered: false, failureNotified: true },
        recovery: 'Install Claude CLI first.'
      }))
    })

    const failed = await submitQuickSession({ target, quickAgent: 'claude' }, deps)
    expect(failed).toEqual({
      status: 'failed',
      error: expect.objectContaining({ message: 'Install Claude CLI first.' })
    })
    expect(deps.setLastQuickSessionProjectId).not.toHaveBeenCalled()

    const group = makeProjectGroup({ id: 'grp-new', name: 'NewGroup', parentPath: '/groups/new' })
    const groupTarget = resolveQuickSessionTarget({
      isProjectGroupTarget: true,
      selectedProjectGroup: group,
      selectedRepo: null,
      executionHostId: 'local',
      worktreesByRepo: {},
      folderWorkspaces: [],
      projectGroups: [group]
    })
    const submitFolderTarget = vi.fn(async () => {})
    const delegated = await submitQuickSession(
      { target: groupTarget, quickAgent: 'claude', submitFolderTarget },
      deps
    )
    expect(delegated).toEqual({ status: 'delegated-folder-create' })
    expect(submitFolderTarget).toHaveBeenCalledTimes(1)
  })
})
