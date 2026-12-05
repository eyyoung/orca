// Pure policy deciding which app-update channel (if any) runs for a mobile binary.
import { appStoreUpdateSource } from './app-store-update-source'
import type { AppUpdateSource } from './app-update-source'
import {
  ANDROID_RELEASE_TAG_PREFIX,
  createGithubReleaseUpdateSource,
  RETIRED_ANDROID_RELEASE_TAG_PREFIX
} from './github-release-update-source'

/** Local self-signed dev.orca.app builds set EXPO_PUBLIC_ORCA_LOCAL_BUILD=1 to suppress GitHub Releases update prompts. */
export function isLocalBuildAppUpdateMuted(
  envValue: string | undefined = process.env.EXPO_PUBLIC_ORCA_LOCAL_BUILD
): boolean {
  return envValue === '1'
}

export function resolveAppUpdateSourceFor(args: {
  os: string
  isGooglePlayInstall: boolean
  isRetiredGithubAndroidApp: boolean
  localBuildMuted: boolean
  fetchImpl?: typeof fetch
}): AppUpdateSource | null {
  if (args.localBuildMuted) {
    return null
  }
  if (args.os === 'android') {
    if (args.isGooglePlayInstall) {
      return null
    }
    const fetchFn = args.fetchImpl ?? ((input, init) => fetch(input, init))
    return createGithubReleaseUpdateSource(
      fetchFn,
      args.isRetiredGithubAndroidApp
        ? RETIRED_ANDROID_RELEASE_TAG_PREFIX
        : ANDROID_RELEASE_TAG_PREFIX
    )
  }
  if (args.os === 'ios') {
    return appStoreUpdateSource
  }
  return null
}
