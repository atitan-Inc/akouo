import { basicCleanup, buildCleanupPrompt, sanitizeModelOutput } from '@shared/text'
import { chooseAttempts, cleanupLanguage, type Attempt } from '@shared/auto'
import { aiProvider } from '@shared/providers'
import type { HistoryEntry, Settings } from '@shared/types'
import { chat } from './ai'
import { currentAvailable, refreshAvailable } from './available'
import { failedJustNow, noteFailure } from './failures'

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
export function attemptsFor(settings: Settings, language: string, signed = false): Attempt[] {
  return chooseAttempts(settings, cleanupLanguage(settings, language, signed).language, currentAvailable(), failedJustNow())
}

// The language the next dictation will most likely be in: the spoken-language setting, or, when that is
// "Auto-detect", the language of the last dictation.
export function likelyLanguage(settings: Settings, lastLanguage: string): string {
  const set = settings.spokenLanguage
  return set && set !== 'auto' ? set : lastLanguage
}

// The instructions to load into Apple's model while the person talks, or null when Apple would not be asked first.
// Apple's helper reuses a warm session only for the very same instructions.
export function warmInstructions(settings: Settings, lastLanguage: string): string | null {
  if (settings.cleanupMode !== 'ai') return null
  const language = likelyLanguage(settings, lastLanguage)
  if (attemptsFor(settings, language)[0]?.provider !== 'apple') return null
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
export async function cleanup(settings: Settings, raw: string, language: string, signed = false): Promise<CleanupResult> {
  if (settings.cleanupMode === 'off') return { text: raw.trim() }
  const basic = basicCleanup(raw, language, settings.replacements, signed)
  if (!needsAi(settings, basic)) return { text: basic }
  const attempts = attemptsFor(settings, language, signed)
  if (!attempts.length) return { text: basic, note: 'No model on this computer was available, so the basic cleanup was used.' }

  const system = instructionsFor(settings, language, signed)
  let note = ''
  let reread = false
  for (const [i, { provider, model, auto }] of attempts.entries()) {
    // Auto's pick gets the short limit only when the usual service is waiting behind it.
    const hurry = auto && i < attempts.length - 1
    try {
      const options = { model, ...(hurry ? { timeoutMs: AUTO_TIMEOUT_MS } : {}) }
      const clean = sanitizeModelOutput(await chat(settings, provider, system, `<dictation>\n${basic}\n</dictation>`, options))
      // A model that answers instead of editing tends to write far more than was said.
      if (clean && clean.length <= basic.length * 3 + 200) return { text: clean, by: { provider, model } }
      note = 'The AI reply looked off, so the basic cleanup was used.'
      if (auto) noteFailure({ provider, model })
    } catch (e) {
      // Auto leaves this service and model alone for a while, so the next dictations don't wait on it.
      if (auto) noteFailure({ provider, model })
      note = `${aiProvider(provider).name} cleanup didn't run: ${(e as Error).message} Basic cleanup was used instead.`
      // The server may have closed or the model been removed: read what it has again, for next time.
      if (settings.ai.auto.on && (provider === 'local' || provider === 'custom') && !reread) {
        reread = true
        void refreshAvailable(settings)
      }
    }
  }
  return { text: basic, note }
}

// Cleans a History entry again from what was first said or signed.
export function recleanup(settings: Settings, entry: Pick<HistoryEntry, 'rawText' | 'language' | 'engine'>): Promise<CleanupResult> {
  return cleanup(settings, entry.rawText, entry.language, entry.engine === 'sign')
}
