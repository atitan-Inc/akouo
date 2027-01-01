import { describe, expect, it } from 'vitest'
import {
  applyReplacements,
  basicCleanup,
  buildCleanupPrompt,
  countWords,
  DEFAULT_CLEANUP_PROMPT,
  removeFillers,
  sanitizeModelOutput,
  stripNoise
} from '../src/shared/text'
import { languageRules } from '../src/shared/routing'

describe('basic cleanup', () => {
  it('removes English fillers and fixes capitals', () => {
    expect(basicCleanup("um so i think, uh, we should ship it. i'm sure. thanks", 'en')).toBe("So I think, we should ship it. I'm sure. Thanks")
  })
  it('keeps meaningful words like "like"', () => {
    expect(removeFillers('I like this', 'en')).toBe('I like this')
  })
  it('removes Spanish, French and German fillers', () => {
    expect(removeFillers('eh, vamos a la playa', 'es')).toBe('Vamos a la playa')
    expect(removeFillers('euh je pense que oui', 'fr')).toBe('Je pense que oui')
    expect(removeFillers('ähm ich komme morgen', 'de')).toBe('Ich komme morgen')
  })
  it('removes Japanese and Chinese fillers', () => {
    expect(removeFillers('えーと、明日行きます', 'ja')).toBe('明日行きます')
    expect(removeFillers('嗯，我们明天见', 'zh')).toBe('我们明天见')
  })
  it('strips noise markers', () => {
    expect(stripNoise('[BLANK_AUDIO] hello (music)')).toBe('hello')
  })
  it('turns "new line" and "new paragraph" into breaks', () => {
    expect(basicCleanup('first point new line second point new paragraph done')).toBe('First point\nsecond point\n\ndone')
  })
  it('applies dictionary replacements on whole words only', () => {
    const r = [{ from: 'my email', to: 'cayden@example.com' }, { from: 'cat', to: 'dog' }]
    expect(applyReplacements('send it to my email please, concatenate the cat', r)).toBe(
      'send it to cayden@example.com please, concatenate the dog'
    )
  })
})

describe('word counting', () => {
  it('counts spaced and CJK text', () => {
    expect(countWords('hello there world')).toBe(3)
    expect(countWords('明日行きます')).toBe(6)
    expect(countWords('')).toBe(0)
  })
})

describe('AI prompt', () => {
  it('asks to keep the language by default and lists vocabulary', () => {
    const p = buildCleanupPrompt({ vocabulary: ['akouo', 'aTitan'], outputLanguage: 'same' })
    expect(p).toContain('never translate')
    expect(p).toContain('akouo, aTitan')
  })
  it('asks to translate when an output language is chosen', () => {
    expect(buildCleanupPrompt({ vocabulary: [], outputLanguage: 'ja' })).toContain('Japanese')
  })
  it('adds the rules for the language spoken, before the word list', () => {
    const p = buildCleanupPrompt({ vocabulary: ['akouo'], outputLanguage: 'same', language: 'fr' })
    expect(languageRules('fr')).not.toBe('')
    expect(p).toContain(languageRules('fr'))
    expect(p.indexOf(languageRules('fr'))).toBeLessThan(p.indexOf('Word list:'))
  })
  it('uses only the target language’s rules when translating', () => {
    const p = buildCleanupPrompt({ vocabulary: [], outputLanguage: 'de', language: 'fr' })
    expect(p).toContain(languageRules('de'))
    expect(p).not.toContain(languageRules('fr'))
  })
  it('keeps Pidgin only when English is spoken and nothing is translated', () => {
    const base = { vocabulary: [], language: 'en' }
    expect(buildCleanupPrompt({ ...base, outputLanguage: 'same' })).toContain('Pidgin')
    expect(buildCleanupPrompt({ ...base, outputLanguage: 'en' })).not.toContain('Pidgin')
    expect(buildCleanupPrompt({ ...base, outputLanguage: 'same', translated: true })).not.toContain('Pidgin')
  })
  it('still adds the rules after the person’s own instructions', () => {
    const p = buildCleanupPrompt({ customPrompt: 'Mine.', vocabulary: [], outputLanguage: 'same', language: 'es' })
    expect(p).toContain(languageRules('es'))
    expect(p.startsWith('Mine.')).toBe(true)
  })
  it('is unchanged when no language is known', () => {
    const plain = `${DEFAULT_CLEANUP_PROMPT}\n\nWrite in whatever language the speaker used; never translate.`
    expect(buildCleanupPrompt({ vocabulary: [], outputLanguage: 'same' })).toBe(plain)
    expect(buildCleanupPrompt({ vocabulary: [], outputLanguage: 'same', language: 'auto' })).toBe(plain)
  })
  it('strips prefaces, quotes, tags and the nothing-said marker', () => {
    expect(sanitizeModelOutput('Here is the cleaned text: "Hello."')).toBe('Hello.')
    expect(sanitizeModelOutput('<think>hmm</think>\nHi')).toBe('Hi')
    expect(sanitizeModelOutput('<nothing/>')).toBe('')
    expect(sanitizeModelOutput('<dictation>Hi there.</dictation>')).toBe('Hi there.')
  })
})
