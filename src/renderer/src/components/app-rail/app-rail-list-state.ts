import type { UISlice } from '@/store/slices/ui/ui-slice-contract'
import type { AppState } from '@/store/types'
import { selectActivityInboxEnabled } from '@/lib/activity-center-enabled'

// Why one numeric selector: the rail re-reads it on every store write, and a primitive bit set replaces the separate
// Workspaces/Sessions/Activity-active and list-body selectors without allocating.
const WORKSPACES_ACTIVE = 1
const ACTIVITY_ACTIVE = 2
const LIST_SHOWS_ACTIVITY = 4
const ACTIVITY_INBOX = 8
const SESSIONS_ACTIVE = 16
const LIST_SHOWS_SESSIONS = 32

export function selectRailListState(
  state: Pick<UISlice, 'activeView' | 'sidebarBody'> & Pick<AppState, 'settings'>
): number {
  const body = state.sidebarBody ?? 'workspaces'
  const showsActivity = body === 'agents'
  const showsSessions = body === 'sessions'
  // Activity is a rail item only with the experimental Activity Center and app rail on.
  const inbox = selectActivityInboxEnabled(state)
  let bits =
    (showsActivity ? LIST_SHOWS_ACTIVITY : 0) |
    (showsSessions ? LIST_SHOWS_SESSIONS : 0) |
    (inbox ? ACTIVITY_INBOX : 0)
  if (state.activeView === 'terminal') {
    if (showsSessions) {
      bits |= SESSIONS_ACTIVE
    } else if (showsActivity) {
      bits |= inbox ? ACTIVITY_ACTIVE : 0
    } else {
      bits |= WORKSPACES_ACTIVE
    }
  }
  return bits
}

export type RailListState = {
  workspacesActive: boolean
  sessionsActive: boolean
  activityActive: boolean
  listShowsWorkspaces: boolean
  listShowsSessions: boolean
  listShowsActivity: boolean
  /** The rail shows Activity (app rail and Activity Center on). */
  activityInbox: boolean
}

export function decodeRailListState(bits: number): RailListState {
  const listShowsActivity = (bits & LIST_SHOWS_ACTIVITY) !== 0
  const listShowsSessions = (bits & LIST_SHOWS_SESSIONS) !== 0
  return {
    workspacesActive: (bits & WORKSPACES_ACTIVE) !== 0,
    sessionsActive: (bits & SESSIONS_ACTIVE) !== 0,
    activityActive: (bits & ACTIVITY_ACTIVE) !== 0,
    listShowsWorkspaces: !listShowsActivity && !listShowsSessions,
    listShowsSessions,
    listShowsActivity,
    activityInbox: (bits & ACTIVITY_INBOX) !== 0
  }
}
