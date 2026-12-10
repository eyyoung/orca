import AsyncStorage from '@react-native-async-storage/async-storage'
import * as z from 'zod'

export const SESSIONS_BOTS_COLLAPSED_KEY = 'orca:sessions:bots-collapsed:v1'
export const SESSIONS_COLLAPSED_PROJECTS_KEY = 'orca:sessions:collapsed-projects:v1'
export const SESSIONS_SHOW_PAUSED_BOTS_KEY = 'orca:sessions:show-paused-bots:v1'
export const SESSIONS_LAST_HOST_BY_PROJECT_KEY = 'orca:sessions:last-host-by-project:v1'

const booleanRecordSchema = z.record(z.string(), z.boolean())
const stringRecordSchema = z.record(z.string(), z.string())

async function loadBooleanPreference(key: string, fallback: boolean): Promise<boolean> {
  const raw = await AsyncStorage.getItem(key).catch(() => null)
  if (raw === 'true') {
    return true
  }
  if (raw === 'false') {
    return false
  }
  return fallback
}

async function saveBooleanPreference(key: string, value: boolean): Promise<void> {
  await AsyncStorage.setItem(key, value ? 'true' : 'false').catch(() => undefined)
}

export function loadBotsCollapsed(): Promise<boolean> {
  return loadBooleanPreference(SESSIONS_BOTS_COLLAPSED_KEY, false)
}

export function saveBotsCollapsed(collapsed: boolean): Promise<void> {
  return saveBooleanPreference(SESSIONS_BOTS_COLLAPSED_KEY, collapsed)
}

export function loadShowPausedBots(): Promise<boolean> {
  return loadBooleanPreference(SESSIONS_SHOW_PAUSED_BOTS_KEY, false)
}

export function saveShowPausedBots(show: boolean): Promise<void> {
  return saveBooleanPreference(SESSIONS_SHOW_PAUSED_BOTS_KEY, show)
}

export async function loadCollapsedProjects(): Promise<Record<string, boolean>> {
  const raw = await AsyncStorage.getItem(SESSIONS_COLLAPSED_PROJECTS_KEY).catch(() => null)
  if (!raw) {
    return {}
  }
  try {
    const parsed = booleanRecordSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

export async function saveCollapsedProjects(value: Record<string, boolean>): Promise<void> {
  await AsyncStorage.setItem(SESSIONS_COLLAPSED_PROJECTS_KEY, JSON.stringify(value)).catch(
    () => undefined
  )
}

export async function loadLastHostByProject(): Promise<Record<string, string>> {
  const raw = await AsyncStorage.getItem(SESSIONS_LAST_HOST_BY_PROJECT_KEY).catch(() => null)
  if (!raw) {
    return {}
  }
  try {
    const parsed = stringRecordSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

export async function saveLastHostByProject(value: Record<string, string>): Promise<void> {
  await AsyncStorage.setItem(SESSIONS_LAST_HOST_BY_PROJECT_KEY, JSON.stringify(value)).catch(
    () => undefined
  )
}
