import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'orca.custom.claudeSidebarMode'
const listeners = new Set<() => void>()

function readStoredMode(): boolean {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === 'classic') {
      return false
    }
    return true
  } catch {
    return true
  }
}

let cachedEnabled = readStoredMode()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): boolean {
  return cachedEnabled
}

export function isClaudeSidebarModeEnabled(): boolean {
  return cachedEnabled
}

export function setClaudeSidebarModeEnabled(enabled: boolean): void {
  if (cachedEnabled === enabled) {
    return
  }
  cachedEnabled = enabled
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? 'claude' : 'classic')
  } catch {
    // Ignore storage quota / privacy mode failures.
  }
  for (const listener of listeners) {
    listener()
  }
}

export function toggleClaudeSidebarMode(): void {
  setClaudeSidebarModeEnabled(!cachedEnabled)
}

export function useClaudeSidebarMode(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
