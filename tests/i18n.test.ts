import { describe, expect, it } from 'vitest'
import { makeT } from '../src/renderer/src/i18n'
import { en, type StringKey } from '../src/renderer/src/i18n/en'
import { de, es, fr, ja, pt, zh } from '../src/renderer/src/i18n/others'

// The six other interface languages translate the most-used strings on purpose; anything they leave
// out is shown in English (see makeT). What is checked here: that fallback, that no table holds a key
// English doesn't have, and that everything about Auto mode, added together, is in all seven.
const others: Record<string, Partial<Record<StringKey, string>>> = { es, fr, de, pt, ja, zh }
const keys = Object.keys(en) as StringKey[]
const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort()

describe('interface languages', () => {
  it('shows English for a string a language has not translated', () => {
    const missing = keys.find((k) => !(k in es))
    expect(missing).toBeDefined()
    expect(makeT('es')(missing!)).toBe(en[missing!])
    expect(makeT('es')('nav.home')).toBe('Inicio')
    expect(makeT('xx')('nav.home')).toBe(en['nav.home'])
  })

  it('translates only strings that exist, keeping the same blanks to fill in', () => {
    for (const [lang, table] of Object.entries(others)) {
      for (const [key, text] of Object.entries(table)) {
        expect(keys, `${lang} ${key}`).toContain(key)
        expect(text.trim(), `${lang} ${key}`).not.toBe('')
        expect(holes(text), `${lang} ${key}`).toEqual(holes(en[key as StringKey]))
      }
    }
  })

  it('has every Auto mode string in all seven languages', () => {
    const added = keys.filter((k) => k.startsWith('auto.') || k === 'history.cleanedBy')
    expect(added.length).toBeGreaterThan(40)
    for (const [lang, table] of Object.entries(others)) {
      for (const key of added) expect(table[key], `${lang} is missing ${key}`).toBeTruthy()
    }
  })

  it('has every offline string in all seven languages', () => {
    const added = keys.filter((k) => k.startsWith('offline.'))
    expect(added.length).toBeGreaterThan(5)
    for (const [lang, table] of Object.entries(others)) {
      for (const key of added) expect(table[key], `${lang} is missing ${key}`).toBeTruthy()
    }
  })

  it('never promises that nothing at all is sent', () => {
    const phrases: Record<string, RegExp> = { en: /nothing is sent/i, es: /no se envía nada/i, fr: /rien n’est envoyé/i, de: /nichts gesendet/i, pt: /nada é enviado/i, ja: /何も送信しません/, zh: /不会发送任何内容/ }
    for (const [lang, table] of Object.entries({ en, ...others })) expect(table['auto.cloudUsual']).not.toMatch(phrases[lang])
  })
})
