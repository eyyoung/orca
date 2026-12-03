import { useAppStore } from '@/store/index'
import type { KeybindingActionId } from '../../../../../shared/keybindings/types'
import {
  resolveFocusedGlobalSession,
  toggleFocusedGlobalSessionCompleted,
  toggleSidebarSessionsBody
} from './focused-session-target'

export const SESSION_GLOBAL_SHORTCUT_ACTION_IDS = [
  'session.toggleComplete',
  'sidebar.sessions.toggle'
] as const satisfies readonly KeybindingActionId[]

type SessionShortcutAppState = {
  activeView: ReturnType<typeof useAppStore.getState>['activeView']
  activeWorktreeId: string | null
  creationLayoutActive: boolean
}

export function createSessionAppCommandEntries(
  state: SessionShortcutAppState,
  floatingWorkspaceFocused: boolean,
  claim: (actionId: KeybindingActionId, run: () => void) => boolean
): [KeybindingActionId, () => boolean][] {
  const { activeView, activeWorktreeId, creationLayoutActive } = state
  return [
    [
      'session.toggleComplete',
      () => {
        const store = useAppStore.getState()
        if (
          activeView !== 'terminal' ||
          creationLayoutActive ||
          floatingWorkspaceFocused ||
          !activeWorktreeId ||
          store.activeModal !== 'none'
        ) {
          return false
        }
        if (!resolveFocusedGlobalSession(store)) {
          return false
        }
        return claim('session.toggleComplete', () => {
          toggleFocusedGlobalSessionCompleted()
        })
      }
    ],
    [
      'sidebar.sessions.toggle',
      () => {
        const store = useAppStore.getState()
        if (activeView === 'settings' || store.activeModal !== 'none') {
          return false
        }
        return claim('sidebar.sessions.toggle', () => {
          toggleSidebarSessionsBody()
        })
      }
    ]
  ]
}
