import { describe, expect, it } from 'vitest'
import { parseAiVaultListResult } from './session-list-result-validation'

function rawSession(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'local:antigravity:sess-1:/brain/sess-1/.system_generated/logs/transcript.jsonl',
    executionHostId: 'local',
    agent: 'antigravity',
    sessionId: 'sess-1',
    title: 'Investigate test failure',
    cwd: '/repo/orca',
    branch: 'main',
    model: null,
    filePath: '/brain/sess-1/.system_generated/logs/transcript.jsonl',
    codexHome: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:05:00.000Z',
    modifiedAt: '2026-12-01T00:05:00.000Z',
    messageCount: 2,
    totalTokens: 0,
    previewMessages: [{ role: 'user', text: 'Investigate test failure', timestamp: null }],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: '',
    subagent: null,
    ...overrides
  }
}

describe('parseAiVaultListResult automationKind compatibility', () => {
  it('accepts legacy host payloads without automationKind, preserves valid kinds, and catches unknown values without dropping the session', () => {
    const legacy = parseAiVaultListResult({
      sessions: [rawSession()],
      issues: [],
      scannedAt: '2026-12-01T00:05:00.000Z'
    })
    expect(legacy.sessions).toHaveLength(1)
    expect(legacy.sessions[0]?.automationKind).toBeUndefined()
    expect(legacy.issues).toEqual([])

    const tagged = parseAiVaultListResult({
      sessions: [
        rawSession({ sessionId: 's-sub', automationKind: 'subagent' }),
        rawSession({ sessionId: 's-worker', automationKind: 'worker' }),
        rawSession({ sessionId: 's-bot', automationKind: 'bot_background' }),
        rawSession({ sessionId: 's-null', automationKind: null }),
        rawSession({ sessionId: 's-future', automationKind: 'future_automation_kind' }),
        rawSession({ sessionId: 's-malformed', automationKind: 42 })
      ],
      issues: [],
      scannedAt: '2026-12-01T00:05:00.000Z'
    })

    expect(tagged.issues).toEqual([])
    expect(tagged.sessions.map((session) => [session.sessionId, session.automationKind])).toEqual([
      ['s-sub', 'subagent'],
      ['s-worker', 'worker'],
      ['s-bot', 'bot_background'],
      ['s-null', null],
      ['s-future', undefined],
      ['s-malformed', undefined]
    ])
  })
})
