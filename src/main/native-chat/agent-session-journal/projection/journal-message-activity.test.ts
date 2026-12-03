import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import { claudeProviderHandle } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import { PULL_REQUEST_EVENT_PRESENTATION } from '../../../../shared/native-chat/transcript/notices/native-chat-pull-request-event'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  AGENT_SESSION_JOURNAL_QUEUE_SCHEMA_VERSION,
  AGENT_SESSION_JOURNAL_TURN_ITEM_SCHEMA_VERSION,
  type AgentJournalItemBody
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  closeTestAgentSessionRecordStores,
  openTestAgentSessionDatabase,
  openTestAgentSessionRecordStore
} from '../../../runtime/agent-session/records/agent-session-record-store-test-harness'
import { createStructuredAgentSessionLogger } from '../../agent-session-wire/host/structured-agent-session-logger'
import { StructuredAgentSessionStatusFeed } from '../../agent-session-wire/observations/structured-agent-session-status-feed'
import { indexedStatusFeedSession } from '../../agent-session-wire/observations/testing/structured-agent-session-status-feed-test-session.test-fixture'
import { SqlAgentSessionJournal } from '../journal-sql-store'
import {
  applyJournalRow,
  createJournalReducerState,
  type JournalReducerState
} from './journal-reducer'
import { journalItemMessageAt } from './journal-message-activity'

const EPOCH = 'epoch-1'
const HANDLE = { kind: 'codex' as const, threadId: 'thread-1' }

const cleanupRoots: string[] = []
const openJournals: SqlAgentSessionJournal[] = []

afterEach(async () => {
  await Promise.allSettled(openJournals.splice(0).map((journal) => journal.close()))
  await closeTestAgentSessionRecordStores()
  for (const root of cleanupRoots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

function applyItem(
  state: JournalReducerState,
  seq: number,
  ts: number,
  itemId: string,
  revision: number,
  body: AgentJournalItemBody,
  extra: Partial<
    Omit<
      Extract<Parameters<typeof applyJournalRow>[1], { kind: 'item' }>,
      'kind' | 'v' | 'epoch' | 'seq' | 'fence' | 'ts' | 'itemId' | 'revision' | 'body'
    >
  > = {}
) {
  applyJournalRow(state, {
    v: AGENT_SESSION_JOURNAL_TURN_ITEM_SCHEMA_VERSION,
    epoch: EPOCH,
    seq,
    fence: 1,
    ts,
    kind: 'item',
    itemId,
    revision,
    body,
    turnScope: AGENT_JOURNAL_THREAD_SCOPE,
    ...extra
  })
}

describe('journal-reducer lastMessageAt tracking', () => {
  it('advances on user submissions, queued sends, and settled root turns while ignoring PR CI, tool calls, streaming prose, and subagents', () => {
    const state = createJournalReducerState('session-1', EPOCH)
    expect(state.lastMessageAt).toBe(0)

    // 1. User submission advances both lastMessageAt and lastActivityAt.
    applyJournalRow(state, {
      v: 2,
      epoch: EPOCH,
      seq: 1,
      fence: 1,
      ts: 1_000,
      kind: 'submission',
      clientMessageId: 'msg-1',
      payloadFingerprint: 'fp-1',
      providerHandle: HANDLE,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Run checks' }] }
    })
    expect(state.lastMessageAt).toBe(1_000)
    expect(state.lastActivityAt).toBe(1_000)

    // 2. Running turn, reasoning, tool calls, mid-turn assistant prose, and child subagent rows must not bump lastMessageAt.
    applyItem(state, 2, 1_100, 'turn-1', 1, {
      kind: 'turn',
      turnId: 't-1',
      state: 'running',
      startedAt: 1_100
    })
    applyItem(
      state,
      3,
      1_200,
      'reason-1',
      1,
      { kind: 'message', role: 'reasoning', blocks: [{ type: 'text', text: 'thinking...' }] },
      { turnScope: { kind: 'turn', turnItemId: 'turn-1' } }
    )
    applyItem(
      state,
      4,
      1_300,
      'tool-1',
      1,
      { kind: 'tool-call', name: 'bash', input: { cmd: 'pnpm test' }, state: 'running' },
      { turnScope: { kind: 'turn', turnItemId: 'turn-1' } }
    )
    applyItem(
      state,
      5,
      1_400,
      'asst-mid-turn',
      1,
      { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'Checking logs...' }] },
      { turnScope: { kind: 'turn', turnItemId: 'turn-1' } }
    )
    applyItem(
      state,
      6,
      1_500,
      'sub-msg-1',
      1,
      { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'Subagent done' }] },
      { agentId: 'worker-1' }
    )
    expect(state.lastMessageAt).toBe(1_000)
    expect(state.lastActivityAt).toBe(1_500)

    // 3. Queued follow-up message while working advances lastMessageAt without advancing lastActivityAt.
    applyJournalRow(state, {
      v: AGENT_SESSION_JOURNAL_QUEUE_SCHEMA_VERSION,
      epoch: EPOCH,
      seq: 7,
      fence: 1,
      ts: 1_800,
      kind: 'queue',
      messageId: 'q-1',
      change: {
        op: 'queued',
        position: 1,
        queuedAt: { epoch: EPOCH, sequence: 6 },
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Also check lint' }] }
      }
    })
    expect(state.lastMessageAt).toBe(1_800)
    expect(state.lastActivityAt).toBe(1_500)

    // Non-enqueue queue management operations (hold/move/withdraw) do not advance lastMessageAt.
    applyJournalRow(state, {
      v: AGENT_SESSION_JOURNAL_QUEUE_SCHEMA_VERSION,
      epoch: EPOCH,
      seq: 8,
      fence: 1,
      ts: 1_900,
      kind: 'queue',
      messageId: 'q-1',
      change: { op: 'withdrawn' }
    })
    expect(state.lastMessageAt).toBe(1_800)

    // 4. Main-agent turn settlement advances lastMessageAt to completedAt (or row.ts).
    applyItem(state, 9, 2_100, 'turn-1', 2, {
      kind: 'turn',
      turnId: 't-1',
      state: 'completed',
      outcome: 'success',
      startedAt: 1_100,
      completedAt: 2_050
    })
    expect(state.lastMessageAt).toBe(2_050)

    // Later contextUsage-only revision on the same settled turn keeps lastMessageAt stable.
    applyItem(state, 10, 2_200, 'turn-1', 3, {
      kind: 'turn',
      turnId: 't-1',
      state: 'completed',
      outcome: 'success',
      startedAt: 1_100,
      completedAt: 2_050,
      contextUsage: {
        window: { tokens: 200_000, capturedAt: 2_100 },
        used: {
          kind: 'estimate',
          usage: {
            inputTokens: 100,
            cacheCreationInputTokens: 0,
            cacheReadInputTokens: 0,
            outputTokens: 50
          },
          capturedAt: 2_100
        }
      }
    })
    expect(state.lastMessageAt).toBe(2_050)

    // 5. PR CI event rows between turns advance neither lastMessageAt nor lastActivityAt.
    applyItem(state, 11, 3_000, 'pr-ci-1', 1, {
      kind: 'status',
      text: 'CI checks passed',
      presentation: PULL_REQUEST_EVENT_PRESENTATION
    })
    expect(state.lastMessageAt).toBe(2_050)
    expect(state.lastActivityAt).toBe(2_200)
  })

  it('handles standalone finalized assistant replies without a turn row and excludes streaming text snapshots', () => {
    const body: AgentJournalItemBody = {
      kind: 'message',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'Done!' }]
    }
    expect(journalItemMessageAt({ body, ts: 4_000, isTextSnapshot: true })).toBe(0)
    expect(journalItemMessageAt({ body, ts: 4_000 })).toBe(4_000)
    expect(journalItemMessageAt({ body, ts: 4_100, previous: { body } })).toBe(0)
    expect(
      journalItemMessageAt({
        body: { ...body, completedAt: 4_200 },
        ts: 4_250,
        previous: { body }
      })
    ).toBe(4_200)
    expect(journalItemMessageAt({ body, ts: 4_300, linkage: { agentId: 'sub-1' } })).toBe(0)
  })

  it('publishes updated lastMessageAt over StructuredAgentSessionStatusFeed when a follow-up is queued while working', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-last-msg-sql-'))
    cleanupRoots.push(root)
    const sessionId = 'chat-last-msg-live'
    const baseTime = 1_800_000_000_000
    let clock = baseTime

    const store = await openTestAgentSessionRecordStore(root)
    const reserved = await store.reserveOwner({
      sessionId,
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: 'workspace-1',
        workspaceKind: 'git-worktree'
      },
      provider: 'claude',
      accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/home/dev/.claude' },
      expectedFence: null,
      spawnToken: 'spawn-1',
      claimKeyId: 'key-1',
      handoffOperationId: null,
      probe: { outcome: 'reservation-unused' },
      operation: {
        callerKey: 'client-1',
        operationId: `${baseTime}-${'1'.repeat(32)}`,
        fingerprint: 'fp-1'
      },
      now: baseTime
    })
    const fence = reserved.record.lease.runtimeFence
    await store.commitProcessIdentity({
      sessionId,
      fence,
      process: { hostId: 'local', pid: 4001, processStartTimeMs: baseTime, spawnToken: 'spawn-1' },
      now: baseTime
    })
    await store.proveOwner({
      sessionId,
      fence,
      link: {
        linkId: 'link-1',
        handle: claudeProviderHandle('provider-1', null),
        origin: 'created',
        mintedAtFence: fence,
        observedAt: baseTime
      },
      now: baseTime
    })

    const database = await openTestAgentSessionDatabase(root)
    const journal = await SqlAgentSessionJournal.open({
      database,
      identity: {
        sessionId,
        workspaceId: 'workspace-1',
        hostId: 'local',
        agent: 'claude',
        providerHandle: claudeProviderHandle('provider-1', null)
      },
      now: () => clock
    })
    openJournals.push(journal)

    const sessions = new Map([
      [
        sessionId,
        indexedStatusFeedSession({
          journal,
          provider: 'claude',
          child: { fence, phase: 'ready', generation: 'gen-1' }
        })
      ]
    ])
    const feed = new StructuredAgentSessionStatusFeed({
      sessions,
      getConversation: (id) => store.getConversation(id),
      now: () => clock,
      logger: createStructuredAgentSessionLogger()
    })

    const received: AgentSessionStatusSummary[] = []
    await feed.publish(sessionId)
    const unsubscribe = feed.subscribe({
      id: 'last-message-at-test-sub',
      emit: (event) => {
        if (event.type === 'status') {
          received.push(event.session)
        }
      }
    })
    try {
      clock = baseTime + 1_000
      await journal.write({
        kind: 'submission',
        input: {
          fence,
          clientMessageId: 'msg-open',
          payloadFingerprint: 'fp-open',
          origin: 'client',
          body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Start task' }] }
        }
      })
      await journal.resolveDispatch({
        clientMessageId: 'msg-open',
        fence,
        state: 'accepted',
        providerIdentity: { provider: 'claude', sessionId: 'provider-1', uuid: 'prov-msg-open' }
      })
      await journal.appendItem(
        { provider: 'claude', sessionId: 'provider-1', uuid: 'turn-1' },
        {
          kind: 'turn',
          turnId: 'turn-1',
          state: 'running',
          userItemId: 'orca:msg-open',
          startedAt: baseTime + 1_000
        },
        { fence, ownerFence: fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
      )
      await feed.publish(sessionId)
      expect(received.at(-1)).toMatchObject({
        status: 'working',
        statusStartedAt: baseTime + 1_000,
        lastMessageAt: baseTime + 1_000
      })
      const countAfterSend = received.length

      // PR CI notice does NOT trigger a lastMessageAt change or spurious publish while working.
      clock = baseTime + 2_000
      await journal.appendItem(
        { provider: 'orca', clientMessageId: 'ci-1' },
        {
          kind: 'status',
          text: 'CI green',
          presentation: PULL_REQUEST_EVENT_PRESENTATION
        },
        { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
      )
      await feed.publish(sessionId)
      expect(received.length).toBe(countAfterSend)

      // Queued follow-up while still working advances lastMessageAt and publishes immediately.
      clock = baseTime + 3_500
      await journal.write({
        kind: 'queue-insert',
        input: {
          messageId: 'q-followup',
          body: {
            kind: 'message',
            role: 'user',
            blocks: [{ type: 'text', text: 'Then summarize' }]
          }
        }
      })
      await feed.publish(sessionId)
      expect(received.length).toBe(countAfterSend + 1)
      expect(received.at(-1)).toMatchObject({
        status: 'working',
        statusStartedAt: baseTime + 1_000,
        lastMessageAt: baseTime + 3_500
      })

      // Main-agent turn completion advances lastMessageAt and settles status back to idle.
      clock = baseTime + 5_000
      await journal.appendItem(
        { provider: 'claude', sessionId: 'provider-1', uuid: 'turn-1' },
        {
          kind: 'turn',
          turnId: 'turn-1',
          state: 'completed',
          startedAt: baseTime + 1_000,
          completedAt: baseTime + 5_000
        },
        { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
      )
      await feed.publish(sessionId)
      expect(received.length).toBe(countAfterSend + 2)
      expect(received.at(-1)).toMatchObject({
        status: 'idle',
        lastMessageAt: baseTime + 5_000
      })
    } finally {
      unsubscribe()
    }
  })
})
