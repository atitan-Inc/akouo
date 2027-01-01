// What Auto mode can use right now: saved keys, Apple Intelligence, and the models the open-source
// and custom servers have installed. Read ahead of time, so a dictation never waits for it.
import { onDevice, type Available } from '@shared/auto'
import { AI_PROVIDERS, aiProvider, urlFor } from '@shared/providers'
import type { Settings } from '@shared/types'
import { joinUrl } from './ai'
import { appleStatus } from './apple'
import { getSecret } from './store'

let current: Available = { keys: {}, appleReady: false, localModels: [], customModels: [] }
let latest = 0 // the newest read wins, even if an older one finishes after it

export function currentAvailable(): Available {
  return current
}

async function installedModels(settings: Settings, id: 'local' | 'custom'): Promise<string[]> {
  // With "only models on my computer", a server somewhere else isn't even asked for its list.
  if (settings.ai.auto.scope !== 'any' && !onDevice(settings, id)) return []
  try {
    const key = getSecret(id)
    const res = await fetch(joinUrl(urlFor(settings, aiProvider(id)), 'models'), {
      headers: key ? { authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(3000)
    })
    if (!res.ok) return []
    const data = (await res.json()) as { data?: { id?: string }[] }
    return (data.data ?? []).map((m) => m.id ?? '').filter(Boolean)
  } catch {
    return []
  }
}

export async function refreshAvailable(settings: Settings): Promise<Available> {
  const read = ++latest
  const [apple, localModels, customModels] = await Promise.all([
    appleStatus().catch(() => null),
    installedModels(settings, 'local'),
    installedModels(settings, 'custom')
  ])
  const keys: Available['keys'] = {}
  for (const p of AI_PROVIDERS) if (getSecret(p.id)) keys[p.id] = true
  const found: Available = { keys, appleReady: !!apple?.available, localModels, customModels }
  if (read === latest) current = found
  return found
}
