import { describe, expect, it } from 'vitest'
import { anchor, features, handSize, palmFacing, thumbAngle } from '../src/shared/hands/geometry'
import { ShapeReader, type Samples } from '../src/shared/hands/shapes'
import { makeHand } from './hands-helpers'

const HANDS = {
  point: () => makeHand({ out: ['index'], thumb: [1 + Math.random() * 0.3, -1.2] }),
  pinchIndex: () => makeHand({ out: ['index'], thumb: [0.34 + Math.random() * 0.05, -1.95] }),
  pinchMiddle: () => makeHand({ out: ['index', 'middle'], thumb: [0.1, -1.95 + Math.random() * 0.05] }),
  twoFingers: () => makeHand({ out: ['index', 'middle'], thumb: [0, -0.8 + Math.random() * 0.05] }),
  fist: () => makeHand({ thumb: [0.1, -0.9 + Math.random() * 0.05] }),
  thumb: () => makeHand({ thumb: [1.1, -0.4 - Math.random() * 0.2] }),
  pinky: () => makeHand({ out: ['little'], thumb: [0.1, -0.9 + Math.random() * 0.05] }),
  palm: () => makeHand({ out: ['index', 'middle', 'ring', 'little'], thumb: [1.1, -0.9 + Math.random() * 0.1] })
}
const samples = Object.fromEntries(
  Object.entries(HANDS).map(([shape, hand]) => [shape, Array.from({ length: 30 }, () => features(hand()))])
) as Samples

describe('measuring a hand', () => {
  it('gives the same shape numbers wherever the hand is, however big, and for either hand', () => {
    const a = features(makeHand({ out: ['index'], thumb: [1, -1] }))
    const b = features(makeHand({ out: ['index'], thumb: [1, -1], at: [0.3, 0.4], size: 0.05, side: 'left' }))
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6))
  })
  it('knows which way the thumb points, on both hands', () => {
    for (const side of ['left', 'right'] as const) {
      expect(thumbAngle(makeHand({ thumb: [0.35, -1.2], side }))).toBeCloseTo(90)
      expect(thumbAngle(makeHand({ thumb: [1.2, -0.35], side }))).toBeCloseTo(0)
      expect(thumbAngle(makeHand({ thumb: [0.35, 0.5], side }))).toBeCloseTo(-90)
    }
  })
  it('tells the palm from the back of the hand', () => {
    const right = makeHand({ out: ['index'] })
    expect(palmFacing(right)).toBe(true)
    expect(palmFacing(makeHand({ side: 'left' }))).toBe(true)
    expect(palmFacing({ ...right, side: 'left' })).toBe(false) // the same picture of a left hand shows its back
  })
  it('does not move the anchor when the fingers do', () => {
    expect(anchor(makeHand({ out: ['index'], thumb: [1, -1] }))).toEqual(anchor(makeHand({ thumb: [0.3, -1.9] })))
    expect(handSize(makeHand({ size: 0.2 }))).toBeCloseTo(0.2, 1)
  })
})

describe('reading shapes', () => {
  const reader = ShapeReader.from(samples)!
  it('recognises every trained shape, on the hand that was not trained too', () => {
    for (const [shape, hand] of Object.entries(HANDS)) expect(reader.read(hand(), null), shape).toBe(shape)
    expect(reader.read(makeHand({ out: ['index'], thumb: [1.1, -1.2], side: 'left' }), null)).toBe('point')
  })
  it('needs fingertips to touch for a pinch, and holds one through a wobble', () => {
    const nearly = makeHand({ out: ['index'], thumb: [0.5, -1.8] })
    expect(reader.read(nearly, 'point')).toBe('point')
    const wobble = makeHand({ out: ['index'], thumb: [0.42, -1.92] })
    expect(reader.read(wobble, 'pinchIndex')).toBe('pinchIndex')
  })
  it('asks for a closer touch when firmer', () => {
    const touch = makeHand({ out: ['index'], thumb: [0.38, -1.95] })
    expect(reader.read(touch, 'point', 1)).toBe('pinchIndex')
    expect(reader.read(touch, 'point', 4)).toBe('point')
  })
  it('says nothing for a hand unlike any trained', () => {
    expect(reader.read(makeHand({ out: ['ring'], thumb: [-3, 3] }), null)).toBeNull()
  })
  it('measures the gap from closed to wide', () => {
    expect(reader.openness(HANDS.pinchIndex())).toBe(0)
    expect(reader.openness(makeHand({ out: ['index'], thumb: [2, -1] }))).toBe(1)
  })
  it('needs training for the shapes the mouse cannot do without', () => {
    expect(ShapeReader.from({})).toBeNull()
    expect(ShapeReader.from({ point: samples.point, pinchIndex: samples.pinchIndex })).not.toBeNull()
  })
})
