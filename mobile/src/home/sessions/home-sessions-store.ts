// Lazy device-store access for Home sessions cache and completion marks; web builds use home-sessions-store.web.ts.
import type { DeviceStore } from '../../device-store/device-store-contract'

export type HomeSessionsDeviceStore = Pick<DeviceStore, 'read' | 'write'>

let testStoreOverride: HomeSessionsDeviceStore | null | undefined

export function setHomeSessionsDeviceStoreForTest(
  store: HomeSessionsDeviceStore | null | undefined
): void {
  testStoreOverride = store
}

export async function homeSessionsDeviceStore(): Promise<HomeSessionsDeviceStore | null> {
  if (testStoreOverride !== undefined) {
    return testStoreOverride
  }
  return (await import('../../device-store/device-store')).processDeviceStore()
}
