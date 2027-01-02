import { describe, expect, it } from 'vitest'
import { Training, accuracy, canSkip, checks } from '../src/shared/hands/guide'
import { features } from '../src/shared/hands/geometry'
import { SHAPES, ShapeReader, type Shape } from '../src/shared/hands/shapes'
import { makeHand } from './hands-helpers'

const HANDS: Record<Shape, Parameters<typeof makeHand>[0]> = {
  point: { out: ['index'], thumb: [1.1, -1.2] },
  pinchIndex: { out: ['index', 'middle', 'ring', 'little'], thumb: [0.3, -1.95] },
  pinchMiddle: { out: ['index', 'middle', 'ring', 'little'], thumb: [0.1, -1.95] },
  twoFingers: { out: ['index', 'middle'] },
  fist: {},
  thumb: { thumb: [1.3, -0.5] },
  pinky: { out: ['little'] },
  one: { out: ['index'] },
  three: { out: ['index', 'middle', 'ring'] },
  four: { out: ['index', 'middle', 'ring', 'little'] },
  palm: { out: ['index', 'middle', 'ring', 'little'], thumb: [1.3, -0.9] }
}
const STEP = 1000 / 30
function play(tr: Training, ms: number, hand: ReturnType<typeof makeHand> | undefined, from = 0) {
  let t = from
  for (; t < from + ms; t += STEP) tr.push(hand, t)
  return t
}

describe('training', () => {
  it.each(SHAPES)('accepts a good %s', (shape) => {
    expect(checks(shape, makeHand(HANDS[shape])).filter((c) => !c.ok)).toEqual([])
  })

  it('says which finger is wrong', () => {
    const wrong = checks('point', makeHand({ ...HANDS.point, out: ['index', 'ring'] })).filter((c) => !c.ok)
    expect(wrong.map((c) => [c.id, c.fingers])).toEqual([['ringCurled', ['ring']]])
  })

  it('records nothing until the hand has been in position for a moment', () => {
    const tr = new Training()
    let t = play(tr, 3000, makeHand(HANDS.fist))
    t = play(tr, 500, makeHand(HANDS.point), t)
    expect([tr.phase, tr.samples]).toEqual(['waiting', {}])
    play(tr, 400, makeHand(HANDS.point), t)
    expect(tr.phase).toBe('recording')
  })

  it('pauses while the hand is out of position or out of sight', () => {
    const tr = new Training()
    let t = play(tr, 2000, makeHand(HANDS.point))
    const { progress } = tr
    t = play(tr, 2000, makeHand(HANDS.fist), t)
    play(tr, 2000, undefined, t)
    expect(tr.progress).toBe(progress)
    expect(tr.step).toBe(0)
  })

  it('goes through every shape and can then tell them apart', () => {
    const tr = new Training()
    let t = 0
    for (const shape of SHAPES) t = play(tr, 4700, makeHand(HANDS[shape]), t)
    expect(tr.phase).toBe('done')
    expect(Object.keys(tr.samples).sort()).toEqual([...SHAPES].sort())
    expect(Object.values(accuracy(tr.samples))).toEqual(SHAPES.map(() => 1))
    const reader = ShapeReader.from(tr.samples)!
    for (const shape of SHAPES) expect(reader.classify(features(makeHand(HANDS[shape])))).toBe(shape)
  })

  it('only skips shapes the cursor can do without', () => {
    expect(SHAPES.filter((s) => !canSkip(s))).toEqual(['point', 'pinchIndex'])
    const tr = new Training()
    tr.skip()
    expect(tr.step).toBe(0)
  })
})
