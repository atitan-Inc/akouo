import { describe, expect, it } from 'vitest'
import { Controller, type HandEvent, type Output } from '../src/shared/hands/controller'
import { desktopKeys, preset, type GestureMap, type Preset, type Side } from '../src/shared/hands/map'
import type { Shape } from '../src/shared/hands/shapes'
import type { HandFrame } from '../src/shared/signs/types'
import { makeHand } from './hands-helpers'

const STEP = 1000 / 30
type Pose = { shape: Shape | null; to?: [number, number]; thumb?: [number, number]; back?: boolean }

/** Plays hands at 30 pictures a second. Movement is as the user sees it: x right, y down. */
class Rig {
  t = 0
  gap = 0.5
  last: Output = { steer: [0, 0], scroll: 0, pointing: false, events: [] }
  private shapes = new Map<Side, Shape | null>()
  private at: Record<Side, [number, number]> = { left: [1.3, 0.7], right: [0.5, 0.7] }
  controller: Controller
  constructor(map: GestureMap | Preset = 'twoHands') {
    const reader = { read: (h: HandFrame) => this.shapes.get(h.side) ?? null, openness: () => this.gap }
    this.controller = new Controller(reader, typeof map === 'string' ? preset(map, 'right') : map)
  }
  play(ms: number, hands: Partial<Record<Side, Pose>>): { events: HandEvent[]; steer: [number, number]; scroll: number } {
    const n = Math.round(ms / STEP)
    const events: HandEvent[] = []
    const steer: [number, number] = [0, 0]
    let scroll = 0
    for (let i = 0; i < n; i++) {
      this.t += STEP
      const seen = (Object.entries(hands) as [Side, Pose][]).map(([side, pose]) => {
        this.shapes.set(side, pose.shape)
        this.at[side][0] -= (pose.to?.[0] ?? 0) / n // the picture is not mirrored
        this.at[side][1] += (pose.to?.[1] ?? 0) / n
        const hand = makeHand({ at: this.at[side], thumb: pose.thumb, side })
        if (pose.back) hand.points = makeHand({ at: this.at[side], side: side === 'left' ? 'right' : 'left' }).points
        return hand
      })
      const out = (this.last = this.controller.update({ t: this.t, hands: seen }))
      events.push(...out.events)
      steer[0] += (out.steer[0] * STEP) / 1000
      steer[1] += (out.steer[1] * STEP) / 1000
      scroll += (out.scroll * STEP) / 1000
    }
    return { events, steer, scroll }
  }
}
const UP: [number, number] = [0.35, -1.3]
const LEVEL: [number, number] = [1.3, -0.35]
const LEFT_DOWN = { button: 'left', down: true }
const LEFT_UP = { button: 'left', down: false }

describe('steering', () => {
  it('ignores a hand passing by', () => {
    expect(new Rig().play(300, { right: { shape: 'point', to: [0.3, 0] } }).steer).toEqual([0, 0])
  })
  it('keeps going while off center, the way the user moved, and stops at center', () => {
    const r = new Rig()
    r.play(600, { right: { shape: 'point' } })
    r.play(300, { right: { shape: 'point', to: [0.1, -0.1] } })
    const moved = r.play(500, { right: { shape: 'point' } }).steer
    expect(moved[0]).toBeGreaterThan(50)
    expect(moved[1]).toBeLessThan(-50)
    r.play(500, { right: { shape: 'point', to: [-0.1, 0.1] } })
    r.play(200, { right: { shape: 'point' } })
    expect(r.play(300, { right: { shape: 'point' } }).steer).toEqual([0, 0])
  })
  it('is linear in the finger gap, which matters more than the distance', () => {
    const speed = (gap: number, off: number) => {
      const r = new Rig()
      r.gap = gap
      r.play(600, { right: { shape: 'point' } })
      r.play(300, { right: { shape: 'point', to: [off, 0] } })
      r.play(1000, { right: { shape: 'point' } })
      return r.last.steer[0]
    }
    expect(speed(1, 0.1) - speed(0.5, 0.1)).toBeCloseTo(speed(0.5, 0.1) - speed(0, 0.1), 0)
    expect(speed(1, 0.1) - speed(0, 0.1)).toBeGreaterThan(2 * (speed(0, 0.25) - speed(0, 0.1)))
  })
})

describe('clicking', () => {
  it('clicks with one hand while the other steers on', () => {
    const r = new Rig()
    r.play(600, { right: { shape: 'point' }, left: { shape: null } })
    r.play(300, { right: { shape: 'point', to: [0.1, 0] }, left: { shape: null } })
    const held = r.play(300, { right: { shape: 'point' }, left: { shape: 'pinchIndex' } })
    expect(held.events).toEqual([LEFT_DOWN])
    expect(held.steer[0]).toBeGreaterThan(50) // so this drags
    expect(r.play(100, { right: { shape: 'point' }, left: { shape: null } }).events).toEqual([]) // one bad picture or three does not let go
    expect(r.play(400, { right: { shape: 'point' }, left: { shape: 'point' } }).events).toEqual([LEFT_UP])
  })
  it('does not click with the steering hand in the two-hand preset', () => {
    const r = new Rig()
    r.play(600, { right: { shape: 'point' } })
    expect(r.play(300, { right: { shape: 'pinchIndex' } }).events).toEqual([])
  })
  it('with one hand, a tap clicks without moving and a held pinch drags', () => {
    const r = new Rig('oneHand')
    r.play(600, { right: { shape: 'point' } })
    const tap = r.play(150, { right: { shape: 'pinchIndex', to: [0.005, 0] } })
    expect(tap.events).toEqual([LEFT_DOWN])
    expect(tap.steer).toEqual([0, 0])
    r.play(200, { right: { shape: 'point' } })
    expect(r.play(600, { right: { shape: 'pinchIndex', to: [0.15, 0] } }).steer[0]).toBeGreaterThan(30)
  })
  it('never clicks while a fist opens', () => {
    const r = new Rig('oneHand')
    r.play(600, { right: { shape: 'fist' } })
    expect(r.play(200, { right: { shape: 'pinchIndex' } }).events).toEqual([])
  })
  it('lets go when the hand is lost or hand mouse stops, and only once', () => {
    const r = new Rig()
    r.play(600, { left: { shape: null } })
    expect(r.play(200, { left: { shape: 'pinchIndex' } }).events).toEqual([LEFT_DOWN])
    expect(r.play(200, {}).events).toEqual([]) // out of sight for a moment
    expect(r.play(300, {}).events).toEqual([LEFT_UP])
    expect(r.controller.stop().events).toEqual([])
  })
})

describe('thumb', () => {
  it('scrolls by tilt when it starts sideways, and straight up then is not a press', () => {
    const r = new Rig()
    expect(r.play(900, { right: { shape: 'thumb', thumb: LEVEL } }).scroll).toBe(0)
    const up = r.play(500, { right: { shape: 'thumb', thumb: UP } })
    expect(up.scroll).toBeGreaterThan(500)
    expect(up.events).toEqual([])
    expect(r.play(500, { right: { shape: 'thumb', thumb: [1, 0.2] } }).scroll).toBeLessThan(-100)
  })
  it('presses Enter once for a straight thumbs up, and does not scroll after', () => {
    const r = new Rig()
    expect(r.play(1500, { right: { shape: 'thumb', thumb: UP } }).events).toEqual([{ keys: 'Return' }])
    expect(r.play(500, { right: { shape: 'thumb', thumb: LEVEL } }).scroll).toBe(0)
  })
  it('swinging up through sideways is a press, not a scroll', () => {
    const r = new Rig()
    r.play(600, { right: { shape: 'fist' } })
    const a = r.play(100, { right: { shape: 'thumb', thumb: LEVEL } })
    const b = r.play(500, { right: { shape: 'thumb', thumb: UP } })
    expect([...a.events, ...b.events]).toEqual([{ keys: 'Return' }])
    expect(a.scroll + b.scroll).toBe(0)
  })
})

describe('two-finger scrolling, when assigned', () => {
  it('follows the hand, ignores the way back, and reverses after a pause', () => {
    const r = new Rig([{ hand: 'right', gesture: 'twoFingers', action: { kind: 'scroll' } }])
    const go = (y: number) => r.play(300, { right: { shape: 'twoFingers', to: [0, y] } }).scroll
    r.play(600, { right: { shape: 'twoFingers' } })
    for (let i = 0; i < 3; i++) {
      expect(go(-0.1)).toBeLessThan(-50)
      expect(go(0.1)).toBeLessThanOrEqual(0)
    }
    r.play(700, { right: { shape: 'twoFingers' } })
    expect(go(0.1)).toBeGreaterThan(50)
  })
})

describe('desktops', () => {
  it('moves one desktop for each slide and none for the way back', () => {
    const r = new Rig()
    const slide = (x: number) => r.play(250, { right: { shape: 'pinky', to: [x, 0] } }).events
    r.play(700, { right: { shape: 'pinky' } })
    expect(slide(-0.25)).toEqual([{ keys: desktopKeys().pinkyLeft }])
    expect(slide(0.25)).toEqual([])
    expect(r.play(700, { right: { shape: 'pinky' } }).events).toEqual([])
    expect(slide(0.25)).toEqual([{ keys: desktopKeys().pinkyRight }])
  })
  it('ignores a slow drift', () => {
    const r = new Rig()
    r.play(700, { right: { shape: 'pinky' } })
    expect(r.play(3000, { right: { shape: 'pinky', to: [0.3, 0] } }).events).toEqual([])
  })
})

describe('an open palm that moves the cursor', () => {
  const map: GestureMap = [{ hand: 'right', gesture: 'palm', action: { kind: 'move' } }, { hand: 'right', gesture: 'pinchIndex', action: { kind: 'button', button: 'left' } }]
  const speed = (off: number) => {
    const r = new Rig(map)
    r.play(600, { right: { shape: 'palm' } })
    r.play(300, { right: { shape: 'palm', to: [off, 0] } })
    r.play(500, { right: { shape: 'palm' } })
    return r.last
  }
  it('stays put where it opened, and goes faster the farther the hand moves', () => {
    expect(speed(0)).toMatchObject({ steer: [0, 0], pointing: true })
    expect(speed(0.1).steer[0]).toBeGreaterThan(100)
    expect(speed(0.2).steer[0]).toBeGreaterThan(speed(0.1).steer[0] * 1.5)
    expect(speed(-0.1).steer[0]).toBeLessThan(-100)
  })
  it('stops when the hand closes, and can click and drag', () => {
    const r = new Rig(map)
    r.play(600, { right: { shape: 'palm' } })
    r.play(300, { right: { shape: 'palm', to: [0.1, 0] } })
    expect(r.play(300, { right: { shape: 'pinchIndex' } }).events).toEqual([LEFT_DOWN])
    expect(r.play(500, { right: { shape: 'pinchIndex', to: [0.1, 0] } }).steer[0]).toBeGreaterThan(20)
    expect(r.play(300, { right: { shape: 'palm' } }).events).toEqual([LEFT_UP])
    r.play(300, { right: { shape: 'fist' } })
    expect(r.play(300, { right: { shape: 'fist' } }).steer).toEqual([0, 0])
  })
  it('can move with the back of the hand and dictate with the palm', () => {
    const r = new Rig([{ hand: 'right', gesture: 'palm', facing: 'back', action: { kind: 'move' } }, { hand: 'right', gesture: 'palm', facing: 'palm', action: { kind: 'dictate' } }])
    r.play(600, { right: { shape: 'palm', back: true } })
    r.play(300, { right: { shape: 'palm', back: true, to: [0.1, 0] } })
    expect(r.play(300, { right: { shape: 'palm', back: true } }).steer[0]).toBeGreaterThan(20)
    expect(r.play(1100, { right: { shape: 'palm' } })).toMatchObject({ events: [{ dictate: 'start' }], steer: [0, 0] })
  })
})

describe('dictating', () => {
  const START = { dictate: 'start' }
  const started = () => {
    const r = new Rig()
    expect(r.play(1100, { left: { shape: 'palm' } }).events).toEqual([START])
    return r
  }
  it('starts for a still palm facing the camera, once', () => {
    const r = started()
    expect(r.play(2000, { left: { shape: 'palm' } }).events).toEqual([])
  })
  it('does not start for the back of the hand or a moving palm', () => {
    expect(new Rig().play(2000, { left: { shape: 'palm', back: true } }).events).toEqual([])
    expect(new Rig().play(1500, { left: { shape: 'palm', to: [-0.9, 0] } }).events).toEqual([])
  })
  it('finishes when the hand closes', () => {
    expect(started().play(400, { left: { shape: 'fist' } }).events).toEqual([{ dictate: 'finish' }])
  })
  it('goes on while the hand is down, and finishes with a fist later', () => {
    const r = started()
    expect(r.play(5000, {}).events).toEqual([])
    expect(r.play(900, { left: { shape: 'fist' } }).events).toEqual([{ dictate: 'finish' }])
  })
  it('cancels for two waves, not for one, and does not start again until the palm is shown afresh', () => {
    const r = started()
    const wave = (x: number) => r.play(200, { left: { shape: 'palm', to: [x, 0] } }).events
    expect([...wave(0.15), ...wave(-0.15)]).toEqual([])
    r.play(1000, { left: { shape: 'palm' } })
    expect([...wave(0.15), ...wave(-0.15), ...wave(0.15), ...wave(-0.15)]).toEqual([{ dictate: 'cancel' }])
    expect(r.play(1500, { left: { shape: 'palm' } }).events).toEqual([])
  })
  it('a fist does nothing when not dictating, and the cursor still works during it', () => {
    expect(new Rig().play(1000, { left: { shape: 'fist' } }).events).toEqual([])
    const r = started()
    r.play(600, { right: { shape: 'point' } })
    expect(r.play(500, { right: { shape: 'point', to: [0.15, 0] } }).steer[0]).toBeGreaterThan(20)
  })
})

describe('the gesture map', () => {
  it('holds a key for as long as the gesture, and lets go when the hand is lost', () => {
    const r = new Rig([{ hand: 'left', gesture: 'twoFingers', action: { kind: 'keys', keys: 'Shift', hold: true } }])
    expect(r.play(800, { left: { shape: 'twoFingers' } }).events).toEqual([{ keys: 'Shift', down: true }])
    expect(r.play(500, {}).events).toEqual([{ keys: 'Shift', down: false }])
  })
  it('waits for the time set on a gesture', () => {
    const r = new Rig([{ hand: 'left', gesture: 'twoFingers', holdMs: 1000, action: { kind: 'keys', keys: 'Command+C' } }])
    expect(r.play(1200, { left: { shape: 'twoFingers' } }).events).toEqual([])
    expect(r.play(400, { left: { shape: 'twoFingers' } }).events).toEqual([{ keys: 'Command+C' }])
  })
  it('gives each hand one action per gesture, in both presets and for both steering hands', () => {
    for (const name of ['oneHand', 'twoHands'] as const) {
      for (const side of ['left', 'right'] as const) {
        const keys = preset(name, side).map((b) => `${b.hand} ${b.gesture}`)
        expect(new Set(keys).size).toBe(keys.length)
        expect(preset(name, side)).toContainEqual({ hand: side, gesture: 'point', action: { kind: 'move' } })
      }
    }
  })
})

describe('both hands pinching', () => {
  const both = (left: Pose['to'], right: Pose['to']) => ({ left: { shape: 'pinchIndex', to: left } as Pose, right: { shape: 'pinchIndex', to: right } as Pose })
  const hold = () => {
    const rig = new Rig()
    rig.play(600, { left: { shape: 'point' }, right: { shape: 'point' } })
    const { events } = rig.play(300, { left: { shape: 'point' }, right: { shape: 'pinchIndex' } })
    events.push(...rig.play(300, both(undefined, undefined)).events)
    return { rig, events }
  }

  it('moves the window without clicking, steering or resizing it', () => {
    const { rig, events } = hold()
    const moved = rig.play(600, both([0.1, 0.05], [0.1, 0.05]))
    rig.play(300, both(undefined, undefined))
    const [x, y, w, h] = rig.last.window!
    expect(x).toBeGreaterThan(150)
    expect(y).toBeGreaterThan(70)
    expect([w, h]).toEqual([0, 0])
    expect([...events, ...moved.events]).toEqual([])
    expect(moved.steer).toEqual([0, 0])
  })

  it('grows it when the hands part, and shrinks it when they close', () => {
    const { rig } = hold()
    rig.play(600, both([-0.1, 0], [0.1, 0]))
    expect(rig.last.window![2]).toBeGreaterThan(200)
    expect(Math.abs(rig.last.window![0])).toBeLessThan(10)
    rig.play(900, both([0.2, 0], [-0.2, 0]))
    expect(rig.last.window![2]).toBeLessThan(-200)
  })

  it('lets go when either hand opens or goes out of sight', () => {
    const opened = hold().rig
    opened.play(300, { left: { shape: 'point' }, right: { shape: 'pinchIndex' } })
    expect(opened.last.window).toBeUndefined()
    const lost = hold().rig
    expect(lost.play(600, { right: { shape: 'pinchIndex' } }).events).toEqual([])
    expect(lost.last.window).toBeUndefined()
  })

  it('works when both pinch at once, and leaves a drag alone', () => {
    const together = new Rig()
    together.play(600, { left: { shape: 'point' }, right: { shape: 'point' } })
    expect(together.play(300, both(undefined, undefined)).events).toEqual([])
    expect(together.last.window).toBeDefined()

    const dragging = new Rig()
    dragging.play(600, { left: { shape: 'point' }, right: { shape: 'point' } })
    expect(dragging.play(400, { left: { shape: 'pinchIndex' }, right: { shape: 'point' } }).events).toEqual([LEFT_DOWN])
    expect(dragging.play(400, both(undefined, undefined)).events).toEqual([])
    expect(dragging.last.window).toBeUndefined()
  })
})
