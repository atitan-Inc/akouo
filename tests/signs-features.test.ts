import { describe, expect, it } from 'vitest'
import { encode, encodeHold, encodeSegment, FEATURES, GAP_FILL_MS, handShape, STEPS, travel } from '@shared/signs/features'
import { hold, jitter, move, place, shape } from './signs/synth'
import type { Frame } from '@shared/signs/types'

const POSITIONS = 126 // where the six position numbers start in a row

describe('hand shape', () => {
  it('a hand looks the same near and far, left or right of the picture', () => {
    const a = handShape(place(shape(1), 0.3, 0.4, 1))
    const b = handShape(place(shape(1), 0.7, 0.2, 2.5))
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5))
    expect(a).toHaveLength(63)
  })

  it('different hands look different', () => {
    const a = handShape(shape(1)), b = handShape(shape(2))
    expect(Math.hypot(...a.map((v, i) => v - b[i]))).toBeGreaterThan(0.5)
  })
})

describe('encode', () => {
  it('encode gives STEPS rows of FEATURES numbers whatever the speed', () => {
    const slow = encode(move(shape(1), [0.3, 0.5], [0.6, 0.5], 1600))
    const fast = encode(move(shape(1), [0.3, 0.5], [0.6, 0.5], 600))
    expect(slow).toHaveLength(STEPS); expect(slow[0]).toHaveLength(FEATURES)
    slow.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(fast[i][j], 1)))
  })

  it('a left hand fills the left slot and leaves the right at zero', () => {
    const row = encode(hold(shape(1), 400, 'left'))[0]
    expect(row.slice(0, 63).every((v) => v === 0)).toBe(true)
    expect(row.slice(63, 126).some((v) => v !== 0)).toBe(true)
  })

  it('encode of no pictures is empty', () => expect(encode([])).toEqual([]))

  it('measures movement from where the sign started, in palm sizes', () => {
    const hand = shape(1)
    const palm = Math.hypot(...hand[9])
    const rows = encode(move(hand, [0.3, 0.5], [0.6, 0.4], 800))
    expect(rows[0].slice(POSITIONS)).toEqual([0, 0, 0, 0, 0, 0])
    const [dx, dy, ...rest] = rows[STEPS - 1].slice(POSITIONS)
    expect(dx).toBeCloseTo(0.3 / palm, 5)
    expect(dy).toBeCloseTo(-0.1 / palm, 5)
    expect(rest).toEqual([0, 0, 0, 0])
  })

  it('places both hands against the first one and against each other', () => {
    const hand = shape(1)
    const palm = Math.hypot(...hand[9])
    const frames = hold(place(hand, 0.3, 0.5), 400).map((f) => ({
      t: f.t,
      hands: [...f.hands, { side: 'left' as const, points: place(hand, 0.6, 0.6) }]
    }))
    const got = encode(frames)[0].slice(POSITIONS)
    const want = [0, 0, 0.3, 0.1, -0.3, -0.1].map((v) => v / palm)
    got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 5))
  })
})

describe('encode with two hands', () => {
  it('does not care which order the tracker lists them in', () => {
    const left = move(shape(2), [0.6, 0.6], [0.7, 0.4], 800, 'left')
    const frames = move(shape(1), [0.3, 0.5], [0.4, 0.5], 800).map((f, i) => ({
      t: f.t,
      hands: [...f.hands, ...left[i].hands]
    }))
    const reversed = frames.map((f) => ({ t: f.t, hands: [...f.hands].reverse() }))
    expect(encode(reversed)).toEqual(encode(frames))
  })
})

describe('encode and time', () => {
  it('resamples by time, not by picture number', () => {
    const hand = shape(1)
    const palm = Math.hypot(...hand[9])
    const at = (t: number, x: number): Frame => ({ t, hands: [{ side: 'right', points: place(hand, x, 0.5) }] })
    const rows = encode([at(0, 0.3), at(100, 0.4), at(1000, 0.5)])
    const t = (1000 * 12) / (STEPS - 1)
    const x = 0.4 + 0.1 * ((t - 100) / 900)
    expect(rows[12][POSITIONS]).toBeCloseTo((x - 0.3) / palm, 5)
  })
})

describe('encode when the tracker loses a hand', () => {
  const clean = move(shape(1), [0.3, 0.5], [0.6, 0.4], 1000)
  const without = (from: number, to: number): Frame[] =>
    clean.map((f) => (f.t >= from && f.t < to ? { t: f.t, hands: [] } : f))
  const apart = (a: number[][], b: number[][]) =>
    a.reduce((sum, row, i) => sum + Math.hypot(...row.map((v, j) => v - b[i][j])), 0) / a.length

  it('fills a short gap from the pictures around it', () => {
    const lost = without(400, 520)
    expect(lost.filter((f) => f.hands.length === 0)).toHaveLength(3)
    expect(apart(encode(lost), encode(clean))).toBeLessThan(0.1)
  })

  it('holds the nearest hand at the start and the end', () => {
    const still = hold(shape(1), 1000)
    const lost = still.map((f) => (f.t < 120 || f.t > 880 ? { t: f.t, hands: [] } : f))
    expect(apart(encode(lost), encode(still))).toBeLessThan(1e-9)
  })

  it('leaves a long absence as zeros', () => {
    expect(GAP_FILL_MS).toBe(150)
    const rows = encode(without(320, 720))
    const inside = rows.filter((_, i) => {
      const t = (1000 * i) / (STEPS - 1)
      return t >= 320 && t <= 680
    })
    expect(inside.length).toBeGreaterThan(5)
    inside.forEach((row) => expect(row.slice(0, 63).every((v) => v === 0)).toBe(true))
  })

  it('does not change the pictures it was given', () => {
    const lost = without(400, 520)
    const before = structuredClone(lost)
    encode(lost)
    expect(lost).toEqual(before)
  })
})

describe('travel', () => {
  const hand = shape(1)
  const palm = Math.hypot(...hand[9])

  it('is the wrist movement in palm sizes', () => {
    const [a, b] = move(hand, [0.3, 0.5], [0.33, 0.54], 40)
    expect(travel(a, b)).toBeCloseTo(0.05 / palm, 5)
  })

  it('takes the hand that moved the most', () => {
    const [a, b] = move(hand, [0.3, 0.5], [0.4, 0.5], 40)
    const still = { side: 'left' as const, points: place(hand, 0.7, 0.5) }
    a.hands.push(still); b.hands.unshift(still)
    expect(travel(a, b)).toBeCloseTo(0.1 / palm, 5)
  })

  it('is zero when no hand is in both pictures', () => {
    expect(travel(hold(hand, 0)[0], hold(hand, 0, 'left')[0])).toBe(0)
    expect(travel({ t: 0, hands: [] }, { t: 40, hands: [] })).toBe(0)
  })
})

describe('made-up movements', () => {
  it('run at 25 pictures a second and end on time', () => {
    const frames = hold(shape(1), 400, 'right', 1000)
    expect(frames.map((f) => f.t)).toEqual([1000, 1040, 1080, 1120, 1160, 1200, 1240, 1280, 1320, 1360, 1400])
  })

  it('shake the same way every time for the same seed', () => {
    const frames = hold(shape(1), 200)
    const shaken = jitter(frames, 0.01, 7)
    expect(shaken).toEqual(jitter(frames, 0.01, 7))
    expect(shaken).not.toEqual(frames)
    shaken.forEach((f, i) => f.hands[0].points.forEach((p, j) =>
      p.forEach((v, k) => expect(Math.abs(v - frames[i].hands[0].points[j][k])).toBeLessThanOrEqual(0.01))))
  })
})

describe('encodeSegment', () => {
  const segment = hold(shape(3), 400)

  it('encodes a segment like encode does', () => {
    expect(encodeSegment(segment)).toEqual(encode(segment))
  })

  it('gives a hand back its side when one picture names it wrongly', () => {
    const flipped = segment.map((f, i) => (i === 3 ? { t: f.t, hands: [{ ...f.hands[0], side: 'left' as const }] } : f))
    expect(encode(flipped)).not.toEqual(encode(segment))
    expect(encodeSegment(flipped)).toEqual(encode(segment))
  })

  it('leaves a real change of hands alone', () => {
    const swapped = [...hold(shape(3), 200), ...hold(shape(4), 200, 'left', 240)]
    expect(encodeSegment(swapped)).toEqual(encode(swapped))
  })
})

describe('encodeHold', () => {
  const hand = shape(3)
  const held = (points = place(hand, 0.5, 0.5)) => hold(points, 400, 'right', 440)

  it('is the closing hand shape in every row, with no positions', () => {
    const rows = encodeHold([...move(shape(8), [0.5, 0.9], [0.5, 0.5], 400), ...held()])
    expect(rows).toHaveLength(STEPS)
    const want = [...handShape(hand), ...new Array<number>(FEATURES - 63).fill(0)]
    rows.forEach((row) => row.forEach((v, i) => expect(v).toBeCloseTo(want[i], 5)))
  })

  it('does not depend on where the hand is or how it got there', () => {
    const raised = encodeHold([...move(hand, [0.5, 0.9], [0.5, 0.5], 400), ...held()])
    const elsewhere = encodeHold(held(place(hand, 0.2, 0.3)))
    raised[0].forEach((v, i) => expect(v).toBeCloseTo(elsewhere[0][i], 5))
  })

  it('evens out the tracker’s jitter', () => {
    const off = (rows: number[][]) => Math.hypot(...rows[0].slice(0, 63).map((v, i) => v - handShape(hand)[i]))
    const shaken = jitter(held(), 0.004, 1)
    expect(off(encodeHold(shaken))).toBeLessThan(off(encode(shaken)) / 2)
  })

  it('puts up with a wrong side label and a hand lost for a moment', () => {
    const film = held()
    const wrong = film.map((f, i) => (i === 3 ? { t: f.t, hands: [{ ...f.hands[0], side: 'left' as const }] } : f))
    const lost = film.map((f, i) => (i > 8 ? { t: f.t, hands: [] } : f))
    for (const frames of [wrong, lost]) encodeHold(frames)[0].forEach((v, i) => expect(v).toBeCloseTo(encodeHold(film)[0][i], 5))
  })

  it('of no pictures is empty', () => expect(encodeHold([])).toEqual([]))
})
