// Auto mode: picks which AI model cleans up a dictation, from the language spoken and what the person has.
// Nothing here calls a service; it only returns what to try, in order.
import { aiProvider, urlFor, type AiProviderId } from './providers'
import { routeFor, type Candidate } from './routing'
import type { Settings } from './types'

export interface Available {
  keys: Partial<Record<AiProviderId, boolean>> // services with a saved key
  appleReady: boolean
  localModels: string[] // installed on the open-source server (Ollama or LM Studio)
  customModels: string[] // offered by the custom server
}

export interface Attempt {
  provider: AiProviderId
  model: string
  auto: boolean // chosen by Auto (gets the shorter time limit), not the person's usual service
}

// Is this an address on this computer?
export function isLoopback(url: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)
  } catch {
    return false
  }
}

// Does text sent to this service stay on the computer?
export function onDevice(settings: Settings, provider: AiProviderId): boolean {
  if (provider === 'apple') return true
  if (provider === 'local' || provider === 'custom') return isLoopback(urlFor(settings, aiProvider(provider)))
  return false
}

// Ollama marks models it runs on its own servers with "cloud", e.g. "qwen3:cloud" or "gpt-oss:120b-cloud".
export const runsRemotely = (model: string): boolean => /[:-]cloud(?=$|[:-])/i.test(model)

// "qwen/Qwen3-8B" and "qwen3-8b" are the same model to us.
const shortName = (name: string): string => name.slice(name.lastIndexOf('/') + 1).toLowerCase()

// The installed model that belongs to the wanted family, or null. The person's own model wins if it is one.
export function matchInstalled(wanted: string, installed: string[], preferred?: string): string | null {
  const family = shortName(wanted)
  const matches = installed.filter((name) => {
    const short = shortName(name)
    return short === family || short.startsWith(family + ':') || short.startsWith(family + '-')
  })
  if (preferred) {
    const full = preferred.toLowerCase()
    const own =
      matches.find((m) => m.toLowerCase() === full) ??
      matches.find((m) => shortName(m) === shortName(preferred)) ??
      matches.find((m) => shortName(m) === `${shortName(preferred)}:latest`)
    if (own) return own
  }
  return matches[0] ?? null
}

// Ollama reads a name without a tag as ":latest".
export const fullName = (provider: AiProviderId, model: string): string => (provider === 'local' && !model.includes(':') ? `${model}:latest` : model)

// Anything but an explicit "any" keeps text on the computer, including a damaged setting.
const deviceOnly = (settings: Settings): boolean => settings.ai.auto.scope !== 'any'

// The candidate as it would be tried (with the installed model's real name), or null if it can't be used.
function usable(settings: Settings, { provider, model }: Candidate, available: Available, pinned: boolean): Attempt | null {
  if (settings.ai.auto.excluded.includes(provider)) return null
  if (deviceOnly(settings) && !onDevice(settings, provider)) return null

  if (provider === 'local' || provider === 'custom') {
    let installed = provider === 'local' ? available.localModels : available.customModels
    if (deviceOnly(settings)) installed = installed.filter((m) => !runsRemotely(m))
    // A pin names one installed model; a ranked entry names a family.
    const found = pinned
      ? installed.find((m) => fullName(provider, m) === fullName(provider, model))
      : matchInstalled(model, installed, settings.ai.models[provider])
    return found ? { provider, model: found, auto: true } : null
  }

  const ready = provider === 'apple' ? available.appleReady : available.keys[provider]
  return ready ? { provider, model, auto: true } : null
}

// The person's usual service, unless using it would send text off the computer when that isn't allowed.
function usualAttempt(settings: Settings): Attempt | null {
  const { provider, models, auto } = settings.ai
  const model = models[provider] || aiProvider(provider).defaultModel
  if (auto.on && deviceOnly(settings) && (!onDevice(settings, provider) || runsRemotely(model))) return null
  return { provider, model, auto: false }
}

function sameModel(a: Attempt, b: Attempt): boolean {
  return a.provider === b.provider && fullName(a.provider, a.model) === fullName(b.provider, b.model)
}

// What to try for one dictation, in order: at most two attempts. Empty means basic cleanup.
export function chooseAttempts(settings: Settings, language: string, available: Available): Attempt[] {
  const usual = usualAttempt(settings)
  const fallback = usual ? [usual] : []
  if (!settings.ai.auto.on) return fallback

  const code = language.split('-')[0].toLowerCase()
  const ranked = routeFor(code)
  if (!ranked.length) return fallback

  const pin = settings.ai.auto.pins[code]
  let pick = pin ? usable(settings, pin, available, true) : null
  for (const candidate of ranked) {
    if (pick) break
    pick = usable(settings, candidate, available, false)
  }

  if (!pick) return fallback
  if (!usual) return [pick]
  // The same model as the usual service is tried once, with the usual service's longer time limit.
  return sameModel(pick, usual) ? [usual] : [pick, usual]
}
