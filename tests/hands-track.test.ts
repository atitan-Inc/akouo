import { describe, expect, it } from 'vitest'
import { HandTracks, type TrackedHand } from '../src/shared/hands/track'
import type { HandFrame } from '../src/shared/signs/types'
import { flipped, makeHand, turned } from './hands-helpers'

const PALM = { out: ['index', 'middle', 'ring', 'little'] as ('index' | 'middle' | 'ring' | 'little')[], thumb: [1.3, -0.9] as [number, number] }
const right = makeHand({ ...PALM, at: [0.5, 0.7] })
const left = makeHand({ ...PALM, at: [1.3, 0.7], side: 'left' })
const called = (h: HandFrame, side: HandFrame['side']) => ({ ...h, side }) // what the tracker guesses

class Play {
  t = 0
  tracks = new HandTracks()
  show(ms: number, ...hands: HandFrame[]): TrackedHand[] {
    let out: TrackedHand[] = []
    for (const end = this.t + ms; this.t < end; this.t += 33) out = this.tracks.follow({ t: this.t, hands })
    return out
  }
}
const look = (hands: TrackedHand[]) => hands.map((h) => [h.side, h.palm])

describe('following hands', () => {
  it('keeps a hand the same one while the wrist turns and the tracker changes its mind', () => {
    const p = new Play()
    expect(look(p.show(400, right))).toEqual([['right', true]])
    for (let a = 0; a <= 90; a += 5) expect(look(p.show(33, called(turned(right, a), a > 40 ? 'left' : 'right')))).toEqual([['right', true]])
  })

  it('sees the hand turn over, not a different hand', () => {
    const p = new Play()
    p.show(400, right)
    expect(look(p.show(300, called(flipped(right), 'left')))).toEqual([['right', false]])
    expect(look(p.show(300, right))).toEqual([['right', true]])
  })

  it('does not flicker when the hand is edge-on', () => {
    const p = new Play()
    p.show(400, right)
    const thin = (by: number) => ({ ...right, points: right.points.map(([x, y]) => [0.5 + (x - 0.5) * by, y, 0]) }) as HandFrame
    expect(look(p.show(500, thin(-0.1)))).toEqual([['right', true]])
  })

  it('tells two hands apart by where they are when both are called the same', () => {
    expect(look(new Play().show(400, called(left, 'right'), right))).toEqual([['left', true], ['right', true]])
    expect(look(new Play().show(400, called(left, 'right'), called(right, 'left')))).toEqual([['left', true], ['right', true]])
  })

  it('tells them apart from the back too', () => {
    expect(look(new Play().show(400, called(flipped(left), 'right'), called(flipped(right), 'left')))).toEqual([['left', false], ['right', false]])
  })

  it('corrects a hand it got wrong once the other one shows', () => {
    const p = new Play()
    const odd = called(flipped({ ...right, points: right.points.map(([x, y]) => [x + 0.4, y, 0]) }), 'left') // near the middle
    expect(look(p.show(400, odd))[0][0]).toBe('left')
    expect(look(p.show(400, odd, left))).toEqual([['right', false], ['left', true]])
  })

  it('remembers a hand that drops out for a moment', () => {
    const p = new Play()
    p.show(400, right)
    p.show(300)
    expect(look(p.show(33, called(flipped(right), 'left')))[0][0]).toBe('right')
  })

  it('does not swap hands that pass close to each other', () => {
    const p = new Play()
    p.show(400, right, left)
    const near = (h: HandFrame, x: number) => ({ ...h, points: h.points.map(([a, b]) => [a + x, b, 0]) }) as HandFrame
    for (let x = 0; x <= 0.45; x += 0.03) p.show(33, near(right, x), near(left, -x))
    expect(p.show(33, near(right, 0.45), near(left, -0.45)).map((h) => h.side)).toEqual(['right', 'left'])
  })
})
