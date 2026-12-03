import { describe, expect, it } from 'vitest'
import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import {
  agentSessionConversationView,
  type AgentSessionConversationView
} from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { structuredAgentSessionStatusSummary } from './structured-agent-session-status-summary'
import { savedStructuredAgentSessionStatus } from './structured-agent-session-saved-status'
import { structuredStatusSummariesEqual } from './structured-agent-session-status-summary-equality'

function baseSummary(
  overrides: Partial<AgentSessionStatusSummary> = {}
): AgentSessionStatusSummary {
  return {
    sessionId: 'session-1',
    workspaceId: 'workspace-1',
    agent: 'codex',
    status: 'working',
    latestPrompt: 'Investigate build',
    runtimePermission: null,
    statusStartedAt: 1_000,
    lastMessageAt: 1_000,
    updatedAt: 1_000,
    ...overrides
  }
}

function baseRecord(
  overrides: Partial<AgentSessionConversationView> = {}
): AgentSessionConversationView {
  const base = agentSessionConversationView({
    ...agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId: 'session-1' })),
    sessionId: 'session-1',
    provider: 'codex',
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: 'workspace-1',
      workspaceKind: 'git-worktree'
    },
    createdAt: 500,
    providerHandleChain: []
  })
  return { ...base, ...overrides }
}

describe('AgentSessionStatusSummary lastMessageAt & equality', () => {
  it('treats lastMessageAt changes while working as publishable transitions while ignoring updatedAt-only churn', () => {
    const initial = baseSummary({ status: 'working', statusStartedAt: 1_000, lastMessageAt: 1_000 })
    const heartbeatOnly = baseSummary({
      status: 'working',
      statusStartedAt: 1_000,
      lastMessageAt: 1_000,
      updatedAt: 5_000
    })
    const queuedFollowUp = baseSummary({
      status: 'working',
      statusStartedAt: 1_000,
      lastMessageAt: 2_500,
      updatedAt: 1_000
    })

    expect(structuredStatusSummariesEqual(initial, heartbeatOnly)).toBe(true)
    expect(structuredStatusSummariesEqual(initial, queuedFollowUp)).toBe(false)
  })

  it('publishes explicit lastMessageAt, falls back to statusStartedAt on migrated non-empty sessions, and omits it on empty sessions', () => {
    const session = {
      params: {
        location: baseRecord().location,
        provider: 'codex' as const
      }
    }
    const empty = structuredAgentSessionStatusSummary({
      sessionId: 'session-empty',
      session,
      lastActivityAt: 0,
      lastMessageAt: 0,
      record: null,
      state: {
        summary: { status: null, latestPrompt: '' },
        latestRequest: null,
        owesWork: false,
        pendingPromptIds: []
      },
      stopping: false,
      childWork: {},
      namingFailure: undefined,
      now: () => 9_000
    })
    expect(empty.lastMessageAt).toBeUndefined()

    const migrated = structuredAgentSessionStatusSummary({
      sessionId: 'session-migrated',
      session,
      lastActivityAt: 7_500,
      lastMessageAt: 0,
      record: null,
      state: {
        summary: { status: 'idle', latestPrompt: 'Hi', statusStartedAt: 4_200 },
        latestRequest: null,
        owesWork: false,
        pendingPromptIds: []
      },
      stopping: false,
      childWork: {},
      namingFailure: undefined,
      now: () => 9_000
    })
    expect(migrated.lastMessageAt).toBe(4_200)

    const liveQueued = structuredAgentSessionStatusSummary({
      sessionId: 'session-queued',
      session,
      lastActivityAt: 4_500,
      lastMessageAt: 6_300,
      record: null,
      state: {
        summary: { status: 'working', latestPrompt: 'Hi', statusStartedAt: 4_200 },
        latestRequest: null,
        owesWork: true,
        pendingPromptIds: []
      },
      stopping: false,
      childWork: {},
      namingFailure: undefined,
      now: () => 9_000
    })
    expect(liveQueued.lastMessageAt).toBe(6_300)
  })

  it('populates lastMessageAt on cold-start saved status from lastTurn or recovery marker and omits it when never messaged', () => {
    const fresh = savedStructuredAgentSessionStatus(baseRecord())
    expect(fresh.status).toBeNull()
    expect(fresh.lastMessageAt).toBeUndefined()

    const settled = savedStructuredAgentSessionStatus(
      baseRecord({
        lastTurn: { state: 'settled', outcome: 'success', at: 3_400, prompt: 'Check CI' }
      })
    )
    expect(settled.statusStartedAt).toBe(3_400)
    expect(settled.lastMessageAt).toBe(3_400)

    const recovered = savedStructuredAgentSessionStatus(baseRecord(), 4_800)
    expect(recovered.statusStartedAt).toBe(4_800)
    expect(recovered.lastMessageAt).toBe(4_800)
  })
})
