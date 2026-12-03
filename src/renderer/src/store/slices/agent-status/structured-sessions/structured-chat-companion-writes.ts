import type { StateCreator } from 'zustand'
import type { AppState } from '../../../types'
import { withStructuredChatSleptAt } from './structured-chat-slept-at'
import {
  withoutStructuredSessionLaunchDirectory,
  withStructuredSessionLaunchDirectory
} from './structured-session-launch-directories'

/** Host-reported newest real message timestamp by chat pane key; never persisted. */
export type StructuredChatLastMessageAtByPaneKey = Readonly<Record<string, number>>

export function usableStructuredChatLastMessageAt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

export function withStructuredChatLastMessageAt(
  current: StructuredChatLastMessageAtByPaneKey,
  paneKey: string,
  lastMessageAt: number | undefined
): StructuredChatLastMessageAtByPaneKey {
  const normalized = usableStructuredChatLastMessageAt(lastMessageAt)
  if (current[paneKey] === normalized) {
    return current
  }
  const { [paneKey]: _previous, ...rest } = current
  return normalized === undefined ? rest : { ...rest, [paneKey]: normalized }
}

/** A status projection's sleep, last-message, and launch-directory side facts, applied in order. */
export type StructuredChatCompanionWrite =
  | { kind: 'slept-at'; paneKey: string; sleptAt: number | null | undefined }
  | { kind: 'last-message-at'; paneKey: string; lastMessageAt: number | undefined }
  | { kind: 'launch-directory'; tabId: string; sessionId: string; launchDirectory: string }
  | { kind: 'clear-launch-directory'; tabId: string; sessionId: string }

export type StructuredChatCompanionWritesSlice = {
  structuredChatLastMessageAtByPaneKey: StructuredChatLastMessageAtByPaneKey
  /** One store write per projection, so a reconnect snapshot does not notify once per chat. */
  applyStructuredChatCompanionWrites: (writes: readonly StructuredChatCompanionWrite[]) => void
}

export const createStructuredChatCompanionWritesSlice: StateCreator<
  AppState,
  [],
  [],
  StructuredChatCompanionWritesSlice
> = (set) => ({
  structuredChatLastMessageAtByPaneKey: {},
  applyStructuredChatCompanionWrites: (writes) => {
    if (!writes.length) {
      return
    }
    set((state) => {
      let sleptAt = state.structuredChatSleptAtByPaneKey
      let lastMessageAt = state.structuredChatLastMessageAtByPaneKey
      let directories = state.structuredSessionLaunchDirectoryByTabId
      for (const write of writes) {
        if (write.kind === 'slept-at') {
          sleptAt = withStructuredChatSleptAt(sleptAt, write.paneKey, write.sleptAt)
        } else if (write.kind === 'last-message-at') {
          lastMessageAt = withStructuredChatLastMessageAt(
            lastMessageAt,
            write.paneKey,
            write.lastMessageAt
          )
        } else if (write.kind === 'launch-directory') {
          directories = withStructuredSessionLaunchDirectory(
            directories,
            write.tabId,
            write.sessionId,
            write.launchDirectory
          )
        } else {
          directories = withoutStructuredSessionLaunchDirectory(
            directories,
            write.tabId,
            write.sessionId
          )
        }
      }
      if (
        sleptAt === state.structuredChatSleptAtByPaneKey &&
        lastMessageAt === state.structuredChatLastMessageAtByPaneKey &&
        directories === state.structuredSessionLaunchDirectoryByTabId
      ) {
        return state
      }
      return {
        ...(sleptAt !== state.structuredChatSleptAtByPaneKey
          ? { structuredChatSleptAtByPaneKey: sleptAt }
          : {}),
        ...(lastMessageAt !== state.structuredChatLastMessageAtByPaneKey
          ? { structuredChatLastMessageAtByPaneKey: lastMessageAt }
          : {}),
        ...(directories !== state.structuredSessionLaunchDirectoryByTabId
          ? { structuredSessionLaunchDirectoryByTabId: directories }
          : {})
      }
    })
  }
})
