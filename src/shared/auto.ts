// Auto mode: picks which AI model cleans up a dictation, from the language spoken and what the person has.
// Nothing here calls a service; it only returns what to try, in order.
import { aiProvider, urlFor, type AiProviderId } from './providers'
import { DEFAULT_ROUTE, routeFor, type Candidate } from './routing'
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
  auto: boolean // chosen by Auto, not the person's usual service (tried first, with a shorter time limit)
  top?: true // the usual service, and also what Auto itself would choose for this language
}

// A service and model Auto leaves out for now, because an attempt with it has just failed.
export type Skip = Pick<Attempt, 'provider' | 'model'>

// The language cleanup chooses a model by and writes by. Speech the engine already translated reaches
// the AI as English; signed text is never translated. Cleanup, the Apple warm-up and the Auto panel all ask here.
export function cleanupLanguage(settings: Pick<Settings, 'translateToEnglish'>, language: string, signed = false): { language: string; translated: boolean } {
  const translated = !!settings.translateToEnglish && !signed
  return { language: translated ? 'en' : language, translated }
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

const skipped = (skip: Skip[], provider: AiProviderId, model: string): boolean =>
  skip.some((s) => s.provider === provider && fullName(provider, s.model) === fullName(provider, model))

// The candidate as it would be tried (with the installed model's real name), or null if it can't be used.
function usable(settings: Settings, { provider, model }: Candidate, available: Available, pinned: boolean, skip: Skip[]): Attempt | null {
  if (settings.ai.auto.excluded.includes(provider)) return null
  if (deviceOnly(settings) && !onDevice(settings, provider)) return null

  if (provider === 'local' || provider === 'custom') {
    let installed = (provider === 'local' ? available.localModels : available.customModels).filter((m) => !skipped(skip, provider, m))
    if (deviceOnly(settings)) installed = installed.filter((m) => !runsRemotely(m))
    // A pin names one installed model; a ranked entry names a family.
    const found = pinned
      ? installed.find((m) => fullName(provider, m) === fullName(provider, model))
      : matchInstalled(model, installed, settings.ai.models[provider])
    return found ? { provider, model: found, auto: true } : null
  }

  if (provider === 'apple') return available.appleReady && !skipped(skip, provider, model) ? { provider, model, auto: true } : null
  // For a cloud service the table names the service; the model is the one the person chose for it, if any.
  const chosen = pinned ? model : settings.ai.models[provider] || model
  return available.keys[provider] && !skipped(skip, provider, chosen) ? { provider, model: chosen, auto: true } : null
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

export interface ChooseOptions {
  offline?: boolean // no cloud service can be reached: only what is on this computer
  skip?: Skip[] // what Auto should leave out for now
}

// What to try for one dictation, in order: at most two attempts. Empty means basic cleanup.
// The usual service is never left out because it failed. The last argument may be just the skip list.
export function chooseAttempts(settings: Settings, language: string, available: Available, options: Skip[] | ChooseOptions = {}): Attempt[] {
  const { offline = false, skip = [] } = Array.isArray(options) ? { skip: options } : options
  const chosen = choose(settings, language, available, offline, skip)
  // Leaving out what has just failed must never leave nothing to try: a model that failed a few
  // minutes ago is still a better try than none. (Offline with one model on the computer; or
  // "only my computer" with a usual service that is not on it.) The same rules about what may
  // leave the computer apply to this second look.
  return chosen.length || !skip.length ? chosen : choose(settings, language, available, offline, [])
}

function choose(settings: Settings, language: string, available: Available, offline: boolean, skip: Skip[]): Attempt[] {
  if (!offline) return ranked(settings, language, available, skip)

  // Offline is "only models on my computer", with Auto, for this one dictation.
  const here: Settings = { ...settings, ai: { ...settings.ai, auto: { ...settings.ai.auto, on: true, scope: 'device' } } }
  const usual = usualAttempt(here)
  const ready = !!usual && isThere(usual, available)
  // With Auto off, a usual service that is already on this computer carries on as it does online.
  if (usual && ready && !settings.ai.auto.on) return [usual]
  // An unknown language still gets a model on the computer, from the list for every other language.
  // A usual service that isn't there (closed, not ready) makes way for one that is.
  const attempts = ranked(here, language, available, skip, DEFAULT_ROUTE).filter((a) => ready || !usual || !sameModel(a, usual))
  if (attempts.length) return attempts
  const any = lastResort(here, available, skip)
  if (any) return [any]
  // Nothing else: the usual service is still tried, in case it answers after all.
  return usual ? [usual] : []
}

// Is this on-computer model there to be asked right now?
function isThere({ provider, model }: Attempt, available: Available): boolean {
  if (provider === 'apple') return available.appleReady
  const installed = provider === 'local' ? available.localModels : available.customModels
  return installed.some((m) => fullName(provider, m) === fullName(provider, model))
}

// Offline, when no list names anything there is: whatever model is on the computer. The person's own
// open-source model, then Apple Intelligence, then the first installed one.
function lastResort(settings: Settings, available: Available, skip: Skip[]): Attempt | null {
  const own = settings.ai.models.local
  const candidates: Candidate[] = [
    ...(own ? [{ provider: 'local' as const, model: own }] : []),
    { provider: 'apple', model: aiProvider('apple').defaultModel },
    ...available.localModels.map((model) => ({ provider: 'local' as const, model })),
    ...available.customModels.map((model) => ({ provider: 'custom' as const, model }))
  ]
  for (const candidate of candidates) {
    // An embedding model can't clean up text.
    if (/embed/i.test(candidate.model)) continue
    // Only what is there, on this computer, not switched off and not just failed.
    const found = usable(settings, candidate, available, true, skip)
    if (found) return found
  }
  return null
}

function ranked(settings: Settings, language: string, available: Available, skip: Skip[], unknown: Candidate[] = []): Attempt[] {
  const usual = usualAttempt(settings)
  const fallback = usual ? [usual] : []
  if (!settings.ai.auto.on) return fallback

  const code = language.split('-')[0].toLowerCase()
  const route = routeFor(code)
  const candidates = route.length ? route : unknown
  if (!candidates.length) return fallback

  const pin = Object.hasOwn(settings.ai.auto.pins, code) ? settings.ai.auto.pins[code] : undefined
  let pick = pin ? usable(settings, pin, available, true, skip) : null
  for (const candidate of candidates) {
    if (pick) break
    pick = usable(settings, candidate, available, false, skip)
  }

  if (!pick) return fallback
  if (!usual) return [pick]
  // The same model as the usual service is tried once, with the usual service's longer time limit.
  return sameModel(pick, usual) ? [{ ...usual, top: true }] : [pick, usual]
}

export interface AutoAnswer {
  picks: Record<string, Attempt[]> // by language asked about
  unreachable: Record<string, Skip> // languages whose first choice has just failed, and what that choice was
  offline?: true // the computer is offline: the picks are what is on it
}

// What the Auto panel is told: for each language, what cleanup would try right now. Offline, that
// is what is on the computer, exactly as a dictation made now would get.
export function autoAnswer(settings: Settings, languages: string[], available: Available, skip: Skip[] = [], offline = false): AutoAnswer {
  const answer: AutoAnswer = { picks: {}, unreachable: {}, ...(offline ? { offline: true as const } : {}) }
  for (const asked of languages) {
    const { language } = cleanupLanguage(settings, asked)
    const attempts = chooseAttempts(settings, language, available, { offline, skip })
    answer.picks[asked] = attempts
    if (!skip.length) continue
    const [first] = chooseAttempts(settings, language, available, { offline })
    if (first?.auto && !(attempts[0] && sameModel(first, attempts[0]) && attempts[0].auto)) answer.unreachable[asked] = { provider: first.provider, model: first.model }
  }
  return answer
}
