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

// The large general services. Under "any service I have connected" a person wants the strongest model,
// so these come before the models on the computer.
const general = [cloud('anthropic'), cloud('openai'), cloud('gemini')]

// Every list is in the same order: services made for the language, then the general services,
// then models on the computer, then Apple Intelligence. "Only models on my computer" leaves the
// first two groups out (see chooseAttempts), so there the models on the computer come first.

// For every other language.
export const DEFAULT_ROUTE: Candidate[] = [...general, aya, qwen, gemma]

const indian = [cloud('sarvam'), ...general, aya, gemma, qwen]
const european = [mistral, ...general, mistralHere, qwen, apple]

export const ROUTES: Record<string, Candidate[]> = {
  ar: [cloud('cohere'), ...general, local('command-r7b-arabic'), aya],
  bn: indian,
  de: european,
  en: [...general, qwen, local('llama3.2'), apple],
  es: european,
  fr: [mistral, cloud('cohere'), ...general, mistralHere, qwen, apple],
  ha: DEFAULT_ROUTE,
  hi: indian,
  id: DEFAULT_ROUTE,
  ja: [cloud('plamo'), ...general, qwen, gemma, apple],
  mr: indian,
  pt: [cloud('maritaca'), mistral, ...general, mistralHere, qwen, apple],
  ru: DEFAULT_ROUTE,
  sw: DEFAULT_ROUTE,
  te: indian,
  tr: DEFAULT_ROUTE,
  ur: indian,
  vi: DEFAULT_ROUTE,
  zh: [cloud('alibaba'), cloud('moonshot'), cloud('deepseek'), ...general, qwen, local('deepseek-r1'), apple]
}

// The ranked list for a language code. Every language has one: its own, or the default list.
// Empty only when no language is known (blank or "auto"); then the usual service is used.
export function routeFor(language: string): Candidate[] {
  if (!language || language === 'auto') return []
  return Object.hasOwn(ROUTES, language) ? ROUTES[language] : DEFAULT_ROUTE
}

// Extra writing rules for the cleanup instructions, by language.
const MIXED = 'Unless asked to translate, keep words the speaker mixed in from another language as spoken, in their usual script.'
const DIALECT = 'Keep dialect words; do not'
const POLITENESS = 'Keep the speaker’s level of politeness.'

const RULES: Record<string, string> = {
  ar: `Arabic: punctuate with ، ؛ ؟ ${DIALECT} turn them into formal Arabic.`,
  bn: 'Write Bengali in Bengali script, ending sentences with “।”.',
  de: 'German: capitalise nouns and join compound words.',
  en: 'English: when Nigerian Pidgin or another Pidgin is spoken, keep its phrasing; do not make it standard English.',
  es: 'Spanish: begin questions with “¿” and exclamations with “¡”.',
  fa: `Persian: punctuate with ، ؛ ؟ ${DIALECT} make Persian more formal.`,
  fr: 'French: as in France, put a non-breaking space before : ; ? and !; in Canadian French, only before the colon.',
  ha: 'Hausa: use the hooked letters ɓ, ɗ and ƙ where the word has them.',
  he: `Hebrew: use ordinary punctuation (, ; ?), never Arabic marks. ${DIALECT} make Hebrew more formal.`,
  hi: 'Write Hindi in Devanagari, ending sentences with “।”.',
  id: 'Indonesian: keep everyday forms; do not make them formal.',
  ja: `Japanese: put no spaces between Japanese words. ${POLITENESS}`,
  mr: 'Write Marathi in Devanagari.',
  pt: 'Portuguese: keep the speaker’s Brazilian or European spelling and forms.',
  ru: 'Russian: use «» for quotation marks.',
  sw: 'Swahili: keep everyday and borrowed words; do not make them formal.',
  te: 'Write Telugu in Telugu script.',
  tr: 'Turkish: keep dotted İ i and dotless I ı distinct.',
  ur: `Urdu: use ، and ؟, and end sentences with the full stop ۔ ${DIALECT} make Urdu more formal.`,
  vi: 'Vietnamese: check every tone mark.',
  zh: `Chinese: put no spaces between Chinese words. ${POLITENESS} Use full-width punctuation.`
}

const withMixed = (rules: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(rules).map(([code, rule]) => [code, `${rule} ${MIXED}`]))

export const LANGUAGE_RULES: Record<string, string> = withMixed(RULES)

// Used instead when the text was translated into the language, so the rules about speech don't apply.
const TRANSLATED_RULES = withMixed({ en: 'English: keep the speaker’s tone and level of formality.' })

// The rules for a language code. Empty when no language is known ("auto", blank or a made-up code).
export function languageRules(language: string, translated = false): string {
  const code = language.split('-')[0].toLowerCase()
  if (code === 'auto' || !SPOKEN_LANGUAGES.some((l) => l.code === code)) return ''
  return (translated ? TRANSLATED_RULES[code] : undefined) ?? LANGUAGE_RULES[code] ?? MIXED
}
