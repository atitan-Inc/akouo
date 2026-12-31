import { describe, expect, it } from 'vitest'
import { encode, FEATURES, handShape, STEPS, travel } from '@shared/signs/features'
import { hold, jitter, move, place, shape } from './signs/synth'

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
