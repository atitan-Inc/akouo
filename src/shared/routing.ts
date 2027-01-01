// Which models Auto mode tries for each spoken language, best first.
// An entry is used only if the person has it: a saved key, Apple Intelligence, or an installed model.
import { SPOKEN_LANGUAGES } from './languages'
import type { AiProviderId } from './providers'

export interface Candidate {
  provider: AiProviderId
  model: string // for open-source models, the family name, e.g. "qwen3" also matches "qwen3:8b"
}

const qwen: Candidate = { provider: 'local', model: 'qwen3' }
const apple: Candidate = { provider: 'apple', model: 'system' }
const claude: Candidate = { provider: 'anthropic', model: 'claude-haiku-5-5' }
const chatgpt: Candidate = { provider: 'openai', model: 'gpt-6-luna' }
const gemini: Candidate = { provider: 'gemini', model: 'gemini-flash-latest' }
const mistral: Candidate = { provider: 'mistral', model: 'mistral-small-latest' }

export const ROUTES: Record<string, Candidate[]> = {
  en: [qwen, apple, claude, chatgpt],
  fr: [mistral, qwen, claude, chatgpt, apple],
  hi: [gemini, chatgpt, claude, qwen]
}

// For every other language.
export const DEFAULT_ROUTE: Candidate[] = [qwen, gemini, chatgpt, claude]

// The ranked list for a language code. Empty when no language is known ("auto", blank or a made-up code).
export function routeFor(language: string): Candidate[] {
  if (language === 'auto' || !SPOKEN_LANGUAGES.some((l) => l.code === language)) return []
  return ROUTES[language] ?? DEFAULT_ROUTE
}
