// Per-client session.tabs.subscribeAll feed with tabsDelta decoding and automatic session.tabs.listAll fallback.
import { createSessionTabsTabDeltaDecoder } from '../../../../src/shared/remote-runtime/session-graph/session-tabs-tab-delta'
import { hostConnectionEpoch } from '../../query/host-status-query'
import { isMobileMethodUnavailableError } from '../../transport/rpc/mobile-method-unavailable'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import {
  isWireRecord,
  parseWorktreeTabsSnapshot,
  readTabsStreamRefusal,
  sessionTabsListAllRead,
  type HomeSessionWorktreeTabsSnapshot
} from './home-session-tabs-wire'

export {
  readHomeTargetCapabilities,
  readHomeTargetLineage,
  readRelayedChildWorktrees,
  selectHomeSessionTargets,
  type HomeTargetLineageSnapshot,
  type PairedHomeHostInput
} from './home-session-targets'
export {
  sessionTabsListAllRead,
  type HomeSessionWorktreeTabsSnapshot
} from './home-session-tabs-wire'

export type HomeSessionTabsFeedSnapshot = Readonly<{
  snapshotsByWorktree: ReadonlyMap<string, HomeSessionWorktreeTabsSnapshot>
  ready: boolean
  authoritative: boolean
  unavailable: boolean
  connectionEpoch: string | null
}>

export type HomeSessionTabsFeed = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => HomeSessionTabsFeedSnapshot
  refresh: () => Promise<void>
}

const tabsFeeds = new WeakMap<RpcClient, HomeSessionTabsFeed>()

function createHomeSessionTabsFeed(client: RpcClient): HomeSessionTabsFeed {
  let state: HomeSessionTabsFeedSnapshot = {
    snapshotsByWorktree: new Map(),
    ready: false,
    authoritative: false,
    unavailable: false,
    connectionEpoch: null
  }
  let stream: 'closed' | 'open' | 'unavailable' = 'closed'
  let listAllUnavailable = false
  let listAllInFlight: Promise<void> | null = null
  let releaseStream: () => void = () => {}
  let generation = 0
  const listeners = new Set<() => void>()

  const publish = (next: HomeSessionTabsFeedSnapshot): void => {
    state = next
    for (const listener of listeners) {
      listener()
    }
  }

  const release = (): void => {
    const pending = releaseStream
    releaseStream = () => {}
    pending()
  }

  const loadListAll = async (): Promise<void> => {
    if (listAllUnavailable || client.getState() !== 'connected') {
      return
    }
    if (listAllInFlight) {
      return listAllInFlight
    }
    const callGeneration = generation
    const epoch = hostConnectionEpoch(client)
    listAllInFlight = (async () => {
      try {
        const reply = await sessionTabsListAllRead.request(client, undefined, {
          failWhenDisconnected: true
        })
        if (callGeneration !== generation || client.getState() !== 'connected') {
          return
        }
        if (!reply.ok) {
          if (isMobileMethodUnavailableError(reply.error?.code, reply.error?.message)) {
            listAllUnavailable = true
            publish({
              ...state,
              ready: false,
              unavailable: stream === 'unavailable',
              connectionEpoch: epoch
            })
          }
          return
        }
        const interpreted = sessionTabsListAllRead.interpret(reply)
        if (!interpreted.accepted) {
          return
        }
        const nextMap = new Map<string, HomeSessionWorktreeTabsSnapshot>()
        for (const rawSnap of interpreted.value.snapshots) {
          const parsed = parseWorktreeTabsSnapshot(rawSnap)
          if (parsed) {
            nextMap.set(parsed.worktree, parsed)
          }
        }
        publish({
          snapshotsByWorktree: nextMap,
          ready: true,
          authoritative: interpreted.value.authoritative === true,
          unavailable: false,
          connectionEpoch: epoch
        })
      } catch {
        // Transport errors wait for reconnect or manual refresh.
      } finally {
        listAllInFlight = null
      }
    })()
    return listAllInFlight
  }

  const openStream = (): void => {
    if (listeners.size === 0 || client.getState() !== 'connected') {
      return
    }
    if (stream === 'unavailable') {
      void loadListAll()
      return
    }
    if (stream === 'open') {
      return
    }
    const streamGeneration = generation
    const deltaDecoder = createSessionTabsTabDeltaDecoder()
    stream = 'open'
    // Unfiltered subscribeAll: never pass { scope: 'agent-sessions' } so terminal agent sessions stay visible too.
    const dispose = client.subscribe('session.tabs.subscribeAll', {}, (rawFrame: unknown) => {
      if (streamGeneration !== generation) {
        return
      }
      const refusal = readTabsStreamRefusal(rawFrame)
      if (refusal) {
        release()
        if (isMobileMethodUnavailableError(refusal.code, refusal.message)) {
          stream = 'unavailable'
          void loadListAll()
        } else {
          stream = 'closed'
        }
        return
      }
      if (!isWireRecord(rawFrame) || typeof rawFrame.type !== 'string') {
        return
      }
      if (rawFrame.type === 'end') {
        release()
        stream = 'closed'
        return
      }
      const decoded = deltaDecoder.decode(rawFrame)
      if (!decoded.ok || !isWireRecord(decoded.result)) {
        release()
        stream = 'closed'
        void loadListAll()
        openStream()
        return
      }
      const frame = decoded.result
      const epoch = hostConnectionEpoch(client)
      if (frame.type === 'snapshots' && Array.isArray(frame.snapshots)) {
        const nextMap = new Map<string, HomeSessionWorktreeTabsSnapshot>()
        for (const rawSnap of frame.snapshots) {
          const parsed = parseWorktreeTabsSnapshot(rawSnap)
          if (parsed) {
            nextMap.set(parsed.worktree, parsed)
          }
        }
        publish({
          snapshotsByWorktree: nextMap,
          ready: true,
          authoritative: frame.authoritative === true,
          unavailable: false,
          connectionEpoch: epoch
        })
        return
      }
      if (frame.type === 'updated' && typeof frame.worktree === 'string') {
        const nextMap = new Map(state.snapshotsByWorktree)
        if (frame.removed === true) {
          nextMap.delete(frame.worktree)
        } else {
          const parsed = parseWorktreeTabsSnapshot(frame)
          if (!parsed) {
            return
          }
          nextMap.set(parsed.worktree, parsed)
        }
        publish({
          snapshotsByWorktree: nextMap,
          ready: true,
          authoritative: state.authoritative,
          unavailable: false,
          connectionEpoch: epoch
        })
      }
    })
    if (stream === 'open' && streamGeneration === generation) {
      releaseStream = dispose
    } else {
      dispose()
    }
  }

  client.onStateChange((nextState) => {
    if (nextState === 'connected') {
      openStream()
      return
    }
    generation += 1
    release()
    stream = 'closed'
    listAllUnavailable = false
    listAllInFlight = null
    if (state.ready || state.unavailable || state.connectionEpoch !== null) {
      publish({ ...state, ready: false, unavailable: false, connectionEpoch: null })
    }
  })

  return {
    subscribe: (listener) => {
      listeners.add(listener)
      openStream()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          generation += 1
          release()
          stream = 'closed'
        }
      }
    },
    getSnapshot: () => state,
    refresh: async () => {
      if (client.getState() !== 'connected') {
        return
      }
      if (stream === 'closed') {
        openStream()
      }
      await loadListAll()
    }
  }
}

export function homeSessionTabsFeed(client: RpcClient): HomeSessionTabsFeed {
  let feed = tabsFeeds.get(client)
  if (!feed) {
    feed = createHomeSessionTabsFeed(client)
    tabsFeeds.set(client, feed)
  }
  return feed
}
