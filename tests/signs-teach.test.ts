import { describe, expect, it } from 'vitest'
import { encode } from '@shared/signs/features'
import { ALPHABET, isHeldLetter, lettersToSetUp, teachState, upsertSign } from '@shared/signs/library'
import type { Library } from '@shared/signs/types'
import { jitter, move, shape } from './signs/synth'

const wave = (seed: number, j: number) => ({ frames: encode(jitter(move(shape(seed), [0.3, 0.5], [0.6, 0.4], 900), 0.01, j)) })
const sign = { kind: 'sign', text: 'new' } as const
const empty: Library = { version: 1, signs: [] }
const withLetters = (letters: string) =>
  [...letters].reduce((lib, text, i) => upsertSign(lib, { text, kind: 'letter', examples: [wave(20 + i, 1)] }, 1), empty)

describe('teaching', () => {
  it('three examples are enough, and a look-alike is named', () => {
    const lib = upsertSign(empty, { text: 'yes', kind: 'sign', examples: [wave(1, 1), wave(1, 2), wave(1, 3)] }, 1)
    expect(teachState([wave(4, 1), wave(4, 2)], lib, sign)).toEqual({ enough: false, clash: null })
    expect(teachState([wave(4, 1), wave(4, 2), wave(4, 3)], lib, sign)).toEqual({ enough: true, clash: null })
    expect(teachState([wave(1, 4), wave(1, 5), wave(1, 6)], lib, sign).clash?.text).toBe('yes')
    expect(teachState([wave(1, 4), wave(1, 5), wave(1, 6)], lib, { ...sign, id: lib.signs[0].id }).clash).toBeNull()
  })

  it('only what a new example will be compared with can be a look-alike', () => {
    const examples = [wave(1, 1), wave(1, 2), wave(1, 3)]
    const clash = (saved: string, taught: string) => {
      const what = (text: string) => ({ text, kind: text.length === 1 ? ('letter' as const) : ('sign' as const) })
      return teachState(examples, upsertSign(empty, { ...what(saved), examples }, 1), what(taught)).clash?.text
    }
    expect(clash('a', 'b')).toBe('a')
    expect(clash('a', 'hello')).toBeUndefined()
    expect(clash('hello', 'a')).toBeUndefined()
    expect(clash('hello', 'z')).toBe('hello')
    expect(clash('j', 'hello')).toBe('j')
    expect([...ALPHABET].filter((text) => !isHeldLetter({ kind: 'letter', text }))).toEqual(['j', 'z'])
  })

  it('setting up the alphabet leaves taught letters alone', () => {
    expect(lettersToSetUp(empty)).toEqual([...ALPHABET])
    expect(lettersToSetUp(withLetters('ac')).slice(0, 3)).toEqual(['b', 'd', 'e'])
    expect(lettersToSetUp(withLetters('ac'))).toHaveLength(24)
  })

  it('setting up a fully taught alphabet goes through every letter again', () => {
    expect(lettersToSetUp(withLetters(ALPHABET))).toEqual([...ALPHABET])
  })
})
