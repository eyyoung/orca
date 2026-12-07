// Home reads all ready relayed sub-hosts' agents (WSL, SSH, remote orcad), preferring event-driven
// row deltas and degrading gracefully when an older host lacks rowChanges or deltas.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import {
  MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY
} from '../../../src/shared/remote-runtime/relay/mobile-desktop-relay-contract'
import type { MobileRelayHost } from '../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import type { HostSignalEvent } from '../query/host-query'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'

const status = vi.hoisted((): { capabilities: string[] } => ({ capabilities: [] }))
const readHosts = vi.hoisted(() => vi.fn<() => Promise<MobileRelayHost[] | null>>(async () => []))

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, AppState: {} }))
vi.mock('../query/host-status-query', () => ({
  readHostStatusReply: async () => ({}),
  decodeHostStatusReply: () => ({ status: { capabilities: status.capabilities } })
}))
vi.mock('../worktree/execution-hosts/relay-hosts-feed', () => ({
  relayHostsFeed: () => ({ read: readHosts })
}))

const { homeRelayedHostRowsQuery, homeRelayedHostsQuery } = await import('./home-wsl-host-queries')
const { hostObserverOptions } = await import('../query/host-query')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fetch hands the client only to the mocked status and host reads.
const client = {} as RpcClient
const read = { live: false, previousFromStore: false, hostId: 'desk-a' }
const host = (
  hostId: `runtime:${string}`,
  extra: Partial<MobileRelayHost> = {}
): MobileRelayHost => ({
  hostId,
  label: hostId,
  health: 'available',
  relay: 'ready',
  rowChanges: true,
  ...extra
})
const fullRelayCapabilities = [
  MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY
]

describe('Home relayed host reads', () => {
  beforeEach(() => {
    readHosts.mockClear()
  })

  it('routes relayHostRowsChanged signals only to the matching execution host', () => {
    const signal = homeRelayedHostRowsQuery.signal
    const notice: HostSignalEvent = { type: 'relayHostRowsChanged', hostId: 'runtime:linux-dev' }
    expect(homeRelayedHostRowsQuery).not.toHaveProperty('refetchInterval')
    expect(homeRelayedHostsQuery).not.toHaveProperty('refetchInterval')
    expect(signal?.matches?.(notice, { exec: 'runtime:linux-dev' })).toBe(true)
    expect(signal?.matches?.(notice, { exec: 'runtime:other' })).toBe(false)
    expect(signal?.events).not.toContain('relayHostsChanged')
  })

  it('skips relay hosts read when the desktop lacks MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY', async () => {
    status.capabilities = []
    expect(
      await homeRelayedHostsQuery.fetch(client, { exec: 'local' }, {}, undefined, read)
    ).toEqual({
      allHosts: [],
      readyHosts: [],
      supportsDeltas: false,
      supportsRowChanges: false
    })
    expect(readHosts).not.toHaveBeenCalled()
  })

  it('lists all available & ready relayed sub-hosts (WSL, SSH/remote, legacy without rowChanges)', async () => {
    status.capabilities = fullRelayCapabilities
    const wsl = host('runtime:wsl', { wsl: { distro: 'Ubuntu' } })
    const ssh = host('runtime:linux-dev', { managedOverSsh: true })
    const legacy = host('runtime:legacy', { rowChanges: undefined })
    const stopped = host('runtime:stopped', { health: 'disconnected' })
    const notReady = host('runtime:updating', { relay: 'update-needed' })
    readHosts.mockResolvedValueOnce([wsl, ssh, legacy, stopped, notReady])

    const result = await homeRelayedHostsQuery.fetch(client, { exec: 'local' }, {}, undefined, read)
    expect(result).toEqual({
      allHosts: [wsl, ssh, legacy, stopped, notReady],
      readyHosts: [wsl, ssh, legacy],
      supportsDeltas: true,
      supportsRowChanges: true
    })
  })

  it('reports capability flags when desktop lacks rowChanges or deltas for fallback polling', async () => {
    status.capabilities = [MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY]
    const ssh = host('runtime:linux-dev', { rowChanges: undefined })
    readHosts.mockResolvedValueOnce([ssh])

    const result = await homeRelayedHostsQuery.fetch(client, { exec: 'local' }, {}, undefined, read)
    expect(result).toEqual({
      allHosts: [ssh],
      readyHosts: [ssh],
      supportsDeltas: false,
      supportsRowChanges: false
    })
  })

  it('reads a host’s rows again on focus only when a notice marked them stale meanwhile', async () => {
    const sendRequest = vi.fn(async (_method: string, params?: Record<string, unknown>) => ({
      ok: true,
      result: {
        snapshotId: `snap-${String(params?.afterSnapshotId ?? 0)}`,
        worktrees: [{ hostId: 'runtime:linux-dev', worktreeId: 'wt', repoId: 'r' }]
      }
    }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rows read only sends requests on its client.
    const rowsClient = { sendRequest, getState: () => 'connected' } as unknown as RpcClient
    const queryClient = new QueryClient()
    queryClient.mount()
    const options = hostObserverOptions(
      homeRelayedHostRowsQuery,
      rowsClient,
      'desk-a',
      { exec: 'runtime:linux-dev' },
      { deltas: true }
    )
    const observer = new QueryObserver(queryClient, options)
    const stop = observer.subscribe(() => {})
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toHaveLength(1))
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 60_000)
    expect(observer.shouldFetchOnWindowFocus()).toBe(false)
    await queryClient.invalidateQueries({ queryKey: options.queryKey, refetchType: 'none' })
    expect(observer.shouldFetchOnWindowFocus()).toBe(true)
    vi.useRealTimers()
    stop()
    queryClient.unmount()
    queryClient.clear()
  })

  it('keeps a failed rows read stale, with the last rows still shown, so it is read again', async () => {
    let fail = false
    const sendRequest = vi.fn(async () =>
      fail
        ? { ok: false, error: { code: 'remote_runtime_unavailable', message: 'down' } }
        : {
            ok: true,
            result: {
              snapshotId: 's1',
              worktrees: [{ hostId: 'runtime:wsl', worktreeId: 'wt', repoId: 'r' }]
            }
          }
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rows read only sends requests on its client.
    const rowsClient = { sendRequest, getState: () => 'connected' } as unknown as RpcClient
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const options = hostObserverOptions(
      homeRelayedHostRowsQuery,
      rowsClient,
      'desk-b',
      { exec: 'runtime:wsl' },
      { deltas: true }
    )
    const observer = new QueryObserver(queryClient, options)
    const stop = observer.subscribe(() => {})
    await vi.waitFor(() => expect(observer.getCurrentResult().data).toHaveLength(1))
    fail = true
    await observer.refetch()
    const result = observer.getCurrentResult()
    expect(result.isError).toBe(true)
    expect(result.data).toHaveLength(1)
    expect(observer.shouldFetchOnWindowFocus()).toBe(true)
    stop()
    queryClient.clear()
  })
})
