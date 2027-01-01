import { describe, expect, it } from 'vitest'
import { LANGUAGE_RULES, ROUTES, languageRules } from '../src/shared/routing'
import samples from './fixtures/language-samples.json'

// A few short, correct sentences per language, checked offline against what that language's rule block asks for.
// If a block's wording changes so that it no longer names what the check relies on, or a sample stops
// following it, this fails: a guard for the wording of the rules, with no model involved.
const SAMPLES: Record<string, string[]> = samples

const CJK = /[\u3040-\u30ff\u3400-\u9fff]/
const ARABIC_MARKS = /[،؛؟]/
const every = (list: string[], ok: (s: string) => boolean) => list.every(ok)
const endsProperly = (s: string) => /[.!?。？！।۔؟]$/.test(s)
const inScript = (script: RegExp) => (list: string[]) => every(list, (s) => script.test(s) && !/[A-Za-z]/.test(s))
const noSpaceInside = (s: string) => ![...s].some((ch, i, all) => ch === ' ' && CJK.test(all[i - 1] ?? '') && CJK.test(all[i + 1] ?? ''))

interface Check {
  names: string[] // what the rule block must say for this check to be the right one
  ok: (list: string[]) => boolean
}

const CHECKS: Record<string, Check> = {
  ar: { names: ['،', '؛', '؟'], ok: (l) => every(l, (s) => !/[?,;]/.test(s)) && l.some((s) => s.endsWith('؟')) },
  bn: { names: ['Bengali script', '।'], ok: (l) => inScript(/[\u0980-\u09ff]/)(l) && l.some((s) => s.endsWith('।')) },
  de: { names: ['capitalise nouns'], ok: (l) => every(l, (s) => /\p{Ll}\s\p{Lu}\p{Ll}+/u.test(s)) },
  en: { names: ['English'], ok: (l) => every(l, (s) => /^[A-Z]/.test(s)) },
  es: {
    names: ['¿', '¡'],
    ok: (l) => every(l, (s) => s.endsWith('?') === s.startsWith('¿') && s.endsWith('!') === s.startsWith('¡')) && l.some((s) => s.startsWith('¿'))
  },
  fa: { names: ['،', '؛', '؟'], ok: (l) => every(l, (s) => !/[?,;]/.test(s)) && l.some((s) => s.endsWith('؟')) },
  fr: {
    names: ['non-breaking space before : ; ? and !'],
    ok: (l) => every(l, (s) => !/[^\u00a0\u202f][?!:;]/.test(s)) && l.some((s) => /[\u00a0\u202f][?!:;]/.test(s))
  },
  ha: { names: ['ɓ', 'ɗ', 'ƙ'], ok: (l) => ['ɓ', 'ɗ', 'ƙ'].every((letter) => l.some((s) => s.includes(letter))) },
  he: { names: ['never Arabic marks', '(, ; ?)'], ok: (l) => inScript(/[\u0590-\u05ff]/)(l) && every(l, (s) => !ARABIC_MARKS.test(s)) },
  hi: { names: ['Devanagari', '।'], ok: (l) => inScript(/[\u0900-\u097f]/)(l) && l.some((s) => s.endsWith('।')) },
  id: { names: ['Indonesian'], ok: (l) => every(l, (s) => /^[A-Z]/.test(s)) },
  ja: { names: ['no spaces between Japanese words'], ok: (l) => every(l, (s) => CJK.test(s) && noSpaceInside(s)) },
  mr: { names: ['Devanagari'], ok: inScript(/[\u0900-\u097f]/) },
  pt: { names: ['Portuguese'], ok: (l) => every(l, (s) => /^[A-Z]/.test(s)) },
  ru: { names: ['«»'], ok: (l) => every(l, (s) => !/["“”]/.test(s)) && l.some((s) => /«[^»]+»/.test(s)) },
  sw: { names: ['Swahili'], ok: (l) => every(l, (s) => /^[A-Z]/.test(s)) },
  te: { names: ['Telugu script'], ok: inScript(/[\u0c00-\u0c7f]/) },
  tr: { names: ['İ i', 'I ı'], ok: (l) => ['İ', 'i', 'I', 'ı'].every((letter) => l.some((s) => s.includes(letter))) },
  ur: { names: ['،', '؟', '۔'], ok: (l) => every(l, (s) => /[۔؟]$/.test(s) && !/[?,.]/.test(s)) && l.some((s) => s.endsWith('۔')) },
  vi: { names: ['tone mark'], ok: (l) => every(l, (s) => /[\u0300-\u0309\u0323]/.test(s.normalize('NFD'))) },
  zh: {
    names: ['no spaces between Chinese words', 'full-width punctuation'],
    ok: (l) => every(l, (s) => CJK.test(s) && noSpaceInside(s) && !/[,.?!;:]/.test(s)) && l.some((s) => /[，。？]/.test(s))
  }
}

describe('sample sentences for each language', () => {
  it('has two or three samples for every language with a list or a rule block of its own', () => {
    const wanted = [...new Set([...Object.keys(ROUTES), ...Object.keys(LANGUAGE_RULES)])].sort()
    expect(Object.keys(SAMPLES).sort()).toEqual(wanted)
    expect(Object.keys(CHECKS).sort()).toEqual(wanted)
    for (const list of Object.values(SAMPLES)) {
      expect(list.length).toBeGreaterThanOrEqual(2)
      expect(list.length).toBeLessThanOrEqual(3)
      for (const s of list) {
        expect(s.trim()).toBe(s)
        expect(endsProperly(s)).toBe(true)
      }
    }
  })

  for (const [code, check] of Object.entries(CHECKS)) {
    it(`${code}: the rule block still says what the samples are checked for, and the samples follow it`, () => {
      for (const words of check.names) expect(languageRules(code)).toContain(words)
      expect(check.ok(SAMPLES[code])).toBe(true)
    })
  }

  it('would notice a sample that breaks its language’s rule', () => {
    expect(CHECKS.fr.ok(['Avez-vous reçu mon message?'])).toBe(false)
    expect(CHECKS.es.ok(['Recibiste mi mensaje?'])).toBe(false)
    expect(CHECKS.de.ok(['ich schicke dir morgen den bericht.'])).toBe(false)
    expect(CHECKS.ja.ok(['明日 の 会議は十時からです。'])).toBe(false)
    expect(CHECKS.zh.ok(['你收到我的消息了吗?'])).toBe(false)
    expect(CHECKS.ar.ok(['هل وصلت الرسالة أمس?'])).toBe(false)
    expect(CHECKS.fa.ok(['آیا فردا به دفتر می‌آیی?'])).toBe(false)
    expect(CHECKS.ur.ok(['جی ہاں، میں صبح پہنچ جاؤں گا.'])).toBe(false)
    expect(CHECKS.he.ok(['האם קיבלת את ההודעה؟'])).toBe(false)
    expect(CHECKS.ru.ok(['Он сказал: "Я приду завтра".'])).toBe(false)
  })
})
