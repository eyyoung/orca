// Tests EXPO_PUBLIC_ORCA_LOCAL_BUILD=1 update mute switch while keeping default dev.orca.app behavior unchanged.
import { describe, expect, it } from 'vitest'
import { isLocalBuildAppUpdateMuted, resolveAppUpdateSourceFor } from './app-update-policy'

describe('Stage 5 local build app-update mute switch', () => {
  it('only mutes when EXPO_PUBLIC_ORCA_LOCAL_BUILD is strictly "1"', () => {
    expect(isLocalBuildAppUpdateMuted(undefined)).toBe(false)
    expect(isLocalBuildAppUpdateMuted('')).toBe(false)
    expect(isLocalBuildAppUpdateMuted('0')).toBe(false)
    expect(isLocalBuildAppUpdateMuted('true')).toBe(false)
    expect(isLocalBuildAppUpdateMuted('1')).toBe(true)
  })

  it('skips GitHub Releases update source on local Android build while keeping default behavior intact', () => {
    const defaultAndroid = resolveAppUpdateSourceFor({
      os: 'android',
      isGooglePlayInstall: false,
      isRetiredGithubAndroidApp: false,
      localBuildMuted: false
    })
    expect(defaultAndroid).not.toBeNull()

    const localBuildAndroid = resolveAppUpdateSourceFor({
      os: 'android',
      isGooglePlayInstall: false,
      isRetiredGithubAndroidApp: false,
      localBuildMuted: true
    })
    expect(localBuildAndroid).toBeNull()

    const playStoreAndroid = resolveAppUpdateSourceFor({
      os: 'android',
      isGooglePlayInstall: true,
      isRetiredGithubAndroidApp: false,
      localBuildMuted: false
    })
    expect(playStoreAndroid).toBeNull()

    const defaultIos = resolveAppUpdateSourceFor({
      os: 'ios',
      isGooglePlayInstall: false,
      isRetiredGithubAndroidApp: false,
      localBuildMuted: false
    })
    expect(defaultIos).not.toBeNull()
  })
})
