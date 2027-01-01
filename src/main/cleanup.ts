import { basicCleanup, buildCleanupPrompt, sanitizeModelOutput } from '@shared/text'
import { chooseAttempts, cleanupLanguage, matchInstalled, onDevice, runsRemotely, type Attempt } from '@shared/auto'
import { OPEN_MODELS, aiProvider } from '@shared/providers'
import type { HistoryEntry, Settings } from '@shared/types'
import { chat, type AiError } from './ai'
import { currentAvailable, refreshAvailable } from './available'
import { failedJustNow, noteFailure } from './failures'
import { systemOnline, type IsOnline } from './online'
import { say } from './say'

const AUTO_TIMEOUT_MS = 20_000 // how long Auto's pick gets before the usual service is asked

export interface CleanupResult {
  text: string
  note?: string // shown to the person when AI cleanup couldn't run
  by?: HistoryEntry['cleanupBy'] // set only when an AI model wrote the final text
}

// Turns raw speech-to-text into finished text.
// off   = exactly what was said
// basic = offline rules (fillers, spacing, capitals, dictionary, "new line")
// ai    = basic rules, then the AI service picked in Connections, or the one Auto picks for the language
export function cleanupPrompt(settings: Settings, language = settings.spokenLanguage, translated = false): string {
  return buildCleanupPrompt({
    customPrompt: settings.ai.customPrompt,
    vocabulary: settings.vocabulary,
    outputLanguage: settings.outputLanguage,
    language,
    translated
  })
}

// The instructions for one dictation in `language`. Cleanup and the Apple warm-up both build them here,
// so what is warmed is word for word what cleanup sends.
export function instructionsFor(settings: Settings, language: string, signed = false): string {
  const { language: written, translated } = cleanupLanguage(settings, language, signed)
  return cleanupPrompt(settings, written, translated)
}

// What cleanup would try for a dictation in `language`, leaving out what Auto has just seen fail.
export function attemptsFor(settings: Settings, language: string, signed = false, offline = false): Attempt[] {
  const options = { offline, skip: failedJustNow() }
  return chooseAttempts(settings, cleanupLanguage(settings, language, signed).language, currentAvailable(), options)
}

// Does text sent on this attempt stay on the computer?
const staysHere = (settings: Settings, { provider, model }: Attempt): boolean => onDevice(settings, provider) && !runsRemotely(model)

// The History note for a dictation that a model on the computer cleaned because of a lost connection.
// `unreached` names the one service that couldn't be reached; without it, there was no network at all.
function offlineNote(settings: Settings, { provider, model }: Attempt, unreached?: string): string {
  const known = OPEN_MODELS.find((m) => matchInstalled(m.id, [model]))
  const name = provider === 'apple' ? aiProvider(provider).name : (known?.name ?? (model || aiProvider(provider).name))
  return unreached
    ? say(settings.uiLanguage, 'offline.cleanedUnreached', { name: unreached, model: name })
    : say(settings.uiLanguage, 'offline.cleaned', { model: name })
}

// The language the next dictation will most likely be in: the spoken-language setting, or, when that is
// "Auto-detect", the language of the last dictation.
export function likelyLanguage(settings: Settings, lastLanguage: string): string {
  const set = settings.spokenLanguage
  return set && set !== 'auto' ? set : lastLanguage
}

// The instructions to load into Apple's model while the person talks, or null when Apple would not be asked first.
// Apple's helper reuses a warm session only for the very same instructions.
export function warmInstructions(settings: Settings, lastLanguage: string, isOnline: IsOnline = systemOnline): string | null {
  if (settings.cleanupMode !== 'ai') return null
  const language = likelyLanguage(settings, lastLanguage)
  if (attemptsFor(settings, language, false, !isOnline())[0]?.provider !== 'apple') return null
  return instructionsFor(settings, language)
}

// A word or three ("Sounds good.", "Thanks!") needs no AI: the basic rules are instant.
// (Translating into another language still needs the AI.)
export function needsAi(settings: Settings, basic: string): boolean {
  if (settings.cleanupMode !== 'ai' || !basic) return false
  const translating = settings.outputLanguage && settings.outputLanguage !== 'same'
  return translating || basic.split(/\s+/).length > 3
}

// `signed` text keeps every word (see basicCleanup).
export async function cleanup(settings: Settings, raw: string, language: string, signed = false, isOnline: IsOnline = systemOnline): Promise<CleanupResult> {
  if (settings.cleanupMode === 'off') return { text: raw.trim() }
  const basic = basicCleanup(raw, language, settings.replacements, signed)
  if (!needsAi(settings, basic)) return { text: basic }
  const offline = !isOnline()
  const planned = attemptsFor(settings, language, signed)
  let attempts = offline ? attemptsFor(settings, language, signed, true) : planned
  const offlineNone = () => say(settings.uiLanguage, 'offline.none')
  if (!attempts.length) return { text: basic, note: offline ? offlineNone() : 'No model on this computer was available, so the basic cleanup was used.' }

  const system = instructionsFor(settings, language, signed)
  let note = ''
  let reread = false
  // Set once being offline has changed who is asked; `unreached` is the service that couldn't be reached.
  let moved: { unreached?: string } | null = offline && planned[0] && !staysHere(settings, planned[0]) ? {} : null
  // At most two attempts: the list may be swapped part-way, but never grows past two.
  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i]
    const { provider, model, auto } = attempt
    // Auto's pick gets the short limit only when the usual service is waiting behind it.
    const hurry = auto && i < attempts.length - 1
    try {
      const options = { model, ...(hurry ? { timeoutMs: AUTO_TIMEOUT_MS } : {}) }
      const clean = sanitizeModelOutput(await chat(settings, provider, system, `<dictation>\n${basic}\n</dictation>`, options))
      // A model that answers instead of editing tends to write far more than was said.
      if (clean && clean.length <= basic.length * 3 + 200) {
        const said = moved && staysHere(settings, attempt) ? { note: offlineNote(settings, attempt, moved.unreached) } : {}
        return { text: clean, by: { provider, model }, ...said }
      }
      note = 'The AI reply looked off, so the basic cleanup was used.'
      if (auto) noteFailure({ provider, model })
    } catch (e) {
      const noNetwork = !isOnline()
      const lost = !staysHere(settings, attempt) && (noNetwork || !!(e as AiError).unreachable)
      // Auto leaves this service and model alone for a while, so the next dictations don't wait on it.
      // Not when the connection was the trouble; a server of the person's own is still left alone.
      if (auto && !(lost && (noNetwork || (provider !== 'local' && provider !== 'custom')))) noteFailure({ provider, model })
      note = `${aiProvider(provider).name} cleanup didn't run: ${(e as Error).message} Basic cleanup was used instead.`
      // The server may have closed or the model been removed: read what it has again, for next time.
      if (settings.ai.auto.on && (provider === 'local' || provider === 'custom') && !reread) {
        reread = true
        void refreshAvailable(settings)
      }
      if (!lost) continue
      // A model on the computer goes ahead of any other cloud service.
      const next = attempts[i + 1]
      const here = next && staysHere(settings, next) ? next : attemptsFor(settings, language, signed, true)[0]
      if (here) attempts = [...attempts.slice(0, i + 1), here].slice(0, 2)
      else if (noNetwork) {
        // Nothing on the computer can stand in: say it was being offline, not the service's fault.
        note = offlineNone()
        break
      }
      moved = { unreached: noNetwork ? undefined : aiProvider(provider).name }
    }
  }
  // Offline from the start and the model on the computer did not manage it: say so in plain words.
  return { text: basic, note: offline ? offlineNone() : note }
}

// Cleans a History entry again from what was first said or signed. What was said about turning the
// speech into text still holds, so that part of the note stays.
export async function recleanup(settings: Settings, entry: Pick<HistoryEntry, 'rawText' | 'language' | 'engine' | 'speechNote'>): Promise<CleanupResult> {
  const result = await cleanup(settings, entry.rawText, entry.language, entry.engine === 'sign')
  const note = [entry.speechNote, result.note].filter(Boolean).join(' ')
  return note ? { ...result, note } : result
}
