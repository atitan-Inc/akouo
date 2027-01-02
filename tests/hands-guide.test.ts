import { describe, expect, it } from 'vitest'
import { Training, canSkip, checks } from '../src/shared/hands/guide'
import { SHAPES, type Shape } from '../src/shared/hands/shapes'
import { HandsReader, accuracy, cleanTaught, taughtShapes, tilt, toRow } from '../src/shared/hands/taught'
import type { HandFrame } from '../src/shared/signs/types'
import { makeHand, turned } from './hands-helpers'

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
type Look = Parameters<typeof makeHand>[0]
const both = (o: Look) => [makeHand({ ...o, at: [0.5, 0.7] }), makeHand({ ...o, at: [1.3, 0.7], side: 'left' })]
function play(tr: Training, ms: number, hands: HandFrame[], from = 0) {
  let t = from
  for (; t < from + ms; t += STEP) tr.push(hands, t)
  return t
}

describe('training', () => {
  it.each(SHAPES)('accepts a good %s, turned or tilted too', (shape) => {
    const hand = makeHand(HANDS[shape])
    for (const h of [hand, turned(hand, 70), turned(hand, -120), tilt(hand, 0.8, 1), { ...hand, side: 'left' as const }]) {
      expect(checks(shape, h).filter((c) => !c.ok)).toEqual([])
    }
  })

  it('says which finger is wrong', () => {
    const wrong = checks('point', makeHand({ ...HANDS.point, out: ['index', 'ring'] })).filter((c) => !c.ok)
    expect(wrong.map((c) => [c.id, c.fingers])).toEqual([['ringCurled', ['ring']]])
  })

  it('takes two fingers in a V, and three with the pinky half up', () => {
    const v = makeHand(HANDS.twoFingers)
    v.points[8] = [v.points[8][0] + 0.1, v.points[8][1], 0]
    v.points[7] = [v.points[7][0] + 0.06, v.points[7][1], 0]
    v.points[6] = [v.points[6][0] + 0.03, v.points[6][1], 0]
    expect(checks('twoFingers', v).every((c) => c.ok)).toBe(true)
    const three = makeHand({ out: ['index', 'middle', 'ring', 'little'] })
    for (const i of [18, 19, 20]) three.points[i] = [three.points[i][0], three.points[17][1] - 0.15 * 0.12 * (i - 17), 0]
    expect(checks('three', three).every((c) => c.ok)).toBe(true)
  })

  it('records nothing until a hand has been in position for a moment', () => {
    const tr = new Training()
    let t = play(tr, 3000, both(HANDS.fist))
    t = play(tr, 500, both(HANDS.point), t)
    expect([tr.hands.left.recording, tr.taught]).toEqual([false, { left: {}, right: {} }])
    play(tr, 400, both(HANDS.point), t)
    expect([tr.hands.left.recording, tr.hands.right.recording]).toEqual([true, true])
  })

  it('pauses one hand while it is out of position, and the other goes on', () => {
    const tr = new Training()
    const [right, left] = both(HANDS.point)
    let t = play(tr, 2000, [right, left])
    const before = tr.hands.left.progress
    t = play(tr, 1000, [right, both(HANDS.fist)[1]], t)
    play(tr, 1000, [right], t)
    expect(tr.hands.left.progress).toBe(before)
    expect(tr.hands.right.progress).toBeGreaterThan(before + 0.3)
  })

  it('takes one hand after the other, or just one', () => {
    const tr = new Training()
    const [right, left] = both(HANDS.point)
    let t = play(tr, 6000, [right])
    expect([tr.step, tr.canNext]).toEqual([0, true])
    t = play(tr, 6000, [left], t)
    expect(tr.step).toBe(1)
    play(tr, 6000, [both(HANDS.pinchIndex)[0]], t)
    tr.skip()
    expect(tr.step).toBe(2)
    const reader = HandsReader.from(tr.taught)!
    expect(reader.read(both(HANDS.pinchIndex)[1], null)).toBe('pinchIndex') // the left hand borrows it
  })

  it('goes through every shape and then reads them from any angle', () => {
    const tr = new Training()
    let t = 0
    for (const shape of SHAPES) t = play(tr, 5800, both(HANDS[shape]), t)
    expect(tr.done).toBe(true)
    expect(taughtShapes(tr.taught)).toEqual([...SHAPES])
    expect(Object.values(accuracy(tr.taught))).toEqual(SHAPES.map(() => 1))
    const reader = HandsReader.from(cleanTaught(JSON.parse(JSON.stringify(tr.taught))))!
    for (const shape of SHAPES) {
      for (const h of both(HANDS[shape])) {
        for (const seen of [h, turned(h, 80), turned(h, -130), tilt(h, 0.85, 1), tilt(h, 1, 0.75)]) expect(reader.read(seen, shape), `${shape} ${h.side}`).toBe(shape)
      }
    }
  })

  it('only skips shapes the cursor can do without', () => {
    expect(SHAPES.filter((s) => !canSkip(s))).toEqual(['point', 'pinchIndex'])
    const tr = new Training()
    tr.skip()
    expect(tr.step).toBe(0)
  })

  it('ignores damaged training', () => {
    const row = toRow(makeHand())
    expect(cleanTaught({ right: { point: [row, [1, 2], null, ['a']], nonsense: [row] }, left: 3 })).toEqual({ left: {}, right: { point: [row] } })
    expect(cleanTaught(null)).toEqual({ left: {}, right: {} })
  })
})
