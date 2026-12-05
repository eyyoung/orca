// Live target discovery and 5-source subscriptions for mobile Global Sessions (capabilities, relay lists, tabs, status, worktrees, lineage).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { MobileRelayHost } from '../../../../src/shared/remote-runtime/relay/mobile-relay-hosts-contract'
import type { ConnectionState } from '../../transport/connection/connection-state'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { ServerRowSnapshots } from '../../worktree/execution-hosts/server-workspaces'
import type { Worktree } from '../../worktree/workspace-list/workspace-list-types'
import {
  readHomeTargetCapabilities,
  readHomeTargetLineage,
  selectHomeSessionTargets,
  type HomeTargetLineageSnapshot,
  type PairedHomeHostInput
} from './home-session-tabs-feed'
import {
  subscribePairedRelayLists,
  subscribeRelayedChildWorktrees,
  subscribeTargetSessionFeeds,
  type HostCapsInfo
} from './home-session-target-subscriptions'

export type { HostCapsInfo }
export type HomeSessionTargetFeeds = ReturnType<typeof useHomeSessionTargetFeeds>

function sameCapsInfo(a: HostCapsInfo | undefined, b: HostCapsInfo): boolean {
  return (
    a !== undefined &&
    a.installationId === b.installationId &&
    a.capabilities.length === b.capabilities.length &&
    a.capabilities.every((cap, index) => cap === b.capabilities[index])
  )
}

function worktreeIdsSignature(worktrees: readonly Worktree[]): string {
  return worktrees
    .map((row) => row.worktreeId)
    .sort()
    .join('\n')
}

export function useHomeSessionTargetFeeds(args: {
  hosts: readonly { id: string; name: string }[]
  homeHosts: readonly { hostId: string; client: RpcClient | null }[]
  hostStates: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  subscribed: boolean
}) {
  const { hosts, homeHosts, hostStates, worktreeInfo, subscribed } = args
  const [pairedCapsByHostId, setPairedCapsByHostId] = useState<ReadonlyMap<string, HostCapsInfo>>(
    () => new Map()
  )
  const [childCapsByTargetKey, setChildCapsByTargetKey] = useState<
    ReadonlyMap<string, HostCapsInfo>
  >(() => new Map())
  const [relayedHostsByPairedHostId, setRelayedHostsByPairedHostId] = useState<
    ReadonlyMap<string, readonly MobileRelayHost[]>
  >(() => new Map())
  const [relayedWorktreesByTargetKey, setRelayedWorktreesByTargetKey] = useState<
    ReadonlyMap<string, readonly Worktree[]>
  >(() => new Map())
  const [lineageByTargetKey, setLineageByTargetKey] = useState<
    ReadonlyMap<string, HomeTargetLineageSnapshot>
  >(() => new Map())
  const [feedDataVersion, setFeedDataVersion] = useState(0)

  const lineageSignatureByTargetRef = useRef(new Map<string, string>())
  const serverRowSnapshotsRef = useRef(new Map<string, ServerRowSnapshots>())

  const clientByHostId = useMemo(
    () => new Map(homeHosts.map((entry) => [entry.hostId, entry.client])),
    [homeHosts]
  )

  useEffect(() => {
    if (!subscribed) {
      return
    }
    let cancelled = false
    for (const host of hosts) {
      const client = clientByHostId.get(host.id) ?? null
      if (hostStates[host.id] !== 'connected' || !client) {
        continue
      }
      void readHomeTargetCapabilities(client).then((info) => {
        if (cancelled || !info) {
          return
        }
        setPairedCapsByHostId((previous) => {
          if (sameCapsInfo(previous.get(host.id), info)) {
            return previous
          }
          const next = new Map(previous)
          next.set(host.id, info)
          return next
        })
      })
    }
    return () => {
      cancelled = true
    }
  }, [subscribed, hosts, clientByHostId, hostStates])

  useEffect(() => {
    if (!subscribed) {
      return
    }
    return subscribePairedRelayLists(
      hosts,
      clientByHostId,
      hostStates,
      pairedCapsByHostId,
      (hostId, listed) => {
        setRelayedHostsByPairedHostId((previous) => {
          if (previous.get(hostId) === listed) {
            return previous
          }
          const next = new Map(previous)
          next.set(hostId, listed)
          return next
        })
      }
    )
  }, [subscribed, hosts, clientByHostId, hostStates, pairedCapsByHostId])

  const pairedHostInputs = useMemo<readonly PairedHomeHostInput[]>(
    () =>
      hosts.map((host) => {
        const caps = pairedCapsByHostId.get(host.id)
        return {
          id: host.id,
          name: host.name,
          client: clientByHostId.get(host.id) ?? null,
          connected: hostStates[host.id] === 'connected',
          ...(caps?.installationId ? { installationId: caps.installationId } : {}),
          ...(caps ? { capabilities: caps.capabilities } : {})
        }
      }),
    [hosts, clientByHostId, hostStates, pairedCapsByHostId]
  )

  const targets = useMemo(
    () => selectHomeSessionTargets({ pairedHosts: pairedHostInputs, relayedHostsByPairedHostId }),
    [pairedHostInputs, relayedHostsByPairedHostId]
  )

  useEffect(() => {
    if (!subscribed) {
      return
    }
    let cancelled = false
    for (const target of targets) {
      if (!target.isRelayed || !target.connected || !target.client) {
        continue
      }
      void readHomeTargetCapabilities(target.client).then((info) => {
        if (cancelled || !info) {
          return
        }
        setChildCapsByTargetKey((previous) => {
          if (sameCapsInfo(previous.get(target.targetKey), info)) {
            return previous
          }
          const next = new Map(previous)
          next.set(target.targetKey, info)
          return next
        })
      })
    }
    return () => {
      cancelled = true
    }
  }, [subscribed, targets])

  useEffect(() => {
    if (!subscribed) {
      return
    }
    return subscribeTargetSessionFeeds(targets, () => setFeedDataVersion((v) => v + 1))
  }, [subscribed, targets])

  useEffect(() => {
    if (!subscribed) {
      return
    }
    return subscribeRelayedChildWorktrees({
      targets,
      relayedHostsByPairedHostId,
      pairedCapsByHostId,
      serverRowSnapshots: serverRowSnapshotsRef.current,
      onRows: (targetKey, rows) => {
        setRelayedWorktreesByTargetKey((previous) => {
          const next = new Map(previous)
          next.set(targetKey, rows)
          return next
        })
      }
    })
  }, [subscribed, targets, relayedHostsByPairedHostId, pairedCapsByHostId])

  useEffect(() => {
    if (!subscribed) {
      return
    }
    let cancelled = false
    for (const target of targets) {
      if (!target.connected || !target.client) {
        continue
      }
      const rows = target.isRelayed
        ? (relayedWorktreesByTargetKey.get(target.targetKey) ?? [])
        : (worktreeInfo[target.hostId]?.rows ?? [])
      const signature = worktreeIdsSignature(rows)
      if (signature.length === 0 && lineageSignatureByTargetRef.current.has(target.targetKey)) {
        continue
      }
      if (lineageSignatureByTargetRef.current.get(target.targetKey) === signature) {
        continue
      }
      lineageSignatureByTargetRef.current.set(target.targetKey, signature)
      void readHomeTargetLineage(target.client).then((snapshot) => {
        if (cancelled || !snapshot) {
          return
        }
        setLineageByTargetKey((previous) => {
          const next = new Map(previous)
          next.set(target.targetKey, snapshot)
          return next
        })
      })
    }
    return () => {
      cancelled = true
    }
  }, [subscribed, targets, worktreeInfo, relayedWorktreesByTargetKey])

  return {
    targets,
    pairedCapsByHostId,
    childCapsByTargetKey,
    relayedHostsByPairedHostId,
    relayedWorktreesByTargetKey,
    lineageByTargetKey,
    feedDataVersion
  }
}
