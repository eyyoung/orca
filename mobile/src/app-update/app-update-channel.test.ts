import { describe, expect, it } from 'vitest'
import { isLocalBuildFlag, selectAppUpdateChannel } from './app-update-channel'

describe('app-update-channel', () => {
  it('recognizes EXPO_PUBLIC_ORCA_LOCAL_BUILD truthy values only', () => {
    expect(isLocalBuildFlag('1')).toBe(true)
    expect(isLocalBuildFlag('true')).toBe(true)
    expect(isLocalBuildFlag(' TRUE ')).toBe(true)
    expect(isLocalBuildFlag('0')).toBe(false)
    expect(isLocalBuildFlag('false')).toBe(false)
    expect(isLocalBuildFlag('')).toBe(false)
    expect(isLocalBuildFlag(undefined)).toBe(false)
  })

  it('silences official update channels when localBuild is enabled', () => {
    expect(
      selectAppUpdateChannel({
        platform: 'android',
        isGooglePlayInstall: false,
        isRetiredGithubAndroidApp: false,
        localBuild: true
      })
    ).toBe('none')
    expect(
      selectAppUpdateChannel({
        platform: 'ios',
        isGooglePlayInstall: false,
        isRetiredGithubAndroidApp: false,
        localBuild: true
      })
    ).toBe('none')
  })

  it('preserves official Android, Play Store, retired GitHub, and iOS channels when not local', () => {
    expect(
      selectAppUpdateChannel({
        platform: 'android',
        isGooglePlayInstall: false,
        isRetiredGithubAndroidApp: false,
        localBuild: false
      })
    ).toBe('github-android')
    expect(
      selectAppUpdateChannel({
        platform: 'android',
        isGooglePlayInstall: false,
        isRetiredGithubAndroidApp: true,
        localBuild: false
      })
    ).toBe('github-retired')
    expect(
      selectAppUpdateChannel({
        platform: 'android',
        isGooglePlayInstall: true,
        isRetiredGithubAndroidApp: false,
        localBuild: false
      })
    ).toBe('none')
    expect(
      selectAppUpdateChannel({
        platform: 'ios',
        isGooglePlayInstall: false,
        isRetiredGithubAndroidApp: false,
        localBuild: false
      })
    ).toBe('app-store')
    expect(
      selectAppUpdateChannel({
        platform: 'web',
        isGooglePlayInstall: false,
        isRetiredGithubAndroidApp: false,
        localBuild: false
      })
    ).toBe('none')
  })
})
