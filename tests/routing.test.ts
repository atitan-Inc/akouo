import { describe, expect, it } from 'vitest'
import { DEFAULT_ROUTE, LANGUAGE_RULES, ROUTES, languageRules } from '../src/shared/routing'
import { SPOKEN_LANGUAGES } from '../src/shared/languages'
import { AI_PROVIDERS, OPEN_MODELS, aiProvider, type AiProviderId } from '../src/shared/providers'

const lists = [...Object.entries(ROUTES), ['default', DEFAULT_ROUTE] as const]
// The official Ollama library names that have been confirmed. Community uploads are never listed.
const OLLAMA = ['qwen3', 'llama3.2', 'gemma3', 'mistral', 'mistral-small', 'deepseek-r1', 'aya-expanse', 'command-r7b-arabic']
const GENERAL: AiProviderId[] = ['anthropic', 'openai', 'gemini']

describe('the full routing table', () => {
  it('names only services akouo has', () => {
    for (const [, list] of lists) for (const c of list) expect(AI_PROVIDERS.map((p) => p.id)).toContain(c.provider)
  })

  it('covers the planned languages, all of which the speech engine reports', () => {
    const codes = 'en zh hi es ar fr bn pt id ur ru de ja mr vi te sw ha tr'.split(' ')
    for (const code of codes) {
      expect(SPOKEN_LANGUAGES.map((l) => l.code)).toContain(code)
      expect(ROUTES[code]).toBeDefined()
    }
  })

  it('can be satisfied on this computer, and names every general service', () => {
    for (const [, list] of lists) {
      expect(list.some((c) => c.provider === 'local')).toBe(true)
      for (const id of GENERAL) expect(list.map((c) => c.provider)).toContain(id)
    }
  })

  it('orders every list: services for the language, the general services, this computer, Apple Intelligence', () => {
    const group = (p: AiProviderId) => (p === 'apple' ? 3 : p === 'local' || p === 'custom' ? 2 : GENERAL.includes(p) ? 1 : 0)
    for (const [, list] of lists) {
      const groups = list.map((c) => group(c.provider))
      expect(groups).toEqual([...groups].sort((a, b) => a - b))
      expect(list.filter((c) => group(c.provider) === 1).map((c) => c.provider)).toEqual(GENERAL)
    }
    expect(ROUTES.en.map((c) => c.provider)).toEqual(['anthropic', 'openai', 'gemini', 'local', 'local', 'apple'])
  })

  it('uses each service’s own model, and only confirmed open-source names', () => {
    for (const [, list] of lists) {
      for (const { provider, model } of list) {
        if (provider === 'local') expect(OLLAMA).toContain(model)
        else expect(model).toBe(aiProvider(provider).defaultModel)
      }
    }
    for (const model of [...aiProvider('local').suggestedModels, ...OPEN_MODELS.map((m) => m.id)]) expect(OLLAMA).toContain(model)
  })

  it('ranks specialists first', () => {
    const cloud = (code: string) => ROUTES[code].map((c) => c.provider).filter((p) => p !== 'local' && p !== 'apple')
    for (const code of ['hi', 'mr', 'bn', 'te', 'ur']) expect(ROUTES[code][0].provider).toBe('sarvam')
    expect(cloud('pt').slice(0, 2)).toEqual(['maritaca', 'mistral'])
    expect(ROUTES.pt[0].provider).toBe('maritaca')
    expect(ROUTES.ja[0].provider).toBe('plamo')
    expect(cloud('zh').slice(0, 3)).toEqual(['alibaba', 'moonshot', 'deepseek'])
    expect(cloud('fr').slice(0, 2)).toEqual(['mistral', 'cohere'])
    for (const code of ['de', 'es']) expect(ROUTES[code][0].provider).toBe('mistral')
    expect(ROUTES.ar[0].provider).toBe('cohere')
    // Without a service of their own, the general services lead.
    for (const code of ['en', 'sw', 'ha', 'id', 'vi', 'tr', 'ru']) expect(ROUTES[code][0].provider).toBe('anthropic')
  })
})

describe('the new services', () => {
  // Default model names copied from the services' own documentation.
  const confirmed: [AiProviderId, string][] = [
    ['sarvam', 'sarvam-105b-conversations'],
    ['maritaca', 'S5-nano'],
    ['cohere', 'command-a-plus-05-2026'],
    ['moonshot', 'kimi-k3.2-flash'],
    ['alibaba', 'qwen3.8-flash'],
    ['plamo', 'plamo-3.1-prime']
  ]

  it('has an address, a key page and a confirmed model for each', () => {
    for (const [id, model] of confirmed) {
      const p = AI_PROVIDERS.find((x) => x.id === id)
      expect(p).toBeDefined()
      expect(p!.baseUrl).toMatch(/^https:\/\//)
      expect(p!.keyUrl).toMatch(/^https:\/\//)
      expect(p!.defaultModel).toBe(model)
      expect(p!.suggestedModels).toContain(model)
      expect(p!.needsKey).toBe(true)
      expect(p!.onDevice).toBe(false)
    }
  })

  it('lets the Alibaba address be changed, because keys belong to a region', () => {
    expect(aiProvider('alibaba').editableUrl).toBe(true)
  })

  it('no longer suggests retired model names', () => {
    const all = AI_PROVIDERS.flatMap((p) => p.suggestedModels)
    for (const old of ['deepseek-chat', 'deepseek-reasoner', 'llama-3.3-70b-versatile', 'grok-4.6', 'mistral-medium-latest']) {
      expect(all).not.toContain(old)
    }
    expect(aiProvider('deepseek').defaultModel).toBe('deepseek-flash')
    expect(aiProvider('groq').defaultModel).toBe('openai/gpt-oss-120b')
  })
})

describe('language rules', () => {
  it('keeps dialects and Pidgin', () => {
    expect(languageRules('ar')).toMatch(/dialect/i)
    expect(languageRules('en')).toMatch(/Pidgin/)
  })

  it('keeps every block short', () => {
    for (const code of SPOKEN_LANGUAGES.map((l) => l.code)) expect(languageRules(code).length).toBeLessThan(400)
    for (const block of Object.values(LANGUAGE_RULES)) expect(block.length).toBeLessThan(400)
  })

  it('reads a region code as the language, and says nothing for an unknown one', () => {
    expect(languageRules('fr-CA')).toBe(LANGUAGE_RULES.fr)
    for (const code of ['auto', '', 'xx', 'constructor']) expect(languageRules(code)).toBe('')
  })

  it('names the punctuation marks of each right-to-left language', () => {
    for (const mark of ['،', '؛', '؟']) {
      expect(languageRules('ar')).toContain(mark)
      expect(languageRules('fa')).toContain(mark)
    }
    for (const mark of ['،', '؟', '۔']) expect(languageRules('ur')).toContain(mark)
    expect(languageRules('he')).toContain('(, ; ?)')
    for (const mark of ['،', '؛', '؟']) expect(languageRules('he')).not.toContain(mark)
    for (const code of ['ar', 'fa', 'ur', 'he']) expect(languageRules(code)).toMatch(/Keep dialect words/)
  })

  it('leaves spaces in mixed-in phrases in Japanese and Chinese', () => {
    expect(languageRules('ja')).toContain('no spaces between Japanese words')
    expect(languageRules('zh')).toContain('no spaces between Chinese words')
  })

  it('says how Spanish and French punctuate', () => {
    expect(languageRules('es')).toContain('begin questions with “¿” and exclamations with “¡”')
    expect(languageRules('fr')).toContain('in Canadian French, only before the colon')
  })

  it('does not ask for Pidgin when the text is translated into English', () => {
    expect(languageRules('en', true)).not.toMatch(/Pidgin/)
    expect(languageRules('en', true)).not.toBe('')
    expect(languageRules('en', true).length).toBeLessThan(400)
    expect(languageRules('de', true)).toBe(languageRules('de'))
  })

  it('asks every language to keep mixed-in words', () => {
    for (const code of ['hi', 'bn', 'sv']) expect(languageRules(code)).toMatch(/mixed in/)
  })
})
