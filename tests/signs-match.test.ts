import { describe, expect, it } from 'vitest'
import { encode } from '@shared/signs/features'
import { distance, FLOOR, match, MIN_EXAMPLES, SPREAD_FACTOR, threshold, tooClose } from '@shared/signs/match'
import { hold, jitter, move, shape } from './signs/synth'
import type { Sign } from '@shared/signs/types'

const sign = (text: string, seqs: number[][][], kind: Sign['kind'] = 'sign'): Sign => ({
  id: `id-${text}`,
  text,
  kind,
  examples: seqs.map((frames) => ({ frames })),
  createdAt: 0
})
const wave = (seed: number, j: number) => encode(jitter(move(shape(seed), [0.3, 0.5], [0.6, 0.4], 900), 0.01, j))

describe('distance', () => {
  const rows = (...values: number[]) => values.map((v) => [v, 0])

  it('is zero for the same movement', () => expect(distance(wave(1, 1), wave(1, 1))).toBe(0))

  it('is the gap between the rows, averaged along the path', () => {
    expect(distance(rows(0, 0, 0), rows(2, 2, 2))).toBeCloseTo(2, 9)
  })

  it('forgives a part done a little sooner or later', () => {
    expect(distance(rows(0, 0, 5, 0, 0, 0), rows(0, 0, 0, 5, 0, 0))).toBe(0)
  })

  it('does not forgive a part done much sooner or later', () => {
    const early = rows(5, ...new Array<number>(11).fill(0))
    const late = rows(...new Array<number>(11).fill(0), 5)
    expect(distance(early, late)).toBeGreaterThan(0)
  })

  it('is endless when there is nothing to compare', () => {
    expect(distance([], wave(1, 1))).toBe(Infinity)
    expect(distance(wave(1, 1), [])).toBe(Infinity)
  })
})

describe('threshold', () => {
  it('never drops below the floor', () => {
    expect(threshold(sign('x', [[[0]], [[0]]]))).toBe(FLOOR)
    expect(threshold(sign('x', [[[0]]]))).toBe(FLOOR)
  })

  it('grows with how much the sign varies between its examples', () => {
    // pairs are 2, 4 and 2 apart
    expect(threshold(sign('x', [[[0]], [[2]], [[4]]]))).toBeCloseTo(SPREAD_FACTOR * (8 / 3), 9)
  })
})

describe('match', () => {
  it('a repeat of a taught sign matches it', () => {
    const lib = { version: 1 as const, signs: [sign('thank you', [wave(1, 1), wave(1, 2), wave(1, 3)]), sign('running late', [wave(2, 1), wave(2, 2), wave(2, 3)])] }
    expect(match(lib, wave(1, 9))?.sign.text).toBe('thank you')
    expect(match(lib, wave(2, 9))?.sign.text).toBe('running late')
  })

  it('an unknown movement matches nothing', () => {
    const lib = { version: 1 as const, signs: [sign('thank you', [wave(1, 1), wave(1, 2), wave(1, 3)])] }
    expect(match(lib, wave(7, 1))).toBeNull()
  })

  it('two signs that look alike are both refused rather than guessed', () => {
    const lib = { version: 1 as const, signs: [sign('yes', [wave(1, 1), wave(1, 2)]), sign('no', [wave(1, 3), wave(1, 4)])] }
    expect(match(lib, wave(1, 9))).toBeNull()
  })

  it('the same text taught twice does not count against itself', () => {
    const lib = { version: 1 as const, signs: [sign('yes', [wave(1, 1), wave(1, 2)]), sign('yes', [wave(1, 3), wave(1, 4)])] }
    expect(match(lib, wave(1, 9))?.sign.text).toBe('yes')
  })

  it('an empty library matches nothing', () => {
    expect(match({ version: 1, signs: [] }, wave(1, 1))).toBeNull()
    expect(MIN_EXAMPLES).toBe(2)
    expect(match({ version: 1, signs: [sign('one', [wave(1, 1)])] }, wave(1, 2))).toBeNull() // one example is not enough
    expect(match({ version: 1, signs: [sign('x', [wave(1, 1), wave(1, 2)])] }, [])).toBeNull()
  })

  it('the same held hand shape matches a letter and a different shape does not', () => {
    const still = (seed: number, j: number) => encode(jitter(hold(shape(seed), 500), 0.005, j))
    const lib = { version: 1 as const, signs: [sign('a', [still(11, 1), still(11, 2), still(11, 3)], 'letter'), sign('b', [still(12, 1), still(12, 2), still(12, 3)], 'letter')] }
    expect(match(lib, still(11, 9))?.sign.text).toBe('a')
    expect(match(lib, still(13, 9))).toBeNull()
  })
})

describe('tooClose', () => {
  it('names the sign a new one would be confused with', () => {
    const lib = { version: 1 as const, signs: [sign('yes', [wave(1, 1), wave(1, 2)])] }
    expect(tooClose(lib, [{ frames: wave(1, 5) }])?.text).toBe('yes')
    expect(tooClose(lib, [{ frames: wave(4, 5) }])).toBeNull()
    expect(tooClose(lib, [{ frames: wave(1, 5) }], lib.signs[0].id)).toBeNull()
  })
})
