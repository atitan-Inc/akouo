import { describe, expect, it, vi } from 'vitest'
import { upsertSign } from '@shared/signs/library'
import { smooth } from '@shared/signs/smooth'
import type { Frame, Library, Point, Sign } from '@shared/signs/types'
import { CameraStopped, ExampleCapture, problemKey, SignStream, TrackerMissing, TrackerStopped } from '../src/renderer/src/signs/reader'
import { toHands } from '../src/renderer/src/signs/tracker'
import { away, hold, inTurn, jitter, move, place, shape } from './signs/synth'

const gap = (t0: number, ms: number): Frame[] => Array.from({ length: ms / 40 }, (_, i) => ({ t: t0 + i * 40, hands: [] }))

const empty: Library = { version: 1, signs: [] }
const letterE = { kind: 'letter', text: 'e' } as const
const thanks = { kind: 'sign', text: 'thank you' } as const

const capture = (feed: Frame[], what: Pick<Sign, 'kind' | 'text'>) => {
  const taking = new ExampleCapture()
  return feed.flatMap((f) => taking.push(f, what) ?? [])
}

/** Three examples, taught the way the app does it. */
function teach(lib: Library, what: Pick<Sign, 'kind' | 'text'>, once: Frame[]): Library {
  const examples = capture(inTurn(...[1, 2, 3].map((n) => jitter(once, 0.001, n))), what)
  expect(examples).toHaveLength(3)
  return upsertSign(lib, { ...what, examples }, 1)
}

function library(): Library {
  const letter = (seed: number) =>
    inTurn(move(shape(seed), [0.5, 0.8], [0.5, 0.5], 400), hold(place(shape(seed), 0.5, 0.5), 600), move(shape(seed), [0.5, 0.5], [0.5, 0.8], 400), away(400))
  let lib = teach(empty, thanks, inTurn(move(shape(1), [0.3, 0.5], [0.6, 0.4], 900), hold(place(shape(1), 0.6, 0.4), 500), away(400)))
  lib = teach(lib, letterE, letter(11))
  return teach(lib, { kind: 'letter', text: 'd' }, letter(12))
}

describe('SignStream', () => {
  it('a taught sign and spelled letters come out as text', () => {
    const s = new SignStream(library())
    const feed = [...move(shape(1), [0.3, 0.5], [0.6, 0.4], 900), ...hold(place(shape(1), 0.6, 0.4), 500, 'right', 900), ...gap(1400, 400),
      ...hold(place(shape(11), 0.5, 0.5), 600, 'right', 1800), ...hold(place(shape(12), 0.5, 0.5), 600, 'right', 2400), ...gap(3000, 400),
      ...hold(place(shape(30), 0.5, 0.5), 600, 'right', 3400), ...gap(4000, 400)]
    const events = feed.map((f) => s.push(f))
    expect(s.text()).toBe('thank you Ed')
    expect(events.filter((e) => e.added).map((e) => e.added!.text)).toEqual(['thank you', 'e', 'd'])
    expect(events.some((e) => e.unsure)).toBe(true) // the unknown shape at the end
    expect(events.some((e) => e.ended)).toBe(true)
    expect(s.usedIds()).toHaveLength(3)
  })

  it('an empty library types nothing', () => {
    const s = new SignStream(empty)
    hold(shape(1), 800).forEach((f) => s.push(f))
    expect(s.text()).toBe('')
    expect(s.usedIds()).toEqual([])
  })

  it('lowering the hands after a hold is not reported as unsure', () => {
    const s = new SignStream(library())
    const feed = [...hold(place(shape(11), 0.5, 0.5), 600),
      ...move(shape(11), [0.5, 0.5], [0.5, 0.9], 400, 'right', 640), ...gap(1080, 400)]
    const events = feed.map((f) => s.push(f))
    expect(s.text()).toBe('E')
    expect(events.filter((e) => e.unsure)).toEqual([])
  })

  it('one picture with the wrong side label changes nothing', () => {
    const feed = [...hold(place(shape(11), 0.5, 0.5), 600), ...gap(640, 400)]
    feed[3] = { t: feed[3].t, hands: [{ ...feed[3].hands[0], side: 'left' }] }
    const s = new SignStream(library())
    feed.forEach((f) => s.push(f))
    expect(s.text()).toBe('E')
  })
})

describe('SignStream.finish', () => {
  it('types a taught sign still in motion when signing stops', () => {
    const s = new SignStream(library())
    move(shape(1), [0.3, 0.5], [0.6, 0.4], 900).forEach((f) => s.push(f))
    expect(s.text()).toBe('')
    expect(s.finish().added?.text).toBe('thank you')
    expect(s.text()).toBe('thank you')
    expect(s.usedIds()).toHaveLength(1)
    expect(s.finish()).toEqual({}) // nothing left, so it is not typed twice
  })

  it('types nothing, and is not unsure, for an unknown movement still open', () => {
    const s = new SignStream(library())
    move(shape(30), [0.3, 0.5], [0.6, 0.4], 900).forEach((f) => s.push(f))
    expect(s.finish()).toEqual({})
    expect(s.text()).toBe('')
  })
})

describe('smooth', () => {
  const at = (x: number): Point[] => Array.from({ length: 21 }, (): Point => [x, 2 * x, 3 * x])

  it('averages each hand by side over the pictures that have it', () => {
    const out = smooth([
      { t: 0, hands: [{ side: 'right', points: at(1) }, { side: 'left', points: at(10) }] },
      { t: 40, hands: [{ side: 'right', points: at(2) }] },
      { t: 80, hands: [{ side: 'left', points: at(20) }, { side: 'right', points: at(3) }] }
    ])
    expect(out.t).toBe(80)
    expect(out.hands.map((h) => h.side)).toEqual(['left', 'right'])
    expect(out.hands[0].points[0]).toEqual([15, 30, 45])
    expect(out.hands[1].points[20]).toEqual([2, 4, 6])
  })

  it('does not keep a hand that has left, and copes with no pictures of a hand', () => {
    const out = smooth([{ t: 0, hands: [{ side: 'right', points: at(1) }] }, { t: 40, hands: [] }])
    expect(out).toEqual({ t: 40, hands: [] })
  })
})

describe('toHands', () => {
  const marks = (x: number) => Array.from({ length: 21 }, () => ({ x, y: 0.5, z: 0.1, visibility: 1 }))
  const said = (categoryName: string, score: number) => [{ categoryName, score, index: 0, displayName: '' }]

  it('names each hand as the signer’s own, on the unmirrored camera picture', () => {
    const [hand] = toHands({ landmarks: [marks(0.5)], handedness: [said('Left', 0.9)] }, 1)
    expect(hand.side).toBe('left')
  })

  it('puts points in square units', () => {
    const [hand] = toHands({ landmarks: [marks(0.5)], handedness: [said('Right', 0.9)] }, 2)
    expect(hand.points[0]).toEqual([1, 0.5, 0.2])
  })

  it('never gives two hands the same side, keeping the surer one', () => {
    const hands = toHands({ landmarks: [marks(0.1), marks(0.9)], handedness: [said('Right', 0.6), said('Right', 0.8)] }, 1)
    expect(hands).toHaveLength(1)
    expect(hands[0].points[0][0]).toBe(0.9)
  })
})

describe('ExampleCapture', () => {
  it('one hold gives one example, and lowering the hands afterwards gives none', () => {
    const feed = [...hold(place(shape(11), 0.5, 0.5), 600),
      ...move(shape(11), [0.5, 0.5], [0.5, 0.9], 400, 'right', 640), ...gap(1080, 400)]
    expect(capture(feed, letterE)).toHaveLength(1)
  })

  it('holds with the hands lowered in between are separate examples', () => {
    const once = (t0: number) => [...hold(place(shape(11), 0.5, 0.5), 600, 'right', t0), ...gap(t0 + 640, 400)]
    expect(capture([...once(0), ...once(1040), ...once(2080)], letterE)).toHaveLength(3)
  })

  it('a taught movement is recognised when it is signed again', () => {
    const signed = (j: number) => [...jitter(move(shape(1), [0.3, 0.5], [0.6, 0.4], 900), 0.005, j), ...gap(940, 400)]
    const examples = [1, 2, 3].flatMap((j) => capture(signed(j), thanks))
    expect(examples).toHaveLength(3)
    const s = new SignStream(upsertSign(empty, { text: 'hello', kind: 'sign', examples }, 1))
    signed(4).forEach((f) => s.push(f))
    expect(s.text()).toBe('hello')
  })
  // Skip and Redo in the alphabet setup
  const up = (seed: number) => move(shape(seed), [0.5, 0.8], [0.5, 0.5], 400)
  const kept = (seed: number, ms: number) => hold(place(shape(seed), 0.5, 0.5), ms)
  const afterRestart = (before: Frame[], after: Frame[]) => {
    const taking = new ExampleCapture()
    const feed = inTurn(before, after)
    feed.slice(0, before.length).forEach((f) => taking.push(f, letterE))
    taking.restart()
    return feed.slice(before.length).flatMap((f) => taking.push(f, letterE) ?? []).length
  }

  it('after a restart, a sign already being made does not count, nor does the hold it ends in', () => {
    expect(afterRestart(up(11), kept(11, 2000))).toBe(0)
    expect(afterRestart(inTurn(up(11), kept(11, 200)), inTurn(kept(11, 2000), away(400)))).toBe(0)
  })

  it('after a restart, a hand still held does not count until it changes or leaves', () => {
    const held = inTurn(up(11), kept(11, 800))
    expect(afterRestart(held, kept(11, 2000))).toBe(0)
    expect(afterRestart(held, inTurn(kept(11, 400), kept(12, 800)))).toBe(1)
    expect(afterRestart(held, inTurn(kept(11, 400), away(400), up(11), kept(11, 800)))).toBe(1)
  })

  it('after a restart with no hand in view, the next hold counts', () => {
    expect(afterRestart(away(400), inTurn(up(11), kept(11, 800)))).toBe(1)
  })
})

describe('problemKey', () => {
  it('has words for every problem, including a camera that can’t be opened', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(problemKey(new TrackerMissing())).toBe('sign.trackerMissing')
    expect(problemKey(new CameraStopped())).toBe('sign.cameraStopped')
    expect(problemKey(new TrackerStopped())).toBe('sign.trackerStopped')
    expect(warn).not.toHaveBeenCalled()
    expect(problemKey(new DOMException('', 'NotAllowedError'))).toBe('sign.noCamera')
    expect(warn).toHaveBeenCalledOnce() // the real reason is kept in the log
    warn.mockRestore()
  })
})
