import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { JOURNAL_DOMAIN_SCHEMA_001 } from '../../native-chat/agent-session-journal/database/journal-domain-schema-001'
import { ensureJournalTextTailTable } from '../../native-chat/agent-session-journal/database/journal-text-tail-schema'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import Database from '../../sqlite/sync-database'
import { parseOrcaJournalSqliteSession } from '../scanners/orca-journal/session-scanner-orca-journal-sqlite-read'
import {
  assertLegacyAiVaultResumeCommandAllowed,
  OPENS_EVERY_STRUCTURED_CHAT,
  projectStructuredAiVaultSearchResponse,
  projectStructuredAiVaultSessions
} from './structured-session-ownership'
import {
  codexChatHolding,
  historySession,
  installChats,
  installOwnership,
  listResult,
  PROVIDER_SESSION
} from './structured-session-ownership.test-support'

// The host is process-wide: a shared test runner must not hand this partial one to the next file.
afterEach(() => setStructuredAgentSessionHost(null))

it.each([
  // The line Session History copies for a real-home Codex session.
  `cd '/repo' && env -u CODEX_HOME -u ORCA_CODEX_HOME codex 'resume' '${PROVIDER_SESSION}'`,
  `sudo -u dev codex resume ${PROVIDER_SESSION}`
])('refuses an owned resume behind launcher options: %s', async (command) => {
  installOwnership()

  await expect(
    assertLegacyAiVaultResumeCommandAllowed(command, async () => undefined)
  ).rejects.toThrow('agent_session_conflict')
})

it('lists a Cursor ACP session only as its owning chat, previewed from the last turn', () => {
  const owned = '6f1c2a54-0d4e-4c55-9a7e-2b8f0c1d3e4a'
  installOwnership({
    handle: { transport: 'acp', agent: 'cursor', nativeId: owned },
    providerSessionId: owned,
    lastTurn: {
      state: 'settled',
      at: Date.parse('2026-11-20T09:30:00.000Z'),
      prompt: 'Fix the build',
      reply: 'Fixed.'
    }
  })
  const acpRow = (sessionId: string) =>
    historySession({
      id: `local:cursor:${sessionId}`,
      agent: 'cursor',
      sessionId,
      filePath: `/home/ada/.cursor/acp-sessions/${sessionId}/store.db`,
      messageCount: 0,
      resumeCommand: ''
    })
  const result = projectStructuredAiVaultSessions(
    {
      ...listResult(),
      sessions: [
        acpRow(owned),
        // Forgotten since the scan.
        acpRow('aaaaaaaa-0000-4000-8000-000000000000'),
        // A runtime host projected its own chat's row before this one restamped it.
        {
          ...acpRow('bbbbbbbb-0000-4000-8000-000000000000'),
          executionHostId: 'runtime:remote',
          structuredSession: { sessionId: 'remote-chat', workspaceId: 'remote-workspace' }
        }
      ]
    },
    OPENS_EVERY_STRUCTURED_CHAT
  )

  expect(result.sessions).toEqual([
    expect.objectContaining({
      sessionId: owned,
      structuredSession: { sessionId: 'session-alpha', workspaceId: 'workspace-1' },
      previewMessages: [
        { role: 'user', text: 'Fix the build', timestamp: '2026-11-20T09:30:00.000Z' },
        { role: 'assistant', text: 'Fixed.', timestamp: '2026-11-20T09:30:00.000Z' }
      ]
    }),
    expect.objectContaining({ sessionId: 'bbbbbbbb-0000-4000-8000-000000000000' })
  ])
})

it('lists a chat that holds a rewound-away conversation once, as its head', () => {
  const original = '019fd532-7c11-7a90-b6de-4e1a2c3d5f61'
  const rewound = '019fd532-7c11-7a90-b6de-4e1a2c3d5f62'
  installChats([codexChatHolding('chat-1', [original, rewound])])
  const row = (sessionId: string) =>
    historySession({
      id: `local:codex:${sessionId}`,
      sessionId,
      filePath: `/sessions/rollout-${sessionId}.jsonl`
    })

  const result = projectStructuredAiVaultSessions(
    { ...listResult(), sessions: [row(original), row(rewound)] },
    OPENS_EVERY_STRUCTURED_CHAT
  )

  expect(result.sessions).toEqual([
    expect.objectContaining({
      sessionId: rewound,
      structuredSession: { sessionId: 'chat-1', workspaceId: 'workspace-1' }
    })
  ])
  // Show more still sees a full scan.
  expect(result.hiddenRowCount).toBe(1)
})

it('tags orchestration workers and bot background runs during ownership projection while excluding self-assigned coordinators', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-ownership-automation-'))
  const dbPath = join(dir, 'orchestration.db')
  const lookAroundPath = join(dir, 'bot-look-around.json')
  try {
    const db = new OrchestrationDb(dbPath)
    db.db
      .prepare(
        `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_orca_session_id, creator_orca_session_id)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('ctx-worker', 'run-1', 'task-1', 'chat-worker', 'chat-coordinator')
    // Self-assigned bookkeeping row must not tag the coordinator chat as a worker.
    db.db
      .prepare(
        `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_orca_session_id, creator_orca_session_id)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('ctx-self', 'run-1', 'task-self', 'chat-coordinator', 'chat-coordinator')
    db.close()

    await writeFile(
      lookAroundPath,
      JSON.stringify({
        bots: {
          'bot-1': {
            runs: [{ sessionId: 'chat-look', startedAt: 1_764_583_200_000 }],
            suggestions: [],
            dismissals: [],
            tidyUp: {
              runs: [],
              pastSessionIds: ['chat-tidy']
            }
          }
        }
      })
    )

    const workerThread = '019fd532-7c11-7a90-b6de-4e1a2c3d5f71'
    const coordThread = '019fd532-7c11-7a90-b6de-4e1a2c3d5f72'
    const lookThread = '019fd532-7c11-7a90-b6de-4e1a2c3d5f73'
    const tidyThread = '019fd532-7c11-7a90-b6de-4e1a2c3d5f74'
    installChats([
      codexChatHolding('chat-worker', [workerThread]),
      codexChatHolding('chat-coordinator', [coordThread]),
      codexChatHolding('chat-look', [lookThread]),
      codexChatHolding('chat-tidy', [tidyThread])
    ])

    const row = (sessionId: string) =>
      historySession({
        id: `local:codex:${sessionId}`,
        sessionId,
        filePath: `/sessions/rollout-${sessionId}.jsonl`
      })
    const lookupOptions = { orchestrationDbPath: dbPath, lookAroundStorePath: lookAroundPath }
    const projected = projectStructuredAiVaultSessions(
      {
        ...listResult(),
        sessions: [row(workerThread), row(coordThread), row(lookThread), row(tidyThread)]
      },
      OPENS_EVERY_STRUCTURED_CHAT,
      true,
      lookupOptions
    )

    expect(
      projected.sessions.map((session) => [session.sessionId, session.automationKind])
    ).toEqual([
      [workerThread, 'worker'],
      [coordThread, undefined],
      [lookThread, 'bot_background'],
      [tidyThread, 'bot_background']
    ])

    const searchProjected = projectStructuredAiVaultSearchResponse(
      {
        kind: 'results',
        hits: [
          {
            agent: 'codex',
            sessionId: workerThread,
            title: 'Worker',
            cwd: '/repo',
            branch: null,
            updatedAt: '2026-12-01T00:00:00.000Z',
            messageCount: 2,
            score: 1,
            source: { presence: 'present', filePath: `/sessions/rollout-${workerThread}.jsonl` },
            evidence: null
          }
        ],
        page: { cursor: null, hasMore: false },
        generation: 1,
        truncated: { candidates: false, snippets: 0, query: false, freshness: false },
        durationMs: 1
      },
      OPENS_EVERY_STRUCTURED_CHAT,
      'ipc',
      lookupOptions
    )
    expect(searchProjected.kind).toBe('results')
    if (searchProjected.kind === 'results') {
      expect(searchProjected.hits[0]?.automationKind).toBe('worker')
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('tags Orca journal sessions whose opening user turn is an orchestration task as worker', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-journal-worker-task-'))
  const dbPath = join(dir, 'agent-session-domain.db')
  try {
    const db = new Database(dbPath)
    db.exec(JOURNAL_DOMAIN_SCHEMA_001)
    ensureJournalTextTailTable(db)
    const sessionId = '832199e5-dead-4eef-b009-000000000001'
    const record = codexChatHolding(sessionId, ['native-worker-1'])
    record.conversationName = 'Renamed worker'
    db.prepare('INSERT INTO agent_session_records(session_id, record_json) VALUES (?, ?)').run(
      sessionId,
      JSON.stringify(record)
    )
    db.prepare(
      `INSERT INTO journal_chat_state(session_id, workspace_id, epoch, last_sequence, highest_fence, last_activity_at)
       VALUES (?, ?, 'epoch-1', 2, 1, 1775000050000)`
    ).run(sessionId, record.location.workspaceId)
    const taskPayload = {
      itemId: 'm1',
      revision: 1,
      sequence: 1,
      observedAt: 1_775_000_010_000,
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'text', text: 'Custom brief without bare preamble' }],
        from: {
          kind: 'agent',
          senders: [],
          orchestration: {
            message: 'task',
            runId: 'run-1',
            taskId: 'task-1',
            dispatchId: 'ctx-1'
          }
        }
      }
    }
    db.prepare(
      `INSERT INTO journal_items(
         session_id, epoch, item_id, ordinal, revision, sequence, sequence_index,
         owner_fence, hidden, root, kind, message_role, payload_json
       ) VALUES (?, 'epoch-1', 'm1', 1, 1, 1, 0, 1, 0, 1, 'message', 'user', ?)`
    ).run(sessionId, JSON.stringify(taskPayload))
    db.close()

    const parsed = parseOrcaJournalSqliteSession({
      dbPath,
      orcaSessionId: sessionId,
      platform: 'linux'
    })
    expect(parsed?.automationKind).toBe('worker')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
