// The web build of the native app has no native device store; session caches stay in memory there.
import type { HomeSessionsDeviceStore } from './home-sessions-store'

let testStoreOverride: HomeSessionsDeviceStore | null | undefined

export function setHomeSessionsDeviceStoreForTest(
  store: HomeSessionsDeviceStore | null | undefined
): void {
  testStoreOverride = store
}

export async function homeSessionsDeviceStore(): Promise<HomeSessionsDeviceStore | null> {
  return testStoreOverride ?? null
}
