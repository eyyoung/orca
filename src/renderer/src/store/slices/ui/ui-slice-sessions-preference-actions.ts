import type { UISlice, UISliceSet } from './ui-slice-contract'

/** Global Sessions view preferences and session-scoped collapse memory. */
export function createSessionsViewPreferenceActions(set: UISliceSet): Partial<UISlice> {
  return {
    sidebarBody: 'workspaces',
    preferredSidebarBody: 'workspaces',
    setSidebarBody: (body) =>
      set((s) => {
        const preferredSidebarBody =
          body === 'workspaces' || body === 'sessions' ? body : s.preferredSidebarBody
        return s.sidebarBody === body && s.preferredSidebarBody === preferredSidebarBody
          ? s
          : { sidebarBody: body, preferredSidebarBody }
      }),
    sessionsShowChildAgents: false,
    setSessionsShowChildAgents: (v) => set({ sessionsShowChildAgents: v }),
    sessionsShowBotSessions: false,
    setSessionsShowBotSessions: (v) => set({ sessionsShowBotSessions: v }),
    sessionsCompactMode: false,
    setSessionsCompactMode: (v) => set({ sessionsCompactMode: v }),
    sessionsCompletedSectionCollapsed: true,
    setSessionsCompletedSectionCollapsed: (collapsed) =>
      set({ sessionsCompletedSectionCollapsed: collapsed }),
    toggleSessionsCompletedSectionCollapsed: () =>
      set((s) => ({ sessionsCompletedSectionCollapsed: !s.sessionsCompletedSectionCollapsed })),
    lastQuickSessionProjectId: null,
    setLastQuickSessionProjectId: (repoId) =>
      set({ lastQuickSessionProjectId: repoId && repoId.trim().length > 0 ? repoId : null })
  }
}
