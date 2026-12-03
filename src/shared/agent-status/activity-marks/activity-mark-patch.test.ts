import { describe, expect, it } from 'vitest'
import { AgentActivityMarkParams } from '../../rpc-contract/agent-activity/agent-activity-marks-params'
import {
  ACTIVITY_MARK_V1_FIELDS,
  applyActivityMarkPatch,
  diffActivityMarks,
  filterActivityMarkPatch,
  type ActivityMarks
} from './activity-mark-patch'

const EMPTY: ActivityMarks = {
  acknowledgedAgentsByPaneKey: {},
  activityClearedAtByPaneKey: {},
  manuallyUnreadTurnsByPaneKey: {},
  sessionCompletedAtByPaneKey: {}
}
const NOW = 1_000

describe('applyActivityMarkPatch', () => {
  it('merges reads from two devices to the same mark in either order, capped at host time', () => {
    const a = { acknowledgedAgentsByPaneKey: { p: 400 } }
    const b = { acknowledgedAgentsByPaneKey: { p: 9_999 } }
    const ab = applyActivityMarkPatch(applyActivityMarkPatch(EMPTY, a, NOW).marks, b, NOW).marks
    const ba = applyActivityMarkPatch(applyActivityMarkPatch(EMPTY, b, NOW).marks, a, NOW).marks
    expect(ab.acknowledgedAgentsByPaneKey).toEqual({ p: NOW })
    expect(ba.acknowledgedAgentsByPaneKey).toEqual({ p: NOW })
    // A stored read already past the host clock is bounded, so it can't keep hiding turns until then.
    const ahead = { ...EMPTY, acknowledgedAgentsByPaneKey: { p: 2_000 } }
    const read = applyActivityMarkPatch(ahead, { acknowledgedAgentsByPaneKey: { p: 500 } }, NOW)
    expect(read.marks.acknowledgedAgentsByPaneKey).toEqual({ p: NOW })
  })

  it('lets unread delete a read and undo lower a clear, and reports only effective changes', () => {
    const start: ActivityMarks = {
      ...EMPTY,
      acknowledgedAgentsByPaneKey: { p: 500 },
      activityClearedAtByPaneKey: { p: 700 }
    }
    const { marks, applied } = applyActivityMarkPatch(
      start,
      {
        acknowledgedAgentsByPaneKey: { p: null },
        activityClearedAtByPaneKey: { p: 200 },
        manuallyUnreadTurnsByPaneKey: { p: 450, q: null }
      },
      NOW
    )
    expect(marks).toEqual({
      acknowledgedAgentsByPaneKey: {},
      activityClearedAtByPaneKey: { p: 200 },
      manuallyUnreadTurnsByPaneKey: { p: 450 },
      sessionCompletedAtByPaneKey: {}
    })
    expect(applied).toEqual({
      acknowledgedAgentsByPaneKey: { p: null },
      activityClearedAtByPaneKey: { p: 200 },
      manuallyUnreadTurnsByPaneKey: { p: 450 }
    })
    // Replaying the same change is a no-op.
    expect(applyActivityMarkPatch(marks, applied, NOW).applied).toEqual({})
  })

  it('applies sessionCompletedAtByPaneKey with host clock cap, last-write-wins Undo lowering, and null reopen', () => {
    // Fast-clock device stamp is capped at hostNow.
    const stamped = applyActivityMarkPatch(
      EMPTY,
      { sessionCompletedAtByPaneKey: { p: 9_999, q: 600 } },
      NOW
    )
    expect(stamped.marks.sessionCompletedAtByPaneKey).toEqual({ p: NOW, q: 600 })
    expect(stamped.applied).toEqual({ sessionCompletedAtByPaneKey: { p: NOW, q: 600 } })

    // Undo lowers p back to an earlier timestamp and deletes q via null.
    const undone = applyActivityMarkPatch(
      stamped.marks,
      { sessionCompletedAtByPaneKey: { p: 400, q: null } },
      NOW
    )
    expect(undone.marks.sessionCompletedAtByPaneKey).toEqual({ p: 400 })
    expect(undone.applied).toEqual({ sessionCompletedAtByPaneKey: { p: 400, q: null } })
  })

  it('strips v2 sessionCompletedAtByPaneKey for v1-only hosts and validates v2 patches under strict RPC schema', () => {
    const mixed = {
      acknowledgedAgentsByPaneKey: { p: 500 },
      sessionCompletedAtByPaneKey: { p: 600, q: null }
    }
    expect(filterActivityMarkPatch(mixed, ACTIVITY_MARK_V1_FIELDS)).toEqual({
      acknowledgedAgentsByPaneKey: { p: 500 }
    })
    expect(
      filterActivityMarkPatch({ sessionCompletedAtByPaneKey: { p: null } }, ACTIVITY_MARK_V1_FIELDS)
    ).toEqual({})
    expect(AgentActivityMarkParams.safeParse({ patch: mixed }).success).toBe(true)
    expect(
      AgentActivityMarkParams.safeParse({ patch: { ...mixed, unknownField: { p: 1 } } }).success
    ).toBe(false)
  })

  it('round-trips a whole-record diff back into the same marks', () => {
    const before: ActivityMarks = {
      ...EMPTY,
      acknowledgedAgentsByPaneKey: { p: 1, q: 2 },
      sessionCompletedAtByPaneKey: { p: 10 }
    }
    const after: ActivityMarks = {
      ...EMPTY,
      acknowledgedAgentsByPaneKey: { q: 3, r: 4 },
      activityClearedAtByPaneKey: { p: 5 },
      sessionCompletedAtByPaneKey: { q: 20 }
    }
    expect(applyActivityMarkPatch(before, diffActivityMarks(before, after), NOW).marks).toEqual(
      after
    )
  })
})
