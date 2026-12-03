// Hosts with v1 keep every device's Activity read / clear / unread marks (agentActivity.marks and
// agentActivity.mark); older hosts get the window relay and whole-record ui.set as before.
export const AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY = 'agent-activity.marks.v1' as const

// Hosts with v2 also accept and sync `sessionCompletedAtByPaneKey` in agentActivity.mark / agentActivity.marks.
// Clients must strictly negotiate v2 before sending `sessionCompletedAtByPaneKey` so v1 hosts' strict schemas never reject patches.
export const AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY = 'agent-activity.marks.v2' as const

export const AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITIES = [
  AGENT_ACTIVITY_MARKS_RUNTIME_CAPABILITY,
  AGENT_ACTIVITY_MARKS_V2_RUNTIME_CAPABILITY
] as const
