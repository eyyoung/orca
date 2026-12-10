import { describe, expect, it } from 'vitest'
import type { HostRepoCatalogRow } from '../../host-screen/host-screen-reply-schema'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { HomeRelayedHostPick } from '../home-wsl-host-agents'
import {
  buildAggregatedProjectsModel,
  buildSessionsHostTargets,
  computeDefaultCollapsedProjectKeys,
  filterAggregatedProjectGroups,
  makeSessionsHostTargetKey,
  resolveMainWorktreeForRepo,
  resolveProjectCollapsed
} from './aggregated-project-grouping'

const NOW = 1_700_000_000_000

function makeHost(id: string, name: string) {
  return { id, name, endpoint: `${id}.local:443` }
}

function makeWorktree(
  overrides: Partial<Worktree> & Pick<Worktree, 'worktreeId' | 'repoId'>
): Worktree {
  return {
    repo: 'app',
    branch: 'main',
    displayName: 'main',
    path: `/work/${overrides.repoId}`,
    liveTerminalCount: 0,
    hasAttachedPty: false,
    unread: false,
    isPinned: false,
    linkedPR: null,
    ...overrides
  }
}

function makeCatalogRepo(
  overrides: Partial<HostRepoCatalogRow> & Pick<HostRepoCatalogRow, 'id' | 'displayName'>
): HostRepoCatalogRow {
  return {
    path: `/repos/${overrides.displayName}`,
    kind: 'git',
    ...overrides
  }
}

function makeRelayedPick(
  desktopHostId: string,
  hostId: `runtime:${string}`,
  label: string,
  overrides: Partial<HomeRelayedHostPick['host']> = {}
): HomeRelayedHostPick {
  return {
    desktopHostId,
    supportsDeltas: true,
    supportsRowChanges: true,
    host: {
      hostId,
      label,
      health: 'available',
      relay: 'ready',
      ...overrides
    }
  }
}

describe('buildSessionsHostTargets', () => {
  it('deduplicates relayed sub-hosts that share installationId with a direct pairing or earlier desktop', () => {
    const hosts = [makeHost('mac-a', 'Mac A'), makeHost('linux-b', 'Linux B')]
    const targets = buildSessionsHostTargets({
      hosts,
      hostStates: { 'mac-a': 'connected', 'linux-b': 'connected' },
      directInstallationIds: (hostId) => (hostId === 'linux-b' ? ['inst-linux-b'] : []),
      relayedPicks: [
        // Same installationId as directly paired linux-b: must be skipped.
        makeRelayedPick('mac-a', 'runtime:ssh-b', 'Linux B Relay', {
          installationId: 'inst-linux-b'
        }),
        makeRelayedPick('mac-a', 'runtime:wsl', 'WSL Ubuntu', {
          installationId: 'inst-wsl'
        }),
        // Duplicate relay via linux-b with same installationId: skipped.
        makeRelayedPick('linux-b', 'runtime:wsl-dup', 'WSL Dup', {
          installationId: 'inst-wsl'
        })
      ],
      relayedHostsByDesktop: {
        'mac-a': [
          {
            hostId: 'runtime:offline-box',
            label: 'Offline Box',
            health: 'disconnected',
            relay: 'unavailable',
            installationId: 'inst-offline'
          }
        ]
      }
    })

    expect(targets.map((t) => [t.targetKey, t.label, t.status])).toEqual([
      ['mac-a\nlocal', 'Mac A', 'online'],
      ['linux-b\nlocal', 'Linux B', 'online'],
      ['mac-a\nruntime:wsl', 'WSL Ubuntu', 'online'],
      ['mac-a\nruntime:offline-box', 'Offline Box', 'offline']
    ])
  })
})

describe('buildAggregatedProjectsModel', () => {
  it('merges same Git remote across direct and relayed hosts even with differing displayNames', () => {
    const hosts = [makeHost('mac', 'Mac'), makeHost('win', 'Windows')]
    const model = buildAggregatedProjectsModel({
      hosts,
      hostStates: { mac: 'connected', win: 'connected' },
      relayedPicks: [makeRelayedPick('win', 'runtime:wsl', 'WSL')],
      worktreeInfo: {
        mac: {
          hostId: 'mac',
          totalWorktrees: 1,
          activeCount: 1,
          rows: [
            makeWorktree({
              worktreeId: 'r1::/mac/orca',
              repoId: 'r1',
              repo: 'orca',
              isMainWorktree: true,
              lastActivityAt: NOW - 5_000
            })
          ]
        },
        win: {
          hostId: 'win',
          totalWorktrees: 0,
          activeCount: 0,
          rows: [],
          relayedRows: {
            'runtime:wsl': [
              makeWorktree({
                worktreeId: 'r9::/wsl/orca-fork',
                repoId: 'r9',
                repo: 'orca-work',
                branch: 'feat/x',
                displayName: 'feat/x',
                lastActivityAt: NOW - 1_000
              })
            ]
          }
        }
      },
      repoCatalogsByTarget: {
        [makeSessionsHostTargetKey('mac', 'local')]: {
          repos: [
            makeCatalogRepo({
              id: 'r1',
              displayName: 'Orca',
              upstream: { owner: 'stablyai', repo: 'orca' }
            })
          ]
        },
        [makeSessionsHostTargetKey('win', 'runtime:wsl')]: {
          repos: [
            makeCatalogRepo({
              id: 'r9',
              displayName: 'orca-work',
              gitRemoteIdentity: {
                canonicalKey: 'github.com/stablyai/orca',
                remoteName: 'origin',
                remoteUrl: 'git@github.com:stablyai/orca.git'
              }
            })
          ]
        }
      },
      botRows: [],
      now: NOW
    })

    expect(model.groups).toHaveLength(1)
    expect(model.groups[0]?.title).toBe('Orca')
    expect(model.groups[0]?.instances).toHaveLength(2)
    expect(model.groups[0]?.worktrees).toHaveLength(2)
  })

  it('merges remote-less same-name repos and merges into a single unambiguous strong-remote match', () => {
    const hosts = [makeHost('mac', 'Mac'), makeHost('linux', 'Linux'), makeHost('box', 'Box')]
    const model = buildAggregatedProjectsModel({
      hosts,
      hostStates: { mac: 'connected', linux: 'connected', box: 'disconnected' },
      relayedPicks: [],
      worktreeInfo: {
        mac: { hostId: 'mac', totalWorktrees: 0, activeCount: 0, rows: [] },
        linux: { hostId: 'linux', totalWorktrees: 0, activeCount: 0, rows: [] },
        box: {
          hostId: 'box',
          totalWorktrees: 1,
          activeCount: 0,
          // Offline host has only cached worktree.ps rows (no repo.list yet).
          rows: [
            makeWorktree({
              worktreeId: 'rx::/box/acme',
              repoId: 'rx',
              repo: 'acme',
              isMainWorktree: true
            })
          ]
        }
      },
      repoCatalogsByTarget: {
        [makeSessionsHostTargetKey('mac', 'local')]: {
          repos: [
            makeCatalogRepo({
              id: 'r-mac',
              displayName: 'Acme',
              upstream: { owner: 'org', repo: 'acme' }
            }),
            makeCatalogRepo({
              id: 'r-local-1',
              displayName: 'Scratch'
            })
          ]
        },
        [makeSessionsHostTargetKey('linux', 'local')]: {
          repos: [
            makeCatalogRepo({
              id: 'r-linux-2',
              displayName: 'scratch'
            })
          ]
        }
      },
      botRows: [],
      now: NOW
    })

    const acme = model.groups.find((g) => g.title === 'Acme')
    const scratch = model.groups.find((g) => g.title.toLowerCase() === 'scratch')
    expect(acme?.instances.map((i) => i.pairedHostId)).toEqual(['mac', 'box'])
    expect(scratch?.instances.map((i) => i.pairedHostId)).toEqual(['mac', 'linux'])
  })

  it('keeps same-named repos with different remotes in separate groups with disambiguators', () => {
    const hosts = [makeHost('h1', 'Host 1'), makeHost('h2', 'Host 2')]
    const model = buildAggregatedProjectsModel({
      hosts,
      hostStates: { h1: 'connected', h2: 'connected' },
      relayedPicks: [],
      worktreeInfo: {
        h1: { hostId: 'h1', totalWorktrees: 0, activeCount: 0, rows: [] },
        h2: { hostId: 'h2', totalWorktrees: 0, activeCount: 0, rows: [] }
      },
      repoCatalogsByTarget: {
        [makeSessionsHostTargetKey('h1', 'local')]: {
          repos: [
            makeCatalogRepo({
              id: 'r1',
              displayName: 'utils',
              upstream: { owner: 'alice', repo: 'utils' }
            })
          ]
        },
        [makeSessionsHostTargetKey('h2', 'local')]: {
          repos: [
            makeCatalogRepo({
              id: 'r2',
              displayName: 'utils',
              upstream: { owner: 'bob', repo: 'utils' }
            })
          ]
        }
      },
      botRows: [],
      now: NOW
    })

    expect(model.groups).toHaveLength(2)
    expect(model.groups.map((g) => g.disambiguator).sort()).toEqual(['alice/utils', 'bob/utils'])
  })

  it('addresses two same-name repos at different paths on the same host without key collision', () => {
    const hosts = [makeHost('mac-mini', 'mac-mini')]
    const model = buildAggregatedProjectsModel({
      hosts,
      hostStates: { 'mac-mini': 'connected' },
      relayedPicks: [],
      worktreeInfo: {
        'mac-mini': {
          hostId: 'mac-mini',
          totalWorktrees: 2,
          activeCount: 0,
          rows: [
            makeWorktree({
              worktreeId: 'repo-a::/work/a/demo',
              repoId: 'repo-a',
              repo: 'demo',
              path: '/work/a/demo',
              isMainWorktree: true
            }),
            makeWorktree({
              worktreeId: 'repo-b::/work/b/demo',
              repoId: 'repo-b',
              repo: 'demo',
              path: '/work/b/demo',
              isMainWorktree: true
            })
          ]
        }
      },
      repoCatalogsByTarget: {
        [makeSessionsHostTargetKey('mac-mini', 'local')]: {
          repos: [
            makeCatalogRepo({ id: 'repo-a', displayName: 'demo', path: '/work/a/demo' }),
            makeCatalogRepo({ id: 'repo-b', displayName: 'demo', path: '/work/b/demo' })
          ]
        }
      },
      botRows: [],
      now: NOW
    })

    expect(model.groups).toHaveLength(1)
    const group = model.groups[0]!
    expect(group.hasDuplicatePathsOnSameHost).toBe(true)
    expect(group.instances.map((i) => [i.repoId, i.pathTail])).toEqual([
      ['repo-a', 'a/demo'],
      ['repo-b', 'b/demo']
    ])
    expect(new Set(group.worktrees.map((w) => w.itemKey)).size).toBe(2)
    expect(group.worktrees.map((w) => w.pathTail)).toEqual(['a/demo', 'b/demo'])
  })

  it('isolates Folder namespace from Git repos with the same name', () => {
    const hosts = [makeHost('mac', 'Mac'), makeHost('pc', 'PC')]
    const model = buildAggregatedProjectsModel({
      hosts,
      hostStates: { mac: 'connected', pc: 'connected' },
      relayedPicks: [],
      worktreeInfo: {
        mac: {
          hostId: 'mac',
          totalWorktrees: 1,
          activeCount: 0,
          rows: [
            makeWorktree({
              worktreeId: 'folder:fw-1',
              repoId: 'folder-workspace:pg-1',
              repo: 'Notes',
              workspaceKind: 'folder-workspace'
            })
          ]
        },
        pc: {
          hostId: 'pc',
          totalWorktrees: 1,
          activeCount: 0,
          rows: [
            makeWorktree({
              worktreeId: 'git-1::/pc/notes',
              repoId: 'git-1',
              repo: 'Notes',
              isMainWorktree: true
            })
          ]
        }
      },
      repoCatalogsByTarget: {
        [makeSessionsHostTargetKey('pc', 'local')]: {
          repos: [makeCatalogRepo({ id: 'git-1', displayName: 'Notes', kind: 'git' })]
        }
      },
      botRows: [],
      now: NOW
    })

    expect(model.groups).toHaveLength(2)
    expect(model.groups.map((g) => g.kind).sort()).toEqual(['folder', 'git'])
    expect(model.groups.find((g) => g.kind === 'folder')?.disambiguator).toBe('Folder')
  })

  it('strictly excludes botHome, group homes, bot workers, archived rows, hidden repos, and relayed SSH repos', () => {
    const hosts = [makeHost('mac', 'Mac')]
    const groupRow = {
      kind: 'group' as const,
      key: 'g1',
      placeKey: 'mac\nlocal',
      computerKey: 'mac\nlocal',
      pairedHostId: 'mac',
      executionHost: 'local' as const,
      hostLabel: 'Mac',
      title: 'Team',
      preview: '',
      age: '',
      dot: null,
      needsYou: 0,
      unread: false,
      activityAt: 0,
      faces: [],
      group: {
        id: 'g1',
        name: 'Team',
        hostId: 'local',
        revision: 1,
        folder: '/bots/team',
        folderWorkspaceId: 'fw-group',
        createdAt: NOW,
        members: [],
        replyMode: { kind: 'mentions' }
      }
    } satisfies HomeBotRow

    const model = buildAggregatedProjectsModel({
      hosts,
      hostStates: { mac: 'connected' },
      relayedPicks: [makeRelayedPick('mac', 'runtime:wsl', 'WSL')],
      worktreeInfo: {
        mac: {
          hostId: 'mac',
          totalWorktrees: 5,
          activeCount: 0,
          rows: [
            makeWorktree({
              worktreeId: 'folder:bot-home-1',
              repoId: 'folder-workspace:bots',
              repo: 'Bots',
              workspaceKind: 'folder-workspace',
              botHome: true
            }),
            makeWorktree({
              worktreeId: 'folder:fw-group',
              repoId: 'folder-workspace:bots',
              repo: 'Bots',
              workspaceKind: 'folder-workspace'
            }),
            makeWorktree({
              worktreeId: 'r-app::/mac/app-bot-worker',
              repoId: 'r-app',
              repo: 'App',
              bot: 'bot-1'
            }),
            makeWorktree({
              worktreeId: 'r-app::/mac/app-archived',
              repoId: 'r-app',
              repo: 'App',
              isArchived: true
            }),
            makeWorktree({
              worktreeId: 'r-app::/mac/app',
              repoId: 'r-app',
              repo: 'App',
              isMainWorktree: true
            })
          ],
          relayedRows: {
            'runtime:wsl': [
              makeWorktree({
                worktreeId: 'r-wsl::/wsl/service',
                repoId: 'r-wsl',
                repo: 'service',
                isMainWorktree: true
              })
            ]
          }
        }
      },
      repoCatalogsByTarget: {
        [makeSessionsHostTargetKey('mac', 'local')]: {
          repos: [
            makeCatalogRepo({ id: 'r-app', displayName: 'App' }),
            makeCatalogRepo({ id: 'r-hidden', displayName: 'Secret', hiddenAt: 12345 })
          ]
        },
        [makeSessionsHostTargetKey('mac', 'runtime:wsl')]: {
          repos: [
            makeCatalogRepo({ id: 'r-wsl', displayName: 'service' }),
            makeCatalogRepo({
              id: 'r-ssh-residual',
              displayName: 'ResidualSSH',
              connectionId: 'ssh:box'
            })
          ]
        }
      },
      botRows: [groupRow],
      now: NOW
    })

    expect(model.groups.map((g) => g.title)).toEqual(['App', 'service'])
    const appGroup = model.groups.find((g) => g.title === 'App')!
    expect(appGroup.worktrees.map((w) => w.worktreeId)).toEqual(['r-app::/mac/app'])
  })

  it('sorts groups by needsYou -> active -> lastActivityAt -> non-empty -> alphabetical and applies default collapse policy', () => {
    const hosts = [makeHost('mac', 'Mac')]
    const repos: HostRepoCatalogRow[] = [
      makeCatalogRepo({ id: 'r-empty-b', displayName: 'Beta' }),
      makeCatalogRepo({ id: 'r-empty-a', displayName: 'Alpha' }),
      makeCatalogRepo({ id: 'r-recent-1', displayName: 'Recent1' }),
      makeCatalogRepo({ id: 'r-recent-2', displayName: 'Recent2' }),
      makeCatalogRepo({ id: 'r-recent-3', displayName: 'Recent3' }),
      makeCatalogRepo({ id: 'r-unread', displayName: 'UnreadProj' }),
      makeCatalogRepo({ id: 'r-needs', displayName: 'NeedsYouProj' })
    ]
    const rows: Worktree[] = [
      makeWorktree({
        worktreeId: 'r-recent-1::/r1',
        repoId: 'r-recent-1',
        repo: 'Recent1',
        lastActivityAt: NOW - 1_000
      }),
      makeWorktree({
        worktreeId: 'r-recent-2::/r2',
        repoId: 'r-recent-2',
        repo: 'Recent2',
        lastActivityAt: NOW - 2_000
      }),
      makeWorktree({
        worktreeId: 'r-recent-3::/r3',
        repoId: 'r-recent-3',
        repo: 'Recent3',
        lastActivityAt: NOW - 3_000
      }),
      makeWorktree({
        worktreeId: 'r-unread::/ru',
        repoId: 'r-unread',
        repo: 'UnreadProj',
        unread: true,
        lastActivityAt: NOW - 10_000
      }),
      makeWorktree({
        worktreeId: 'r-needs::/rn',
        repoId: 'r-needs',
        repo: 'NeedsYouProj',
        status: 'permission',
        lastActivityAt: NOW - 50_000
      })
    ]

    const model = buildAggregatedProjectsModel({
      hosts,
      hostStates: { mac: 'connected' },
      relayedPicks: [],
      worktreeInfo: {
        mac: { hostId: 'mac', totalWorktrees: rows.length, activeCount: 1, rows }
      },
      repoCatalogsByTarget: {
        [makeSessionsHostTargetKey('mac', 'local')]: { repos }
      },
      botRows: [],
      now: NOW
    })

    expect(model.groups.map((g) => g.title)).toEqual([
      'NeedsYouProj',
      'Recent1',
      'Recent2',
      'Recent3',
      'UnreadProj',
      'Alpha',
      'Beta'
    ])

    const defaultCollapsed = computeDefaultCollapsedProjectKeys(model.groups)
    expect(defaultCollapsed.has('gitname:needsyouproj')).toBe(false)
    expect(defaultCollapsed.has('gitname:recent1')).toBe(false)
    expect(defaultCollapsed.has('gitname:recent2')).toBe(false)
    expect(defaultCollapsed.has('gitname:recent3')).toBe(false)
    expect(defaultCollapsed.has('gitname:unreadproj')).toBe(false)
    expect(defaultCollapsed.has('gitname:alpha')).toBe(true)
    expect(defaultCollapsed.has('gitname:beta')).toBe(true)

    expect(
      resolveProjectCollapsed('gitname:alpha', { 'gitname:alpha': false }, defaultCollapsed)
    ).toBe(false)
    expect(filterAggregatedProjectGroups(model.groups, null, 'Alpha')).toHaveLength(1)
  })
})

describe('resolveMainWorktreeForRepo', () => {
  it('resolves via Priority 1 (isMainWorktree), Priority 2 (path equality), Priority 3 (getRepoMainWorktreeId), and detects archived main worktree', () => {
    const baseInstance = {
      repoId: 'r1',
      repoName: 'Orca',
      repoPath: '/Users/dev/orca',
      kind: 'git' as const
    }

    // Priority 1: isMainWorktree flag
    expect(
      resolveMainWorktreeForRepo(baseInstance, [
        makeWorktree({ worktreeId: 'r1::/other', repoId: 'r1', isMainWorktree: false }),
        makeWorktree({
          worktreeId: 'r1::/Users/dev/orca',
          repoId: 'r1',
          displayName: 'orca-main',
          isMainWorktree: true
        })
      ])
    ).toMatchObject({
      kind: 'available',
      worktreeId: 'r1::/Users/dev/orca',
      displayName: 'orca-main'
    })

    // Priority 2: normalized path equality fallback
    expect(
      resolveMainWorktreeForRepo(baseInstance, [
        makeWorktree({
          worktreeId: 'r1::/Users/dev/orca',
          repoId: 'r1',
          path: '/Users/dev/orca/',
          displayName: 'main'
        })
      ])
    ).toMatchObject({
      kind: 'available',
      worktreeId: 'r1::/Users/dev/orca'
    })

    // Priority 3: getRepoMainWorktreeId fallback when snapshot has no main row
    expect(resolveMainWorktreeForRepo(baseInstance, [])).toMatchObject({
      kind: 'available',
      worktreeId: 'r1::/Users/dev/orca',
      existingRow: null
    })

    // Archived main worktree disables Option A
    expect(
      resolveMainWorktreeForRepo(baseInstance, [
        makeWorktree({
          worktreeId: 'r1::/Users/dev/orca',
          repoId: 'r1',
          isMainWorktree: true,
          isArchived: true
        })
      ])
    ).toEqual({ kind: 'unavailable', reason: 'archived' })

    // Folder workspace resolution
    expect(
      resolveMainWorktreeForRepo(
        {
          repoId: 'folder-workspace:pg-1',
          repoName: 'Docs',
          repoPath: '',
          kind: 'folder'
        },
        [
          makeWorktree({
            worktreeId: 'folder:f-1',
            repoId: 'folder-workspace:pg-1',
            displayName: 'Docs Folder',
            workspaceKind: 'folder-workspace'
          })
        ]
      )
    ).toMatchObject({
      kind: 'available',
      worktreeId: 'folder:f-1',
      isFolder: true
    })
  })
})
