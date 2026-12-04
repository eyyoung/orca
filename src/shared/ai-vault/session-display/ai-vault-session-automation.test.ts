import { describe, expect, it } from 'vitest'
import { LOOK_AROUND_PROMPT_OPENING } from '../../bots/bot-look-around'
import { TIDY_UP_PROMPT_OPENING } from '../../bots/bot-tidy-up'
import {
  ORCA_DISPATCH_PROMPT_LEAD_LINE,
  ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX
} from '../../orchestration/workers/orca-dispatch-status-prompt'
import type { AiVaultSession } from '../contracts/ai-vault-types'
import {
  aiVaultSessionAutomationKind,
  isAutomatedAiVaultSession
} from './ai-vault-session-automation'

function makeSession(overrides: Partial<AiVaultSession> = {}): AiVaultSession {
  return {
    id: 'local:claude:sess-1:/sessions/sess-1.jsonl',
    executionHostId: 'local',
    agent: 'claude',
    sessionId: 'sess-1',
    title: 'Fix sidebar sorting',
    cwd: '/repo/orca',
    branch: 'main',
    model: null,
    filePath: '/sessions/sess-1.jsonl',
    codexHome: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:05:00.000Z',
    modifiedAt: '2026-12-01T00:05:00.000Z',
    messageCount: 4,
    totalTokens: 100,
    previewMessages: [
      { role: 'user', text: 'Please fix the sidebar sorting order.', timestamp: null },
      { role: 'assistant', text: 'Done.', timestamp: null }
    ],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: '',
    subagent: null,
    ...overrides
  }
}

describe('aiVaultSessionAutomationKind', () => {
  it('honors explicit backend automationKind and subagent metadata', () => {
    expect(aiVaultSessionAutomationKind(makeSession({ automationKind: 'subagent' }))).toBe(
      'subagent'
    )
    expect(aiVaultSessionAutomationKind(makeSession({ automationKind: 'worker' }))).toBe('worker')
    expect(aiVaultSessionAutomationKind(makeSession({ automationKind: 'bot_background' }))).toBe(
      'bot_background'
    )
    expect(
      aiVaultSessionAutomationKind(
        makeSession({
          subagent: { parentSessionId: 'parent-1', agentType: 'Explore', status: 'completed' }
        })
      )
    ).toBe('subagent')
  })

  it('detects legacy orcad Antigravity internal subagents without false-positiving normal Antigravity chats', () => {
    const legacyInternalSubagent = makeSession({
      agent: 'antigravity',
      sessionId: '0649faa6-9f40-4e1f-baa3-0b67b50c59ae',
      title: 'Antigravity 0649faa6',
      cwd: null,
      messageCount: 3,
      previewMessages: [
        { role: 'assistant', text: 'Inspecting files for parent agent.', timestamp: null }
      ]
    })
    expect(aiVaultSessionAutomationKind(legacyInternalSubagent)).toBe('subagent')
    expect(isAutomatedAiVaultSession(legacyInternalSubagent)).toBe(true)

    // Normal Antigravity session with a real user prompt and missing cwd must stay visible.
    expect(
      aiVaultSessionAutomationKind(
        makeSession({
          agent: 'antigravity',
          title: 'Antigravity 0649faa6',
          cwd: null,
          messageCount: 2,
          previewMessages: [
            { role: 'user', text: 'Check git status', timestamp: null },
            { role: 'assistant', text: 'Clean tree.', timestamp: null }
          ]
        })
      )
    ).toBeNull()

    // Normal Antigravity session with a resolved workspace or real title must stay visible.
    expect(
      aiVaultSessionAutomationKind(
        makeSession({
          agent: 'antigravity',
          title: 'Antigravity 0649faa6',
          cwd: '/repo/orca',
          messageCount: 2,
          previewMessages: [{ role: 'assistant', text: 'Working...', timestamp: null }]
        })
      )
    ).toBeNull()

    // Truly empty 0-turn session is governed by hideEmptySessions, not subagent detection.
    expect(
      aiVaultSessionAutomationKind(
        makeSession({
          agent: 'antigravity',
          title: 'Antigravity 0649faa6',
          cwd: null,
          messageCount: 0,
          previewMessages: []
        })
      )
    ).toBeNull()
  })

  it('detects Orca worker dispatch prompts across bare preambles, pasted wrappers, and truncated titles', () => {
    const bareWorker = makeSession({
      agent: 'codex',
      title: `${ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX} You are a dispatched worker.`,
      previewMessages: [{ role: 'user', text: 'Follow up', timestamp: null }]
    })
    expect(aiVaultSessionAutomationKind(bareWorker)).toBe('worker')

    const claudeTruncatedTitleWorker = makeSession({
      agent: 'claude',
      title: `${ORCA_DISPATCH_PROMPT_LEAD_LINE} <p...`,
      previewMessages: [{ role: 'assistant', text: 'Finished task.', timestamp: null }]
    })
    expect(aiVaultSessionAutomationKind(claudeTruncatedTitleWorker)).toBe('worker')

    const pastedPreviewWorker = makeSession({
      agent: 'claude',
      title: 'Renamed worker chat',
      previewMessages: [
        {
          role: 'user',
          text: `${ORCA_DISPATCH_PROMPT_LEAD_LINE}\n<pasted_content id="1">\n${ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX} Your task ID is: task_1`,
          timestamp: null
        }
      ]
    })
    expect(aiVaultSessionAutomationKind(pastedPreviewWorker)).toBe('worker')
  })

  it('detects bot Look around and Tidy-up background runs without flagging ordinary user discussions', () => {
    expect(
      aiVaultSessionAutomationKind(
        makeSession({
          title: `${LOOK_AROUND_PROMPT_OPENING} and suggest up to 3 next steps`,
          previewMessages: []
        })
      )
    ).toBe('bot_background')

    expect(
      aiVaultSessionAutomationKind(
        makeSession({
          title: 'Look around',
          previewMessages: [
            {
              role: 'user',
              text: `[Orca bot context]\n${LOOK_AROUND_PROMPT_OPENING} and suggest next steps.`,
              timestamp: null
            }
          ]
        })
      )
    ).toBe('bot_background')

    expect(
      aiVaultSessionAutomationKind(
        makeSession({
          title: 'Tidy-up',
          previewMessages: [
            {
              role: 'user',
              text: `${TIDY_UP_PROMPT_OPENING} using your chats since your last tidy-up.`,
              timestamp: null
            }
          ]
        })
      )
    ).toBe('bot_background')

    // Ordinary user chat quoting or discussing workers/Look around must not be classified as automated.
    expect(
      aiVaultSessionAutomationKind(
        makeSession({
          title: 'How does Look around work in Orca?',
          previewMessages: [
            {
              role: 'user',
              text: 'Explain how Look around and worker preambles work.',
              timestamp: null
            },
            {
              role: 'assistant',
              text: `${ORCA_DISPATCH_STATUS_PREAMBLE_PREFIX} is the dispatch header used by workers.`,
              timestamp: null
            }
          ]
        })
      )
    ).toBeNull()
  })
})
