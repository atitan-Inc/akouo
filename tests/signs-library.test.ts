import { describe, expect, it } from 'vitest'
import { Composer } from '@shared/signs/compose'
import { FEATURES, STEPS } from '@shared/signs/features'
import {
  ALPHABET,
  lettersTaught,
  MAX_EXAMPLES,
  MAX_SIGNS,
  parseLibrary,
  SignsFileError,
  removeSign,
  renameSign,
  touch,
  upsertSign
} from '@shared/signs/library'
import type { Library } from '@shared/signs/types'

const S = (text: string) => ({ text, kind: 'sign' as const })
const L = (text: string) => ({ text, kind: 'letter' as const })
const example = (fill = 0) => ({ frames: Array.from({ length: STEPS }, () => Array<number>(FEATURES).fill(fill)) })
const empty: Library = { version: 1, signs: [] }
const saved = { id: 'x', text: 'hi', kind: 'sign', examples: [example()], createdAt: 1 }
const file = (...signs: unknown[]) => JSON.stringify({ version: 1, signs })

describe('Composer', () => {
  it('signs and spelled words build one line of text', () => {
    const c = new Composer()
    c.add(S('running late'))
    c.add(S('see you at'))
    for (const l of 'kate') c.add(L(l))
    expect(c.text()).toBe('running late see you at Kate')
    expect(c.spelling).toBe(true)
    c.endWord()
    c.add(L('j'))
    c.add(L('o'))
    c.add(S('thank you'))
    expect(c.text()).toBe('running late see you at Kate Jo thank you')
    expect(c.spelling).toBe(false)
  })

  it('nothing recognised is empty text', () => {
    const c = new Composer()
    c.endWord()
    expect(c.text()).toBe('')
  })

  it('writes a spelled word with only its first letter capital', () => {
    const c = new Composer()
    for (const l of 'JO') c.add(L(l))
    expect(c.text()).toBe('Jo')
  })
})

describe('library edits', () => {
  it('teaching a letter again replaces it, and examples are capped', () => {
    const ex = example()
    let lib = upsertSign(empty, { text: 'A', kind: 'letter', examples: [ex] }, 1)
    lib = upsertSign(lib, { text: 'a', kind: 'letter', examples: [ex, ex] }, 2)
    expect(lib.signs).toHaveLength(1)
    expect(lib.signs[0].text).toBe('a')
    expect(lettersTaught(lib)).toEqual(['a'])
    lib = upsertSign(lib, { text: '  thank you ', kind: 'sign', examples: Array(20).fill(ex) }, 3)
    expect(lib.signs[1].text).toBe('thank you')
    expect(lib.signs[1].examples).toHaveLength(MAX_EXAMPLES)
    expect(removeSign(lib, lib.signs[1].id).signs).toHaveLength(1)
  })

  it('keeps the newest examples', () => {
    const examples = Array.from({ length: MAX_EXAMPLES + 2 }, (_, i) => example(i))
    const lib = upsertSign(empty, { ...S('hi'), examples }, 1)
    expect(lib.signs[0].examples).toEqual(examples.slice(2))
  })

  it('replacing keeps the id and when it was made, and leaves the old library alone', () => {
    const first = upsertSign(empty, { ...L('a'), examples: [example()] }, 1)
    const { id } = first.signs[0]
    expect(id).not.toBe('')
    const again = upsertSign(first, { ...L('a'), examples: [example(1)] }, 2)
    expect(again.signs[0]).toMatchObject({ id, createdAt: 1, examples: [example(1)] })
    const byId = upsertSign(touch(again, id, 3), { id, ...S('hello'), examples: [example()] }, 4)
    expect(byId.signs).toEqual([{ id, text: 'hello', kind: 'sign', examples: [example()], createdAt: 1, lastUsedAt: 3 }])
    expect(first.signs[0].examples).toEqual([example()])
    expect(empty.signs).toHaveLength(0)
  })

  it('gives each new sign its own id', () => {
    let lib = upsertSign(empty, { ...S('yes'), examples: [] }, 1)
    lib = upsertSign(lib, { ...S('yes'), examples: [] }, 1)
    expect(new Set(lib.signs.map((s) => s.id)).size).toBe(2)
  })

  it('renames a sign and notes when one was used', () => {
    let lib = upsertSign(empty, { ...L('a'), examples: [example()] }, 1)
    lib = upsertSign(lib, { ...L('b'), examples: [example()] }, 1)
    const [a, b] = lib.signs
    expect(renameSign(lib, a.id, ' C ').signs.map((s) => s.text)).toEqual(['c', 'b'])
    expect(renameSign(lib, a.id, 'b').signs.map((s) => [s.id, s.text])).toEqual([[a.id, 'b']]) // one sign per letter
    expect(touch(lib, b.id, 9).signs.map((s) => s.lastUsedAt)).toEqual([undefined, 9])
  })

  it('lists the letters taught in alphabet order', () => {
    let lib = empty
    for (const l of ['z', 'b']) lib = upsertSign(lib, { ...L(l), examples: [] }, 1)
    lib = upsertSign(lib, { ...S('a'), examples: [] }, 1) // a sign, not a letter
    expect(lettersTaught(lib)).toEqual(['b', 'z'])
    expect(ALPHABET).toHaveLength(26)
  })

  it('refuses anything that would stop the saved file from opening', () => {
    const lib = upsertSign(empty, { ...L('a'), examples: [] }, 1)
    expect(() => upsertSign(lib, { ...S('  '), examples: [] }, 2)).toThrow()
    expect(() => upsertSign(lib, { ...S('a'.repeat(201)), examples: [] }, 2)).toThrow()
    expect(() => upsertSign(lib, { ...L('ab'), examples: [] }, 2)).toThrow()
    expect(() => upsertSign(lib, { ...S('hi'), examples: [{ frames: [] }] }, 2)).toThrow()
    expect(() => renameSign(lib, lib.signs[0].id, '7')).toThrow()
    const full = { version: 1 as const, signs: Array.from({ length: MAX_SIGNS }, (_, i) => ({ ...lib.signs[0], id: `${i}`, kind: 'sign' as const })) }
    expect(() => upsertSign(full, { ...S('one more'), examples: [] }, 2)).toThrow()
    expect(upsertSign(full, { id: '0', ...S('changed'), examples: [] }, 2).signs).toHaveLength(MAX_SIGNS)
  })
})

describe('parseLibrary', () => {
  it('parseLibrary rejects bad files', () => {
    expect(parseLibrary(file(saved)).signs).toHaveLength(1)
    for (const bad of [
      'not json',
      '{}',
      'null',
      '[]',
      JSON.stringify({ version: 2, signs: [] }),
      JSON.stringify({ version: 1, signs: {} }),
      file(null),
      file({ ...saved, text: '' }),
      file({ ...saved, text: '   ' }),
      file({ ...saved, text: 5 }),
      file({ ...saved, text: 'a'.repeat(201) }),
      file({ ...saved, kind: 'word' }),
      file({ ...saved, id: '' }),
      file({ ...saved, id: 7 }),
      file(saved, saved),
      file({ ...saved, kind: 'letter', text: 'hi' }),
      file({ ...saved, kind: 'letter', text: 'é' }),
      file({ ...saved, createdAt: 'today' }),
      file({ ...saved, lastUsedAt: 'today' }),
      file({ ...saved, examples: 'none' }),
      file({ ...saved, examples: [null] }),
      file({ ...saved, examples: [{ frames: [[1, 2]] }] }),
      file({ ...saved, examples: [{ frames: example().frames.map((r) => r.map(() => null)) }] }),
      file({ ...saved, examples: Array(MAX_EXAMPLES + 1).fill(example()) }),
      file(...Array.from({ length: MAX_SIGNS + 1 }, (_, i) => ({ ...saved, id: `${i}`, examples: [] })))
    ])
      expect(() => parseLibrary(bad), bad.slice(0, 80)).toThrow()
  })

  it('says what is wrong in plain words', () => {
    expect(() => parseLibrary('not json')).toThrow('This isn’t an akouo signs file.')
    expect(() => parseLibrary(JSON.stringify({ version: 2, signs: [] }))).toThrow(
      'This signs file was made by a newer version of akouo.'
    )
  })

  it('tells a good file it can’t use from a bad one', () => {
    const reason = (json: string) => {
      try {
        parseLibrary(json)
      } catch (e) {
        return (e as SignsFileError).reason
      }
    }
    expect(reason('not json')).toBe('notSigns')
    expect(reason('{}')).toBe('notSigns')
    expect(reason(JSON.stringify({ version: 2, signs: 'moved' }))).toBe('newer')
    expect(reason(file(...Array(MAX_SIGNS + 1).fill(saved)))).toBe('tooMany')
    expect(reason(file({ ...saved, kind: 'word' }))).toBe('damaged')
    expect(reason(file(saved, saved))).toBe('damaged')
    expect(reason(file(saved))).toBeUndefined()
  })

  it('keeps only the known fields, with letters in lower case', () => {
    const extra = {
      ...saved,
      kind: 'letter',
      text: 'Q',
      lastUsedAt: 2,
      video: 'data',
      examples: [{ ...example(), picture: 'data' }]
    }
    expect(parseLibrary(JSON.stringify({ version: 1, signs: [extra], owner: 'me' }))).toEqual({
      version: 1,
      signs: [{ id: 'x', text: 'q', kind: 'letter', examples: [example()], createdAt: 1, lastUsedAt: 2 }]
    })
  })

  it('reads back what the edits save', () => {
    let lib = upsertSign(empty, { ...L('a'), examples: [example(0.5)] }, 1)
    lib = upsertSign(lib, { ...S('thank you'), examples: [example()] }, 2)
    expect(parseLibrary(JSON.stringify(lib))).toEqual(lib)
  })
})
