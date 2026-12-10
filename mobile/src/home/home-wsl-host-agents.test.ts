import { describe, expect, it } from 'vitest'
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../src/shared/bots/bot-sidebar-view'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { Worktree } from '../worktree/workspace-list/workspace-list-types'
import { hostAgents } from '../agents/agent-list-rows'
import { buildActivityBotIndex } from '../activity/activity-bot-index'
import { buildHostCommandRows } from '../activity/activity-row-builder'
import { phoneBotSchema } from '../bots/host-bots-operations'
import {
  homeRelayedHosts,
  listRelayedHostsByDesktop,
  pickHomeRelayedHosts,
  withRelayedHostAgents,
  withRelayedHostBotAttribution,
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

  it('attaches relayed sub-host Bot avatars and lineage from useHomeBots botIndex via withRelayedHostBotAttribution', () => {
    const relayedBot = phoneBotSchema.parse({
      id: 'relayed-bot-1',
      name: 'RelayedAtlas',
      folder: 'relayedatlas',
      avatar: 'mascot:R1',
      avatarColor: '#16a34a',
      avatarOutfit: 'explorer',
      paused: false,
      folderWorkspaceId: 'fw-relayed',
      chatSessionId: 'relayed-home-chat',
      agent: 'claude',
      launch: {},
      notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
      members: [],
      slack: null,
      linear: null,
      github: null,
      google: false,
      lookAround: null,
      tidyUp: null,
      itemsStale: null,
      cancelledWaits: [],
      offerAnswers: {},
      acceptedOffers: {},
      shareViewer: null,
      sharedFrom: null
    })

    const botIndex = buildActivityBotIndex([
      {
        key: 'desk\nruntime:linux-dev',
        pairedHostId: 'desk',
        executionHost: 'runtime:linux-dev',
        installationId: 'install-linux',
        mode: 'live',
        readAt: 100,
        answer: {
          kind: 'bots',
          enabled: true,
          bots: [relayedBot],
          hideBotCreated: false,
          view: DEFAULT_BOT_SIDEBAR_VIEW,
          takesCreate: false,
          takesTemplates: false,
          waits: {},
          needsYou: {}
        }
      }
    ])

    const baseInfo = withRelayedHostAgents(
      { desk: desktop([]) },
      [
        {
          desktopHostId: 'desk',
          host: sshLinuxHost,
          supportsDeltas: true,
          supportsRowChanges: true
        }
      ],
      [[row('runtime:linux-dev', 'folder:fw-relayed')]]
    )

    const attributed = withRelayedHostBotAttribution(baseInfo, botIndex)
    const built = buildHostCommandRows(
      {
        hosts: [
          {
            id: 'desk',
            name: 'Desk',
            endpoint: 'https://example.invalid',
            deviceToken: 'tok',
            publicKeyB64: 'pub',
            lastConnected: 100
          }
        ],
        hostStates: { desk: 'connected' },
        worktreeInfo: attributed,
        now: 10,
        marks: {},
        statusByRowKey: new Map(),
        lastMessageCache: new Map(),
        botIndex
      },
      'desk'
    )
    const relayedRow = built.roots.find((item) => item.key === 'desk:runtime:linux-dev:pane-1')
    expect(relayedRow?.bot).toEqual({
      id: 'relayed-bot-1',
      name: 'RelayedAtlas',
      avatar: 'mascot:R1',
      avatarColor: '#16a34a',
      avatarOutfit: 'explorer'
    })
    expect(relayedRow?.botRole).toBe('home')
    expect(relayedRow?.canCloseTab).toBe(false)
  })

  it('distinguishes empty live relayed catalog ([]) from unready/failed/offline relayed reads (undefined)', () => {
    const picks = [
      { desktopHostId: 'desk', host: wslHost, supportsDeltas: true, supportsRowChanges: true },
      {
        desktopHostId: 'desk',
        host: sshLinuxHost,
        supportsDeltas: true,
        supportsRowChanges: true
      }
    ]

    // 1. Live desktop + empty array [] on WSL vs undefined on Linux -> [] is preserved while undefined stays absent
    const emptyVsUnloaded = withRelayedHostAgents(
      { desk: desktop([]) },
      picks,
      [[], undefined],
      undefined,
      [true, false]
    )
    expect(emptyVsUnloaded.desk?.relayedRows).toEqual({ 'runtime:wsl': [] })
    expect(emptyVsUnloaded.desk?.relayedRows?.['runtime:linux-dev']).toBeUndefined()

    // 2. Live desktop + failed row catalog (catalogAvailable = false) omits relayedRows even when stale rows exist
    const failedRead = withRelayedHostAgents(
      { desk: desktop([]) },
      picks,
      [[row('runtime:wsl', 'stale-wt')], []],
      undefined,
      [false, false]
    )
    expect(failedRead.desk?.relayedRows).toBeUndefined()

    // 3. Offline desktop (agents === undefined) or catalogUnavailable omits relayedRows
    const offlineDesk = withRelayedHostAgents(
      { desk: { hostId: 'desk', totalWorktrees: 0, activeCount: 0 } },
      picks,
      [[], [row('runtime:linux-dev', 'linux-wt')]]
    )
    expect(offlineDesk.desk?.relayedRows).toBeUndefined()

    const unavailableDesk = withRelayedHostAgents(
      {
        desk: {
          hostId: 'desk',
          totalWorktrees: 0,
          activeCount: 0,
          agents: [],
          catalogUnavailable: true
        }
      },
      picks,
      [[], []]
    )
    expect(unavailableDesk.desk?.relayedRows).toBeUndefined()
  })
})
