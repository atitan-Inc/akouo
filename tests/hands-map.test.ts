import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/shared/defaults'
import { Controller, type HandEvent } from '../src/shared/hands/controller'
import { GESTURES, bindingFor, canHold, choices, holdFor, mapFor, preset, rebind, steerWith, type Binding } from '../src/shared/hands/map'
import type { Shape } from '../src/shared/hands/shapes'
import { makeHand } from './hands-helpers'

const START = DEFAULT_SETTINGS.hands
function play(binding: Omit<Binding, 'hand'>, steps: [Shape | null, number][]): HandEvent[] {
  let shape: Shape | null = null
  const controller = new Controller({ read: () => shape, openness: () => 0.5 }, [{ hand: 'right', ...binding }])
  const events: HandEvent[] = []
  let t = 0
  for (const [next, ms] of steps) {
    shape = next
    for (const end = t + ms; t < end; t += 1000 / 30) events.push(...controller.update({ t, hands: [makeHand({ thumb: [0.35, -1.3] })] }).events)
  }
  return events
}

describe('changing gestures', () => {
  it('keeps everything else, and leaves the presets alone', () => {
    const keys = { kind: 'keys', keys: 'Command+C' } as const
    const mine = rebind(START, { hand: 'left', gesture: 'pinchMiddle', action: keys })
    expect(mine.preset).toBe('custom')
    expect(bindingFor(mapFor(mine), 'left', 'pinchMiddle')?.action).toEqual(keys)
    expect(mapFor(mine)).toHaveLength(mapFor(START).length)
    expect(mapFor({ ...mine, preset: 'twoHands' })).toEqual(preset('twoHands', 'right'))
  })

  it('can turn a gesture off, and ignores one with no keys yet', () => {
    const off = rebind(START, { hand: 'right', gesture: 'thumbUp', action: { kind: 'none' } })
    expect(bindingFor(mapFor(off), 'right', 'thumbUp')).toBeUndefined()
    expect(bindingFor(mapFor(rebind(off, { hand: 'right', gesture: 'thumbUp', action: { kind: 'keys', keys: '' } })), 'right', 'thumbUp')).toBeUndefined()
  })

  it('mirrors your own gestures when the steering hand changes', () => {
    const mine = rebind(START, { hand: 'right', gesture: 'twoFingers', action: { kind: 'scroll' } })
    const left = steerWith(mine, 'left')
    expect(bindingFor(mapFor(left), 'left', 'twoFingers')?.action.kind).toBe('scroll')
    expect(bindingFor(mapFor(left), 'left', 'point')?.action.kind).toBe('move')
    expect(steerWith(left, 'right')).toEqual(mine)
    expect(steerWith(mine, 'right')).toBe(mine)
  })

  it('offers only what a gesture can do', () => {
    for (const g of GESTURES) expect(choices(g).some((a) => 'hold' in a || a.kind === 'button')).toBe(canHold(g))
    expect(GESTURES.filter((g) => choices(g).some((a) => a.kind === 'move'))).toEqual(['point'])
    expect(holdFor({ hand: 'left', gesture: 'palm', action: { kind: 'dictate' } })).toBe(500)
    expect(holdFor({ hand: 'left', gesture: 'palm', action: { kind: 'dictate' }, holdMs: 900 })).toBe(900)
  })
})

describe('dictating with other gestures', () => {
  it('dictates while held', () => {
    const held = { gesture: 'pinchIndex', action: { kind: 'dictate', hold: true } } as const
    expect(play(held, [['point', 600], ['pinchIndex', 1500], ['point', 400]])).toEqual([{ dictate: 'start' }, { dictate: 'finish' }])
  })

  it('starts with a fist and finishes with the next one', () => {
    const fist = { gesture: 'fist', action: { kind: 'dictate' } } as const
    expect(play(fist, [['fist', 1500], ['twoFingers', 600], ['fist', 1500]])).toEqual([{ dictate: 'start' }, { dictate: 'finish' }])
  })

  it('holds a key for as long as the gesture', () => {
    const shift = { gesture: 'fist', action: { kind: 'keys', keys: 'Shift', hold: true } } as const
    expect(play(shift, [['fist', 1000], ['twoFingers', 400]])).toEqual([{ keys: 'Shift', down: true }, { keys: 'Shift', down: false }])
  })
})

describe('finger counts, apps and closing', () => {
  const notes = { kind: 'app', path: '/Applications/Notes.app', name: 'Notes' } as const

  it('opens an app once, only after a real hold', () => {
    const three = { gesture: 'three', action: notes } as const
    expect(play(three, [['three', 800], ['fist', 300]])).toEqual([]) // 400 to notice the hand, then 600
    expect(play(three, [['three', 3000]])).toEqual([{ open: notes.path }])
  })

  it('closes the front window once', () => {
    expect(play({ gesture: 'four', action: { kind: 'close' } }, [['four', 3000]])).toEqual([{ close: true }])
  })

  it('does nothing until an app is chosen', () => {
    expect(play({ gesture: 'three', action: { ...notes, path: '' } }, [['three', 3000]])).toEqual([])
  })

  it('reads an unused finger count as the shape most like it', () => {
    let shape: Shape = 'one'
    const controller = new Controller({ read: () => shape, openness: () => 0.5 }, preset('twoHands', 'right'))
    let pointing = false
    for (let t = 0; t < 900; t += 33) pointing = controller.update({ t, hands: [makeHand()] }).pointing
    expect(pointing).toBe(true)
    shape = 'four'
    for (let t = 900; t < 1500; t += 33) controller.update({ t, hands: [makeHand()] })
    expect(controller.now.right.shape).toBe('palm')
  })
})
