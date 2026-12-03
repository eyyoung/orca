import React from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useAppStore } from '@/store'
import { selectRailPageHidesWorkspaceList } from '@/components/app-rail/app-rail-layout'
import type { GlobalSessionsListProps } from './GlobalSessionsList'

const GlobalSessionsList = lazyWithRetry(() => import('./GlobalSessionsList'))

/** Mounts the Global Sessions list only while the Sessions sidebar body is active and visible. */
export function SidebarSessionsBody({
  active,
  ...props
}: GlobalSessionsListProps & { active: boolean }): React.JSX.Element | null {
  const hiddenByRailPage = useAppStore(selectRailPageHidesWorkspaceList)
  if (!active || hiddenByRailPage) {
    return null
  }
  return <GlobalSessionsList {...props} />
}
