export type AppUpdateChannel = 'github-android' | 'github-retired' | 'app-store' | 'none'

/** True when built with `EXPO_PUBLIC_ORCA_LOCAL_BUILD=1` (self-signed local APK/IPA). */
export function isLocalBuildFlag(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase()
  return normalized === '1' || normalized === 'true'
}

/** Selects the update channel for this binary; local builds silence official store/GitHub prompts. */
export function selectAppUpdateChannel(args: {
  platform: string
  isGooglePlayInstall: boolean
  isRetiredGithubAndroidApp: boolean
  localBuild: boolean
}): AppUpdateChannel {
  if (args.localBuild) {
    return 'none'
  }
  if (args.platform === 'android') {
    if (args.isGooglePlayInstall) {
      return 'none'
    }
    return args.isRetiredGithubAndroidApp ? 'github-retired' : 'github-android'
  }
  if (args.platform === 'ios') {
    return 'app-store'
  }
  return 'none'
}
