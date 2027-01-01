// What the Auto panel and History show about Auto mode. Nothing here calls a service.
// What Auto would try comes from the main process (see chooseAttempts in auto.ts).
import { fullName, matchInstalled, onDevice, runsRemotely, type Attempt, type Available, type Skip } from './auto'
import { SPOKEN_LANGUAGES, languageName } from './languages'
import { AI_PROVIDERS, OPEN_MODELS, aiProvider, type AiProviderId } from './providers'
import type { HistoryEntry, Settings } from './types'

type TextKey =
  | 'auto.rowLocal'
  | 'auto.rowAccount'
  | 'auto.rowServer'
  | 'auto.rowUsual'
  | 'auto.rowBasic'
  | 'auto.rowNothing'
  | 'auto.rowMissing'
  | 'auto.rowChecking'
  | 'auto.rowFailed'
  | 'auto.rowUnreachable'
type Say = (key: TextKey, vars?: Record<string, string>) => string

export interface AutoRow {
  language: string
  label: string // what would clean up this language right now
  pinned: boolean
  pinIgnored: boolean // pinned, but that model can't be used right now
  pinName?: string
  note?: string // Auto's first choice has just failed: says so; the label names what is used meanwhile
}

// What the rows are drawn from besides the settings.
export interface RowFacts {
  available?: Available // the latest read of what is there to use
  unreachable?: Record<string, Skip> // by language: a first choice that has just failed
  failed?: boolean // what Auto would try could not be read
}

const isLanguage = (code: string): boolean => code !== 'auto' && SPOKEN_LANGUAGES.some((l) => l.code === code)
const codeOf = (language: string): string => language.split('-')[0].toLowerCase()

// The languages dictated in most recently, newest first, at most six.
export function recentLanguages(history: Pick<HistoryEntry, 'createdAt' | 'language'>[]): string[] {
  const newest = [...history].sort((a, b) => b.createdAt - a.createdAt).map((h) => codeOf(h.language || ''))
  return [...new Set(newest.filter(isLanguage))].slice(0, 6)
}

const onComputer = (settings: Settings, provider: AiProviderId, model: string): boolean => onDevice(settings, provider) && !runsRemotely(model)

// Is the usual service somewhere that "only models on my computer" rules out?
export function usualLeavesComputer(settings: Settings): boolean {
  const { provider, models } = settings.ai
  return !onComputer(settings, provider, models[provider] || aiProvider(provider).defaultModel)
}

// Is this service or model there to be used? Without the latest read, only saved keys can be checked.
function ready(settings: Settings, provider: AiProviderId, model: string, available?: Available): boolean {
  if (provider === 'local' || provider === 'custom') {
    if (!available) return true
    const installed = provider === 'local' ? available.localModels : available.customModels
    return installed.some((m) => fullName(provider, m) === fullName(provider, model))
  }
  if (provider === 'apple') return available?.appleReady ?? true
  return !!(available ? available.keys[provider] : settings.savedKeys[provider])
}

// No key, Apple Intelligence not ready, or an open-source server with no models (or not running).
// An installed name isn't compared: some servers answer to names they don't list.
function cannotRun(settings: Settings, { provider, model }: Attempt, available?: Available): boolean {
  if (provider === 'local') return !!available && !available.localModels.length
  if (provider === 'custom') return false
  return !ready(settings, provider, model, available)
}

// "Qwen (qwen3:8b)" for a well-known open-source model, otherwise the installed name.
function modelName(model: string): string {
  const known = OPEN_MODELS.find((m) => matchInstalled(m.id, [model]))
  return known ? `${known.name} (${model})` : model
}

function describe(settings: Settings, { provider, model }: Attempt, say: Say): string {
  const { name } = aiProvider(provider)
  if (provider === 'apple') return say('auto.rowLocal', { model: name })
  if (provider === 'local' || provider === 'custom') {
    const shown = provider === 'local' ? modelName(model) : model || name
    return onComputer(settings, provider, model) ? say('auto.rowLocal', { model: shown }) : say('auto.rowServer', { model: shown, name })
  }
  return say('auto.rowAccount', { name })
}

// The usual open-source model, when the server is running but doesn't have it. Ollama and LM Studio
// refuse a model they don't list, so cleanup would end with the basic rules.
function notInstalled(settings: Settings, { provider, model }: Attempt, available?: Available): boolean {
  return provider === 'local' && !!available && available.localModels.length > 0 && !ready(settings, provider, model, available)
}

// One row per language: the spoken-language setting first, then the others asked for.
export function autoRows(settings: Settings, languages: string[], picks: Record<string, Attempt[]>, say: Say, facts: RowFacts = {}): AutoRow[] {
  const { available, unreachable = {}, failed = false } = facts
  const codes = [...new Set([settings.spokenLanguage, ...languages].map(codeOf).filter(isLanguage))]
  return codes.map((language) => {
    const pin = settings.ai.auto.pins[language]
    const pinName = pin && `${aiProvider(pin.provider).name} · ${pin.model}`
    const attempts = picks[language]
    if (!attempts) return { language, label: say(failed ? 'auto.rowFailed' : 'auto.rowChecking'), pinned: !!pin, pinIgnored: false, pinName }

    const first = attempts[0]
    const pinIgnored =
      !!pin &&
      !(
        first &&
        first.provider === pin.provider &&
        fullName(first.provider, first.model) === fullName(pin.provider, pin.model) &&
        !settings.ai.auto.excluded.includes(pin.provider) &&
        ready(settings, pin.provider, pin.model, available)
      )

    let label: string
    if (!first) label = say('auto.rowBasic')
    // A usual service that can't clean anything leaves the basic cleanup.
    else if (!first.auto && cannotRun(settings, first, available))
      label = say('auto.rowNothing')
    else if (!first.auto && notInstalled(settings, first, available)) label = say('auto.rowMissing', { model: first.model })
    // Auto's own choice, which may also be the usual service: it is simply named.
    else if (first.auto || first.top || (pin && !pinIgnored)) label = describe(settings, first, say)
    else label = say('auto.rowUsual', { name: describe(settings, first, say) })

    const failedPick = unreachable[language]
    const note = failedPick && say('auto.rowUnreachable', { name: aiProvider(failedPick.provider).name })
    return { language, label, pinned: !!pin, pinIgnored, pinName, ...(note ? { note } : {}) }
  })
}

export interface PinChoice {
  provider: AiProviderId
  name: string
  models: string[]
}

// What a language can be pinned to: only what is there right now and what the scope allows.
export function pinChoices(settings: Settings, available: Available): PinChoice[] {
  const { scope, excluded } = settings.ai.auto
  const anywhere = scope === 'any'
  return AI_PROVIDERS.flatMap((p) => {
    if (excluded.includes(p.id) || (!anywhere && !onDevice(settings, p.id))) return []
    let models: string[]
    if (p.id === 'local' || p.id === 'custom') {
      models = p.id === 'local' ? available.localModels : available.customModels
      if (!anywhere) models = models.filter((m) => !runsRemotely(m))
    } else if (p.id === 'apple') models = available.appleReady ? [p.defaultModel] : []
    else models = available.keys[p.id] ? [...new Set([settings.ai.models[p.id] || p.defaultModel, ...p.suggestedModels])] : []
    return models.length ? [{ provider: p.id, name: p.name, models }] : []
  })
}

// The services with an on/off switch for Auto. Under "only my computer" only the ones on this computer
// are listed, so one switched off earlier can be switched back on.
export function switchChoices(settings: Settings, available?: Available): { id: AiProviderId; name: string; on: boolean }[] {
  const { scope, excluded } = settings.ai.auto
  return AI_PROVIDERS.filter((p) => {
    const here = onDevice(settings, p.id)
    if (scope !== 'any' && !here) return false
    // Connected: a saved key, or a custom server that lists models. Anything switched off here stays listed.
    const connected = p.id === 'custom' ? !!available?.customModels.length : p.needsKey && !!settings.savedKeys[p.id]
    return connected || (here && excluded.includes(p.id))
  }).map((p) => ({ id: p.id, name: p.name, on: !excluded.includes(p.id) }))
}

// The service and model History names for a cleaned dictation. Apple Intelligence's "system" is not a model name.
export function cleanedByParts({ provider, model }: NonNullable<HistoryEntry['cleanupBy']>): { name: string; model: string } {
  return { name: AI_PROVIDERS.find((p) => p.id === provider)?.name ?? provider, model: model === 'system' ? '' : model }
}

