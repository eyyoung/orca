import { describe, expect, it } from 'vitest'
import {
  dedupeGlobalSessionPreview,
  formatGlobalSessionWorktreeSubLabel,
  getGlobalSessionWorkspaceTitle,
  shouldFallbackGlobalSessionPreviewToStatus
} from './global-session-display'
import {
  compareGlobalSessionTimestamps,
  computeReopenActivityAt,
  computeSessionSortAt,
  isSessionCompleted
} from './global-session-scoring'
import { mergeHeldOrder } from './held-order'

describe('shared global session scoring', () => {
  it('ranks by hostLastMessageAt, localLastSentAt, status timestamps, and createdAt while ignoring restoredUnconfirmed and sessionBoundary on reopen', () => {
    expect(
      computeSessionSortAt({
        entry: { state: 'done', stateStartedAt: 2_000, turnEndedAt: 3_000 },
        tab: { createdAt: 1_000 },
        hostLastMessageAt: 4_500
      })
    ).toBe(4_500)

    expect(
      computeReopenActivityAt({
        entry: { state: 'working', stateStartedAt: 6_000, restoredUnconfirmed: true },
        tab: { createdAt: 1_000 }
      })
    ).toBe(0)

    expect(
      isSessionCompleted(
        {
          entry: { state: 'done', stateStartedAt: 6_000, sessionBoundary: true },
          tab: { createdAt: 1_000 }
        },
        5_000
      )
    ).toBe(true)

    expect(
      isSessionCompleted(
        {
          entry: { state: 'done', stateStartedAt: 4_000 },
          tab: { createdAt: 1_000 },
          hostLastMessageAt: 5_500
        },
        5_000
      )
    ).toBe(false)

    expect(
      compareGlobalSessionTimestamps(
        { sortAt: 100, createdAt: 10 },
        { sortAt: 200, createdAt: 10 },
        'a',
        'b'
      )
    ).toBeGreaterThan(0)
  })
})

describe('shared mergeHeldOrder', () => {
  it('preserves existing order, removes departed rows, inserts new rows at target positions, and reuses array identity when unchanged', () => {
    const held = ['a', 'b', 'c']
    expect(mergeHeldOrder(held, ['c', 'b', 'a'])).toBe(held)
    expect(mergeHeldOrder(held, ['c', 'd', 'a'])).toEqual(['a', 'c', 'd'])
    expect(mergeHeldOrder(held, ['x', 'b', 'a', 'c'])).toEqual(['x', 'a', 'b', 'c'])
  })
})

describe('shared global session display', () => {
  it('formats worktree sub-labels for main checkouts, secondary worktrees, folders, and bots', () => {
    expect(getGlobalSessionWorkspaceTitle({ displayName: '', branch: 'feat/x' })).toBe('feat/x')
    expect(
      formatGlobalSessionWorktreeSubLabel({
        workspaceTitle: 'orca',
        branch: 'main',
        isMainWorktree: true,
        repo: { displayName: 'orca' }
      })
    ).toBeNull()
    expect(
      formatGlobalSessionWorktreeSubLabel({
        workspaceTitle: 'orca',
        branch: 'feat/auth',
        isMainWorktree: false,
        repo: { displayName: 'orca' }
      })
    ).toBe('feat/auth')
    expect(
      formatGlobalSessionWorktreeSubLabel({
        workspaceTitle: 'notes',
        branch: '',
        isMainWorktree: false,
        repo: { displayName: 'notes', isFolder: true }
      })
    ).toBeNull()
    expect(
      formatGlobalSessionWorktreeSubLabel({
        workspaceTitle: 'Ops Bot',
        repo: null,
        isBotSession: true,
        botName: 'ops-bot'
      })
    ).toBeNull()
  })

  it('strips markdown and suppresses previews duplicating title, workspace, or repo', () => {
    expect(
      dedupeGlobalSessionPreview({
        title: 'Fix auth bug',
        preview: '**Fix** `auth` bug',
        status: 'done',
        needsAttention: false,
        workspaceTitle: 'feat-auth',
        repoDisplayName: 'orca'
      })
    ).toBe('')
    expect(
      dedupeGlobalSessionPreview({
        title: 'Fix auth bug',
        preview: 'Updated `token.ts` and tests pass',
        status: 'done',
        needsAttention: false,
        workspaceTitle: 'feat-auth',
        repoDisplayName: 'orca'
      })
    ).toBe('Updated token.ts and tests pass')
    expect(
      shouldFallbackGlobalSessionPreviewToStatus({ status: 'working', needsAttention: false })
    ).toBe(true)
    expect(
      shouldFallbackGlobalSessionPreviewToStatus({ status: 'done', needsAttention: false })
    ).toBe(false)
  })
})
