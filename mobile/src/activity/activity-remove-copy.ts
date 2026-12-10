import type { Translate } from '../i18n/mobile-i18n'

export function buildActivityRemoveConfirmCopy(args: {
  title: string
  locallyCleared: boolean
  worktreeMissing: boolean
  t: Translate
}): Readonly<{ title: string; message: string; confirmLabel: string }> {
  const { title, locallyCleared, worktreeMissing, t } = args
  let message: string
  if (worktreeMissing) {
    message = t(
      'activity.removeModal.missingWorkspaceMessage',
      'The workspace for “{{title}}” no longer exists. Remove this entry from the activity list?',
      { title }
    )
  } else if (locallyCleared) {
    message = t(
      'activity.removeModal.clearedMessage',
      'Remove “{{title}}” from the activity list? It will no longer appear in the cleared list unless it receives new activity.',
      { title }
    )
  } else {
    message = t(
      'activity.removeModal.activeMessage',
      'Remove “{{title}}” from the activity list? It will stay hidden on this device unless it receives new activity.',
      { title }
    )
  }
  return {
    title: t('activity.removeModal.title', 'Remove from activity list?'),
    message,
    confirmLabel: t('common.remove', 'Remove')
  }
}

export function buildActivityClearAllClearedConfirmCopy(args: {
  count: number
  t: Translate
}): Readonly<{ title: string; message: string; confirmLabel: string }> {
  const { count, t } = args
  const message =
    count === 1
      ? t(
          'activity.removeModal.clearAllMessageOne',
          'Remove 1 cleared item from the activity list? Idle and offline items will not be affected.'
        )
      : t(
          'activity.removeModal.clearAllMessageMany',
          'Remove {{count}} cleared items from the activity list? Idle and offline items will not be affected.',
          { count }
        )
  return {
    title: t('activity.removeModal.clearAllTitle', 'Clear all cleared items?'),
    message,
    confirmLabel: t('activity.removeModal.clearAllConfirm', 'Clear all')
  }
}
