import { describe, expect, it } from 'vitest'
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { hostAgents } from '../agents/agent-list-rows'
import {
  homeRelayedHosts,
  listRelayedHostsByDesktop,
  pickHomeRelayedHosts,
  withRelayedHostAgents,
  type HomeRelayedDesktopRead
} from './home-wsl-host-agents'

const wslHost: MobileRelayHost = {
  hostId: 'runtime:wsl',
  label: 'Ubuntu',
  health: 'available',
  relay: 'ready',
  rowChanges: true,
  installationId: 'install-wsl',
  wsl: { distro: 'Ubuntu' }
}

const sshLinuxHost: MobileRelayHost = {
  hostId: 'runtime:linux-dev',
  label: 'Linux-Dev',
  health: 'available',
  relay: 'ready',
  rowChanges: true,
  installationId: 'install-linux',
  managedOverSsh: true
}

const olderRelayedHost: MobileRelayHost = {
  hostId: 'runtime:legacy-orcad',
  label: 'Legacy-Orcad',
  health: 'available',
  relay: 'ready',
  installationId: 'install-legacy'
}

const offlineRelayedHost: MobileRelayHost = {
  hostId: 'runtime:offline-box',
  label: 'Offline-Box',
  health: 'disconnected',
  relay: 'unavailable',
  installationId: 'install-offline'
}

const agent: RuntimeWorktreeAgentRow = {
  paneKey: 'pane-1',
  parentPaneKey: null,
  state: 'working',
  agentType: 'claude',
  prompt: 'p',
  taskTitle: null,
  displayName: null,
  lastAssistantMessage: null,
  toolName: null,
  toolInput: null,
  interrupted: false,
  stateStartedAt: 1,
  updatedAt: 1,
  activity: {
    listed: true,
    status: 'working',
    unread: true,
    clearable: true,
    sortAt: 1,
    title: 'p'
  }
}

const row = (hostId: string, worktreeId: string) =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields Home's projection reads.
  ({
    hostId,
    worktreeId,
    repoId: 'r',
    displayName: worktreeId,
    repo: 'r',
    branch: 'b',
    agents: [agent]
  }) as unknown as Worktree

const desktop = (agents: HostWorktreeInfo['agents']): HostWorktreeInfo => ({
  hostId: 'desk',
  totalWorktrees: 1,
  activeCount: 1,
  agents
})

const desktopRead = (
  hosts: readonly MobileRelayHost[],
  opts: { supportsDeltas?: boolean; supportsRowChanges?: boolean } = {}
): HomeRelayedDesktopRead => ({
  allHosts: hosts,
  readyHosts: homeRelayedHosts(hosts),
  supportsDeltas: opts.supportsDeltas ?? true,
  supportsRowChanges: opts.supportsRowChanges ?? true
})

describe('Home relayed host agents', () => {
  it('aggregates all available & ready relayed sub-hosts including non-WSL SSH/remote orcad and legacy hosts', () => {
    const ready = homeRelayedHosts([wslHost, sshLinuxHost, olderRelayedHost, offlineRelayedHost])
    expect(ready).toEqual([wslHost, sshLinuxHost, olderRelayedHost])
  })

  it('deduplicates a relayed sub-host across two desktops and skips directly paired installations', () => {
    const picks = pickHomeRelayedHosts(
      ['desk-a', 'desk-b'],
      {
        'desk-a': desktopRead([wslHost, sshLinuxHost]),
        'desk-b': desktopRead([wslHost, sshLinuxHost, olderRelayedHost])
      },
      () => new Set(['install-linux'])
    )
    expect(picks).toEqual([
      { desktopHostId: 'desk-a', host: wslHost, supportsDeltas: true, supportsRowChanges: true },
      {
        desktopHostId: 'desk-b',
        host: olderRelayedHost,
        supportsDeltas: true,
        supportsRowChanges: true
      }
    ])
  })

  it('lists offline and online non-directly-paired relayed sub-hosts per desktop for Servers tab', () => {
    const listed = listRelayedHostsByDesktop(
      ['desk-a'],
      { 'desk-a': desktopRead([sshLinuxHost, offlineRelayedHost, wslHost]) },
      () => new Set(['install-wsl'])
    )
    expect(listed).toEqual({
      'desk-a': [sshLinuxHost, offlineRelayedHost]
    })
  })

  it('merges non-WSL and WSL relayed sub-host agents beside the desktop’s own agents with distinct keys', () => {
    const own = withRelayedHostAgents({ desk: desktop([]) }, [], [])
    expect(withRelayedHostAgents(own, [], [])).toBe(own)

    const info = withRelayedHostAgents(
      {
        desk: desktop([
          { worktreeId: 'mine', workspaceName: 'mine', repo: 'r', branch: 'b', agent }
        ])
      },
      [
        { desktopHostId: 'desk', host: wslHost, supportsDeltas: true, supportsRowChanges: true },
        {
          desktopHostId: 'desk',
          host: sshLinuxHost,
          supportsDeltas: true,
          supportsRowChanges: true
        }
      ],
      [[row('runtime:wsl', 'wsl-wt')], [row('runtime:linux-dev', 'linux-wt')]]
    )
    const rows = hostAgents(
      { hosts: [{ id: 'desk' }], hostStates: { desk: 'connected' }, worktreeInfo: info, now: 0 },
      'desk'
    ).roots
    expect(rows.map((r) => [r.key, r.entry.executionHost?.label])).toEqual([
      ['desk:pane-1', undefined],
      ['desk:runtime:wsl:pane-1', 'Ubuntu'],
      ['desk:runtime:linux-dev:pane-1', 'Linux-Dev']
    ])
  })
})
