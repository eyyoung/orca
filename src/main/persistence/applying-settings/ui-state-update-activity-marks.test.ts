import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
import { ActivityMarkRegistry } from '../../runtime/client/activity-marks/activity-mark-registry'
import { normalizePreferredSidebarBody, normalizeSidebarBody } from './ui-selection-normalization'
import { updatePersistedUI } from './ui-state-update'

afterEach(() => vi.restoreAllMocks())

it('bounds legacy whole-record reads before persistence and host publication', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1_000)
  const state = getDefaultPersistedState('/profile')
  const listeners = new Set<(ui: typeof state.ui) => void>()
  const store = {
    getUI: () => state.ui,
    updateUI: (updates: Partial<typeof state.ui>) =>
      updatePersistedUI(
        {
          state,
          removeRetainedBlob: () => {},
          setActiveView: () => false,
          getUI: () => state.ui,
          scheduleSave: () => {},
          notifyUIChanged: () => listeners.forEach((listener) => listener(state.ui))
        },
        updates
      ),
    onUIChanged: (listener: (ui: typeof state.ui) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  const registry = new ActivityMarkRegistry(store)
  store.updateUI({ acknowledgedAgentsByPaneKey: { future: 2_000, valid: 400 } })
  expect(state.ui.acknowledgedAgentsByPaneKey).toEqual({ future: 1_000, valid: 400 })
  expect(registry.marks().acknowledgedAgentsByPaneKey).toEqual({ future: 1_000, valid: 400 })
  registry.apply({ acknowledgedAgentsByPaneKey: { future: 500, valid: 300 } })
  expect(state.ui.acknowledgedAgentsByPaneKey).toEqual({ future: 1_000, valid: 400 })

  state.ui.acknowledgedAgentsByPaneKey = { restored: 2_000 }
  expect(new ActivityMarkRegistry(store).marks().acknowledgedAgentsByPaneKey).toEqual({
    restored: 1_000
  })
  expect(state.ui.acknowledgedAgentsByPaneKey).toEqual({ restored: 1_000 })
})

it('caps sessionCompletedAtByPaneKey to host clock and normalizes sidebarBody/preferredSidebarBody', () => {
  vi.spyOn(Date, 'now').mockReturnValue(2_000)
  const state = getDefaultPersistedState('/profile')
  const apply = (updates: Partial<typeof state.ui>) =>
    updatePersistedUI(
      {
        state,
        removeRetainedBlob: () => {},
        setActiveView: () => false,
        getUI: () => state.ui,
        scheduleSave: () => {},
        notifyUIChanged: () => {}
      },
      updates
    )

  apply({
    sessionCompletedAtByPaneKey: { future: 9_000, valid: 1_500 },
    sidebarBody: 'sessions'
  })
  expect(state.ui.sessionCompletedAtByPaneKey).toEqual({ future: 2_000, valid: 1_500 })
  expect(state.ui.sidebarBody).toBe('sessions')
  expect(state.ui.preferredSidebarBody).toBe('sessions')

  // Switching to transient 'agents' preserves preferredSidebarBody='sessions'.
  apply({ sidebarBody: 'agents' })
  expect(state.ui.sidebarBody).toBe('agents')
  expect(state.ui.preferredSidebarBody).toBe('sessions')

  // Invalid persisted values degrade safely to defaults.
  expect(normalizeSidebarBody('invalid')).toBe('workspaces')
  expect(normalizePreferredSidebarBody('agents')).toBe('workspaces')
  expect(normalizePreferredSidebarBody(undefined, 'sessions')).toBe('sessions')
})
