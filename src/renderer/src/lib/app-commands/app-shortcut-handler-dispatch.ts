import type { KeybindingActionId } from '../../../../shared/keybindings/types'
import { PLUGIN_COMMAND_ALIAS_ACTION_IDS } from '../../../../shared/plugins/contributions/plugin-command-actions'
import { SESSION_GLOBAL_SHORTCUT_ACTION_IDS } from '@/components/sessions/actions/session-app-command-handlers'

const ORDERED_APP_SHORTCUT_ACTION_IDS: readonly KeybindingActionId[] = [
  ...SESSION_GLOBAL_SHORTCUT_ACTION_IDS,
  ...PLUGIN_COMMAND_ALIAS_ACTION_IDS
]

/** Run built-in app shortcut handlers in priority order; returns true if one claimed the input. */
export function dispatchAppCommandShortcuts(args: {
  key: string | undefined
  handlers: ReadonlyMap<KeybindingActionId, () => boolean>
  matchAppShortcut: (actionId: KeybindingActionId) => boolean
}): boolean {
  const { key, handlers, matchAppShortcut } = args
  if (
    matchAppShortcut('sidebar.childWorkspaces.toggle') &&
    handlers.get('sidebar.childWorkspaces.toggle')?.()
  ) {
    return true
  }
  if (key !== 'Dead' && matchAppShortcut('view.plugins') && handlers.get('view.plugins')?.()) {
    return true
  }
  for (const actionId of ORDERED_APP_SHORTCUT_ACTION_IDS) {
    if (matchAppShortcut(actionId) && handlers.get(actionId)?.()) {
      return true
    }
  }
  return false
}
