import { useEffect, useEffectEvent } from 'react'
import { useAppStore } from '@/store/index'
import type { AiVaultSearchFocusOptions } from '@/store/slices/right-sidebar/right-sidebar-state'

/** Consume and clear Settings’ or Sessions’ focus request once so remounts preserve the user’s position. */
export function useAiVaultSearchFocusRequest(
  onRequest: (options: AiVaultSearchFocusOptions | null) => void
): void {
  const requested = useAppStore((state) => state.aiVaultSearchFocusRequested)
  const options = useAppStore((state) => state.aiVaultSearchFocusOptions)
  const clearRequest = useAppStore((state) => state.clearAiVaultSearchFocusRequest)
  const runRequest = useEffectEvent(onRequest)

  useEffect(() => {
    if (!requested) {
      return
    }
    runRequest(options)
    clearRequest()
  }, [clearRequest, options, requested])
}
