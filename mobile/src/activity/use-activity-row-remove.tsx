import { useCallback, useState } from 'react'
import { ConfirmModal } from '../components/sheets/ConfirmModal'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { triggerMediumImpact } from '../platform/haptics/haptics'
import {
  buildActivityClearAllClearedConfirmCopy,
  buildActivityRemoveConfirmCopy
} from './activity-remove-copy'
import type { ActivityCommandRow } from './activity-row-builder'

export {
  buildActivityClearAllClearedConfirmCopy,
  buildActivityRemoveConfirmCopy
} from './activity-remove-copy'

type RemoveTarget =
  | Readonly<{ kind: 'single'; row: ActivityCommandRow }>
  | Readonly<{ kind: 'clear-all'; rows: readonly ActivityCommandRow[] }>

export function useActivityRowRemove(args: {
  onDismissRows: (rows: readonly ActivityCommandRow[]) => void
}) {
  const { onDismissRows } = args
  const t = useMobileTranslation()
  const [target, setTarget] = useState<RemoveTarget | null>(null)

  const requestRemoveRow = useCallback((row: ActivityCommandRow) => {
    if (row.offline) {
      return
    }
    setTarget({ kind: 'single', row })
  }, [])

  const requestRemoveClearedRows = useCallback((rows: readonly ActivityCommandRow[]) => {
    const eligible = rows.filter((row) => row.locallyCleared && !row.offline)
    if (eligible.length === 0) {
      return
    }
    setTarget({ kind: 'clear-all', rows: eligible })
  }, [])

  const handleConfirm = useCallback(() => {
    if (!target) {
      return
    }
    triggerMediumImpact()
    const rows = target.kind === 'single' ? [target.row] : target.rows
    setTarget(null)
    onDismissRows(rows)
  }, [onDismissRows, target])

  const copy = target
    ? target.kind === 'single'
      ? buildActivityRemoveConfirmCopy({
          title: target.row.title,
          locallyCleared: target.row.locallyCleared,
          worktreeMissing: target.row.worktreeMissing === true,
          t
        })
      : buildActivityClearAllClearedConfirmCopy({ count: target.rows.length, t })
    : null

  const removeModal = (
    <ConfirmModal
      visible={target !== null}
      title={copy?.title ?? ''}
      message={copy?.message}
      confirmLabel={copy?.confirmLabel}
      destructive
      onConfirm={handleConfirm}
      onCancel={() => setTarget(null)}
    />
  )

  return { requestRemoveRow, requestRemoveClearedRows, removeModal }
}
