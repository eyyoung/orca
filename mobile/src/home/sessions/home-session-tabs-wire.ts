// Wire schema and frame parsers for unfiltered session.tabs.listAll / session.tabs.subscribeAll feeds.
import * as z from 'zod'
import type { MobileSessionTab } from '../../session/tabs/mobile-session-tabs'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'

export type HomeSessionWorktreeTabsSnapshot = Readonly<{
  worktree: string
  snapshotVersion: number
  publicationEpoch?: string
  activeTabId: string | null
  tabs: readonly MobileSessionTab[]
}>

export const sessionTabsListAllRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'session.tabs-list-all-or-skip',
    method: 'session.tabs.listAll',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'session-tabs-inventory',
      z.looseObject({
        snapshots: z.array(z.unknown()),
        authoritative: z.literal(true).optional().catch(undefined)
      })
    )
  })
)

export function isWireRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseMobileTab(raw: unknown): MobileSessionTab | null {
  if (!isWireRecord(raw) || typeof raw.type !== 'string' || typeof raw.id !== 'string') {
    return null
  }
  if (raw.type === 'agent-session') {
    if (typeof raw.sessionId !== 'string' || typeof raw.agent !== 'string') {
      return null
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated type, id, sessionId, and agent fields for wire agent-session tab.
    return raw as unknown as MobileSessionTab
  }
  if (raw.type === 'terminal') {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated type and id fields for wire terminal tab.
    return raw as unknown as MobileSessionTab
  }
  return null
}

export function parseWorktreeTabsSnapshot(raw: unknown): HomeSessionWorktreeTabsSnapshot | null {
  if (!isWireRecord(raw) || typeof raw.worktree !== 'string' || !Array.isArray(raw.tabs)) {
    return null
  }
  const tabs: MobileSessionTab[] = []
  for (const candidate of raw.tabs) {
    const tab = parseMobileTab(candidate)
    if (tab) {
      tabs.push(tab)
    }
  }
  return {
    worktree: raw.worktree,
    snapshotVersion: typeof raw.snapshotVersion === 'number' ? raw.snapshotVersion : 0,
    ...(typeof raw.publicationEpoch === 'string' ? { publicationEpoch: raw.publicationEpoch } : {}),
    activeTabId: typeof raw.activeTabId === 'string' ? raw.activeTabId : null,
    tabs
  }
}

export function readTabsStreamRefusal(raw: unknown): { code?: string; message?: string } | null {
  if (!isWireRecord(raw) || raw.type !== 'error') {
    return null
  }
  const error = isWireRecord(raw.error) ? raw.error : null
  const code = error && typeof error.code === 'string' ? error.code : undefined
  const message =
    typeof raw.message === 'string'
      ? raw.message
      : error && typeof error.message === 'string'
        ? error.message
        : undefined
  return { ...(code !== undefined ? { code } : {}), ...(message !== undefined ? { message } : {}) }
}
