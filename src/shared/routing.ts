// Which models Auto mode tries for each spoken language, best first.
// An entry is used only if the person has it: a saved key, Apple Intelligence, or an installed model.
import { SPOKEN_LANGUAGES } from './languages'
import { aiProvider, type AiProviderId } from './providers'

export interface Candidate {
  provider: AiProviderId
  model: string // for open-source models, the family name, e.g. "qwen3" also matches "qwen3:8b"
}

const local = (model: string): Candidate => ({ provider: 'local', model })
const cloud = (provider: AiProviderId): Candidate => ({ provider, model: aiProvider(provider).defaultModel })

const apple = cloud('apple')
const qwen = local('qwen3')
const gemma = local('gemma3')
const aya = local('aya-expanse')
const mistralHere = local('mistral')
const mistral = cloud('mistral')

// Every list ends with these, so someone who only has one of their keys is still served.
const general = [cloud('anthropic'), cloud('openai'), cloud('gemini')]

// For every other language.
export const DEFAULT_ROUTE: Candidate[] = [aya, qwen, gemma, ...general]

const indian = [cloud('sarvam'), aya, gemma, qwen, ...general]
const european = [mistral, mistralHere, qwen, apple, ...general]

// A service made for the language comes first; without one, models on the computer do.
export const ROUTES: Record<string, Candidate[]> = {
  ar: [cloud('cohere'), local('command-r7b-arabic'), aya, ...general],
  bn: indian,
  de: european,
  en: [qwen, local('llama3.2'), apple, ...general],
  es: european,
  fr: [mistral, cloud('cohere'), mistralHere, qwen, apple, ...general],
  ha: DEFAULT_ROUTE,
  hi: indian,
  id: DEFAULT_ROUTE,
  ja: [cloud('plamo'), qwen, gemma, apple, ...general],
  mr: indian,
  pt: [cloud('maritaca'), mistral, mistralHere, qwen, apple, ...general],
  ru: DEFAULT_ROUTE,
  sw: DEFAULT_ROUTE,
  te: indian,
  tr: DEFAULT_ROUTE,
  ur: indian,
  vi: DEFAULT_ROUTE,
  zh: [cloud('alibaba'), cloud('moonshot'), cloud('deepseek'), qwen, local('deepseek-r1'), apple, ...general]
}

// The ranked list for a language code. Empty when no language is known ("auto", blank or a made-up code).
export function routeFor(language: string): Candidate[] {
  if (language === 'auto' || !SPOKEN_LANGUAGES.some((l) => l.code === language)) return []
  return ROUTES[language] ?? DEFAULT_ROUTE
}

// Extra writing rules for the cleanup instructions, by language.
const MIXED = 'Unless asked to translate, keep words the speaker mixed in from another language as spoken, in their usual script.'
const RIGHT_TO_LEFT = 'Use right-to-left punctuation. Keep dialect words;'
const NO_SPACES = 'Put no spaces between words. Keep the speaker’s level of politeness.'

const RULES: Record<string, string> = {
  ar: `${RIGHT_TO_LEFT} do not turn them into formal Arabic.`,
  bn: 'Write Bengali in Bengali script, ending sentences with “।”.',
  de: 'German: capitalise nouns and join compound words.',
  en: 'English: when Nigerian Pidgin or another Pidgin is spoken, keep its phrasing; do not make it standard English.',
  es: 'Spanish: open questions with “¿” and exclamations with “¡”.',
  fa: `${RIGHT_TO_LEFT} do not make Persian more formal.`,
  fr: 'French: put a non-breaking space before : ; ? and !',
  ha: 'Hausa: use the hooked letters ɓ, ɗ and ƙ where the word has them.',
  he: `${RIGHT_TO_LEFT} do not make Hebrew more formal.`,
  hi: 'Write Hindi in Devanagari, ending sentences with “।”.',
  id: 'Indonesian: keep everyday forms; do not make them formal.',
  ja: `Japanese: ${NO_SPACES}`,
  mr: 'Write Marathi in Devanagari.',
  pt: 'Portuguese: keep the speaker’s Brazilian or European spelling and forms.',
  ru: 'Russian: use «» for quotation marks.',
  sw: 'Swahili: keep everyday and borrowed words; do not make them formal.',
  te: 'Write Telugu in Telugu script.',
  tr: 'Turkish: keep dotted İ i and dotless I ı distinct.',
  ur: `${RIGHT_TO_LEFT} do not make Urdu more formal.`,
  vi: 'Vietnamese: check every tone mark.',
  zh: `Chinese: ${NO_SPACES} Use full-width punctuation.`
}

export const LANGUAGE_RULES: Record<string, string> = Object.fromEntries(
  Object.entries(RULES).map(([code, rule]) => [code, `${rule} ${MIXED}`])
)

// The rules for a language code. Empty when no language is known ("auto", blank or a made-up code).
export function languageRules(language: string): string {
  const code = language.split('-')[0].toLowerCase()
  if (code === 'auto' || !SPOKEN_LANGUAGES.some((l) => l.code === code)) return ''
  return LANGUAGE_RULES[code] ?? MIXED
}
