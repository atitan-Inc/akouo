// What Auto mode can use right now: saved keys, Apple Intelligence, and the models the open-source
// and custom servers have installed. Read ahead of time, so a dictation never waits for it.
import { onDevice, type Available } from '@shared/auto'
import { AI_PROVIDERS, aiProvider, urlFor } from '@shared/providers'
import type { Settings } from '@shared/types'
import { joinUrl, stayHere } from './ai'
import { appleStatus } from './apple'
import { getSecret } from './store'

const STALE_MS = 30_000 // a read older than this is done again when a recording starts

let current: Available = { keys: {}, appleReady: false, localModels: [], customModels: [] }
let latest = 0 // the newest read wins, even if an older one finishes after it
let readAt = 0 // when the newest read began

export function currentAvailable(): Available {
  return current
}

// With "only models on my computer", a server somewhere else isn't even asked for its list.
const mayAsk = (settings: Settings, id: 'local' | 'custom'): boolean => settings.ai.auto.scope === 'any' || onDevice(settings, id)

async function installedModels(settings: Settings, id: 'local' | 'custom'): Promise<string[]> {
  if (!mayAsk(settings, id)) return []
  try {
    const key = getSecret(id)
    const url = joinUrl(urlFor(settings, aiProvider(id)), 'models')
    const res = await fetch(url, {
      headers: key ? { authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(3000),
      ...stayHere(url)
    })
    if (!res.ok) return []
    const data = (await res.json()) as { data?: { id?: string }[] }
    return (data.data ?? []).map((m) => m.id ?? '').filter(Boolean)
  } catch {
    return []
  }
}

export async function refreshAvailable(settings: Settings, now = Date.now()): Promise<Available> {
  const read = ++latest
  readAt = now
  const keys: Available['keys'] = {}
  for (const p of AI_PROVIDERS) if (getSecret(p.id)) keys[p.id] = true
  // Saved keys are known at once. The lists read last time stay in use while the servers are asked again.
  current = {
    keys,
    appleReady: current.appleReady,
    localModels: mayAsk(settings, 'local') ? current.localModels : [],
    customModels: mayAsk(settings, 'custom') ? current.customModels : []
  }
  const [apple, localModels, customModels] = await Promise.all([
    appleStatus().catch(() => null),
    installedModels(settings, 'local'),
    installedModels(settings, 'custom')
  ])
  const found: Available = { keys, appleReady: !!apple?.available, localModels, customModels }
  if (read === latest) current = found
  return found
}

// When a recording starts: a server opened after akouo (Ollama, LM Studio) is noticed for the dictations
// that follow. Nothing waits for the read. True when a read was started.
export function refreshIfStale(settings: Settings, now = Date.now()): boolean {
  if (settings.cleanupMode !== 'ai' || now - readAt <= STALE_MS) return false
  void refreshAvailable(settings, now).catch(() => {})
  return true
}

// When akouo opens: only someone who uses AI cleanup needs the read. Otherwise it happens when
// AI cleanup is turned on or Connections opens.
export function refreshAtLaunch(settings: Settings): boolean {
  if (settings.cleanupMode !== 'ai') return false
  void refreshAvailable(settings).catch(() => {})
  return true
}
