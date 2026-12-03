import { describe, expect, it } from 'vitest'
import type { AppState } from '@/store/types'
import { decodeRailListState, selectRailListState } from './app-rail-list-state'

function state(
  activeView: 'terminal' | 'automations',
  sidebarBody: 'agents' | 'sessions' | 'workspaces',
  settings: { experimentalAppRail?: boolean; experimentalActivityCenter?: boolean } = {}
): Parameters<typeof selectRailListState>[0] {
  return {
    activeView,
    sidebarBody,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the selector reads only these settings.
    settings: {
      experimentalAppRail: true,
      experimentalActivityCenter: true,
      ...settings
    } as AppState['settings']
  }
}

describe('selectRailListState', () => {
  it('marks Workspaces, Sessions, or Activity current only on the terminal view', () => {
    expect(decodeRailListState(selectRailListState(state('terminal', 'agents')))).toEqual({
      workspacesActive: false,
      sessionsActive: false,
      activityActive: true,
      listShowsWorkspaces: false,
      listShowsSessions: false,
      listShowsActivity: true,
      activityInbox: true
    })
    expect(
      decodeRailListState(selectRailListState(state('automations', 'agents'))).activityActive
    ).toBe(false)

    expect(decodeRailListState(selectRailListState(state('terminal', 'sessions')))).toEqual({
      workspacesActive: false,
      sessionsActive: true,
      activityActive: false,
      listShowsWorkspaces: false,
      listShowsSessions: true,
      listShowsActivity: false,
      activityInbox: true
    })
    expect(
      decodeRailListState(selectRailListState(state('automations', 'sessions')))
    ).toMatchObject({
      workspacesActive: false,
      sessionsActive: false,
      activityActive: false,
      listShowsWorkspaces: false,
      listShowsSessions: true,
      listShowsActivity: false
    })
  })

  it('marks Workspaces current when the list shows workspaces', () => {
    expect(decodeRailListState(selectRailListState(state('terminal', 'workspaces')))).toEqual({
      workspacesActive: true,
      sessionsActive: false,
      activityActive: false,
      listShowsWorkspaces: true,
      listShowsSessions: false,
      listShowsActivity: false,
      activityInbox: true
    })
  })

  it('keeps Sessions active independently of experimental Activity Center', () => {
    const centerOff = decodeRailListState(
      selectRailListState(state('terminal', 'sessions', { experimentalActivityCenter: false }))
    )
    expect(centerOff).toEqual({
      workspacesActive: false,
      sessionsActive: true,
      activityActive: false,
      listShowsWorkspaces: false,
      listShowsSessions: true,
      listShowsActivity: false,
      activityInbox: false
    })
  })

  it('has no Activity item when experimental Activity Center or App rail is off', () => {
    const centerOff = decodeRailListState(
      selectRailListState(state('terminal', 'agents', { experimentalActivityCenter: false }))
    )
    expect(centerOff.activityInbox).toBe(false)
    expect(centerOff.activityActive).toBe(false)
    expect(centerOff.workspacesActive).toBe(false)
    expect(centerOff.sessionsActive).toBe(false)

    const railOff = decodeRailListState(
      selectRailListState(state('terminal', 'agents', { experimentalAppRail: false }))
    )
    expect(railOff.activityInbox).toBe(false)
    expect(railOff.activityActive).toBe(false)
  })
})
