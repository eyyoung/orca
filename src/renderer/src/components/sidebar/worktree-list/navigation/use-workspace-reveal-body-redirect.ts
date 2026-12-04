import { useEffect, useRef } from 'react'
import { useAppStore } from '@/store/index'
import { SCROLL_TO_CURRENT_WORKSPACE_REVEAL_REQUEST_EVENT } from '@/lib/workspace/navigation/scroll-to-current-workspace-status'
import { readSidebarRevealTarget } from '../../sidebar-reveal-target-state'

function isSidebarRowRevealDetail(detail: unknown): boolean {
  if (typeof detail !== 'object' || detail === null || !('target' in detail)) {
    return false
  }
  const { target } = detail
  return (
    typeof target === 'object' &&
    target !== null &&
    'type' in target &&
    target.type === 'sidebar-row'
  )
}

/** Capture reveal requests while Sessions or Agents hides the workspace list; switch to Workspaces and replay after mount. */
export function useWorkspaceRevealBodyRedirect(
  nonWorkspacesBodyShowing: boolean,
  botsShown = false
): void {
  const pendingDetailRef = useRef<{ detail: unknown } | null>(null)
  const setSidebarBody = useAppStore((s) => s.setSidebarBody)

  useEffect(() => {
    if (!nonWorkspacesBodyShowing) {
      return
    }
    const onRequest = (event: Event): void => {
      const detail: unknown = event instanceof CustomEvent ? event.detail : undefined
      // Bots stays mounted in Sessions mode, so its own reveal listener handles bot targets in place.
      if (
        botsShown &&
        !isSidebarRowRevealDetail(detail) &&
        readSidebarRevealTarget().section === 'bots'
      ) {
        return
      }
      pendingDetailRef.current = { detail }
      setSidebarBody('workspaces')
    }
    window.addEventListener(SCROLL_TO_CURRENT_WORKSPACE_REVEAL_REQUEST_EVENT, onRequest)
    return () => {
      window.removeEventListener(SCROLL_TO_CURRENT_WORKSPACE_REVEAL_REQUEST_EVENT, onRequest)
    }
  }, [botsShown, nonWorkspacesBodyShowing, setSidebarBody])

  useEffect(() => {
    if (nonWorkspacesBodyShowing) {
      return
    }
    const pending = pendingDetailRef.current
    if (!pending) {
      return
    }
    pendingDetailRef.current = null
    // Child list effects install its listener before this parent effect replays the request.
    window.dispatchEvent(
      new CustomEvent(SCROLL_TO_CURRENT_WORKSPACE_REVEAL_REQUEST_EVENT, { detail: pending.detail })
    )
  }, [nonWorkspacesBodyShowing])
}
