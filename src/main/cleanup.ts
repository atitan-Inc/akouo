import { basicCleanup, buildCleanupPrompt, sanitizeModelOutput } from '@shared/text'
import { chooseAttempts } from '@shared/auto'
import { aiProvider } from '@shared/providers'
import type { HistoryEntry, Settings } from '@shared/types'
import { chat } from './ai'
import { currentAvailable, refreshAvailable } from './available'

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
  // Speech the engine already translated reaches the AI as English. Signed text is never translated.
  const translated = settings.translateToEnglish && !signed
  const written = translated ? 'en' : language
  const attempts = chooseAttempts(settings, written, currentAvailable())
  if (!attempts.length) return { text: basic, note: 'No model on this computer was available, so the basic cleanup was used.' }

  const system = cleanupPrompt(settings, written, translated)
  let note = ''
  let reread = false
  for (const { provider, model, auto } of attempts) {
    try {
      const options = { model, ...(auto ? { timeoutMs: AUTO_TIMEOUT_MS } : {}) }
      const clean = sanitizeModelOutput(await chat(settings, provider, system, `<dictation>\n${basic}\n</dictation>`, options))
      // A model that answers instead of editing tends to write far more than was said.
      if (clean && clean.length <= basic.length * 3 + 200) return { text: clean, by: { provider, model } }
      note = 'The AI reply looked off, so the basic cleanup was used.'
    } catch (e) {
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
