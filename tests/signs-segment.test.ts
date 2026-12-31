import { describe, expect, it } from 'vitest'
import { GONE_MS, HOLD_MS, MAX_MS, MIN_MS, RELEASE, Segmenter, STILL, WORD_GAP_MS } from '@shared/signs/segment'
import { handShape } from '@shared/signs/features'
import { hold, move, place, shape } from './signs/synth'
import type { Frame, Point } from '@shared/signs/types'

function run(frames: Frame[]) {
  const segmenter = new Segmenter()
  return frames.map((f) => ({ t: f.t, ...segmenter.push(f) }))
}

const nothing = (from: number, count: number): Frame[] =>
  Array.from({ length: count }, (_, i) => ({ t: from + i * 40, hands: [] }))

const segments = (frames: Frame[]) => run(frames).flatMap((o) => (o.segment ? [o.segment] : []))
const downs = (frames: Frame[]) => run(frames).filter((o) => o.handsDown).map((o) => o.t)

describe('Segmenter.flush', () => {
  it('returns nothing when no sign is open', () => {
    expect(new Segmenter().flush()).toEqual({})
  })

  it('closes a sign still being made, without the pictures after the hand was lost', () => {
    const s = new Segmenter()
    const made = move(shape(1), [0.3, 0.5], [0.6, 0.4], 600)
    made.forEach((f) => s.push(f))
    s.push({ t: 640, hands: [] })
    expect(s.flush()).toEqual({ segment: made })
    expect(s.flush()).toEqual({})
  })

  it('drops a sign too short to count', () => {
    const s = new Segmenter()
    move(shape(1), [0.3, 0.5], [0.6, 0.4], 120).forEach((f) => s.push(f))
    expect(s.flush()).toEqual({})
  })
})

describe('finding signs', () => {
  it('uses the agreed timings', () => {
    expect([HOLD_MS, GONE_MS, MIN_MS, MAX_MS, STILL, RELEASE, WORD_GAP_MS]).toEqual([400, 150, 200, 6000, 0.08, 0.3, 1000])
  })

  it('a movement that ends in a hold is one sign', () => {
    const out = run([...move(shape(1), [0.3, 0.5], [0.6, 0.5], 800), ...hold(place(shape(1), 0.6, 0.5), 600, 'right', 800)])
    expect(out.filter((o) => o.segment)).toHaveLength(1)
  })

  it('closes on the hold, keeping every picture since it opened', () => {
    const frames = [...move(shape(1), [0.3, 0.5], [0.6, 0.5], 800), ...hold(place(shape(1), 0.6, 0.5), 600, 'right', 840)]
    const [sign] = segments(frames)
    const end = sign[sign.length - 1].t
    expect(sign).toEqual(frames.slice(0, sign.length))
    expect(end).toBeGreaterThanOrEqual(800 + HOLD_MS)
    expect(end).toBeLessThanOrEqual(800 + HOLD_MS + 120)
  })

  it('a held letter is typed once, and again only after the hand re-forms', () => {
    const a = place(shape(11), 0.5, 0.5), b = place(shape(12), 0.5, 0.5)
    expect(run(hold(a, 2000)).filter((o) => o.segment)).toHaveLength(1)
    const two = run([...hold(a, 600), ...hold(b, 200, 'right', 600), ...hold(a, 600, 'right', 800)])
    expect(two.filter((o) => o.segment).length).toBeGreaterThanOrEqual(2)
  })

  it('a short dropout does not end the sign', () => {
    const frames = move(shape(1), [0.3, 0.5], [0.7, 0.5], 1000)
    frames.slice(10, 12).forEach((f) => (f.hands = [])) // 80 ms with no hand
    const out = run([...frames, ...hold(place(shape(1), 0.7, 0.5), 500, 'right', 1000)])
    expect(out.filter((o) => o.segment)).toHaveLength(1)
  })

  it('a short dropout does not type a held letter again', () => {
    const frames = hold(shape(1), 2000)
    frames.slice(20, 23).forEach((f) => (f.hands = []))
    expect(segments(frames)).toHaveLength(1)
    expect(downs(frames)).toHaveLength(1) // only the one for staying still
  })

  it('a second hand lost for a moment does not count as a change', () => {
    const left = hold(place(shape(2), 0.7, 0.5), 2000, 'left')
    const frames = hold(place(shape(1), 0.3, 0.5), 2000).map((f, i) => ({
      t: f.t,
      hands: i >= 20 && i < 23 ? f.hands : [...f.hands, ...left[i].hands]
    }))
    expect(segments(frames)).toHaveLength(1)
  })

  it('lowering the hands ends the sign and says so', () => {
    const empty = Array.from({ length: 10 }, (_, i) => ({ t: 600 + i * 40, hands: [] }))
    const out = run([...move(shape(1), [0.3, 0.5], [0.6, 0.5], 600), ...empty])
    expect(out.filter((o) => o.segment)).toHaveLength(1)
    expect(out.filter((o) => o.handsDown)).toHaveLength(1)
  })

  it('a sign cut off by the hands leaving ends at the last picture with a hand', () => {
    const frames = move(shape(1), [0.3, 0.5], [0.6, 0.5], 600)
    const [sign] = segments([...frames, ...nothing(640, 10)])
    expect(sign).toEqual(frames)
  })

  it('says hands down once, and again only after a hand comes back', () => {
    const frames = [
      ...move(shape(1), [0.3, 0.5], [0.6, 0.5], 600),
      ...nothing(640, 50),
      ...move(shape(1), [0.3, 0.5], [0.6, 0.5], 600, 'right', 2640),
      ...nothing(3280, 50)
    ]
    expect(downs(frames)).toHaveLength(2)
    expect(downs(nothing(0, 50))).toEqual([])
  })

  it('keeping still after a held letter ends the word, once', () => {
    const frames = [...hold(shape(1), 3000), ...nothing(3040, 10)]
    expect(downs(frames)).toEqual([HOLD_MS + WORD_GAP_MS])
  })

  it('a flicker of a hand is ignored and nothing runs forever', () => {
    expect(run(hold(shape(1), 120)).filter((o) => o.segment)).toHaveLength(0)
    const long = run(Array.from({ length: 300 }, (_, i) => move(shape(1), [0.2 + (i % 2) * 0.5, 0.5], [0.7 - (i % 2) * 0.5, 0.5], 40, 'right', i * 40)[0]))
    expect(long.filter((o) => o.segment).length).toBeGreaterThanOrEqual(1) // closed at MAX_MS
  })

  it('drops a movement too short to be a sign', () => {
    expect(segments([...hold(shape(1), 160), ...nothing(200, 10)])).toEqual([])
  })

  it('cuts a movement that never settles at the longest length', () => {
    const frames = move(shape(1), [0, 0.5], [30, 0.5], 7000)
    const [sign] = segments(frames)
    expect(sign[sign.length - 1].t - sign[0].t).toBeGreaterThanOrEqual(MAX_MS)
    expect(sign[sign.length - 1].t - sign[0].t).toBeLessThan(MAX_MS + 40)
  })

  it('marks the movement of lowering the hand after a held letter as leaving', () => {
    const frames = [
      ...hold(place(shape(11), 0.5, 0.5), 600),
      ...move(shape(11), [0.5, 0.5], [0.5, 0.8], 240, 'right', 600),
      ...nothing(880, 10) // 400 ms
    ]
    const out = run(frames)
    const found = out.filter((o) => o.segment)
    expect(found).toHaveLength(2)
    expect(found[0].leaving).toBeUndefined()
    expect(found[1].leaving).toBe(true)
    expect(out.filter((o) => o.handsDown)).toHaveLength(1)
  })

  it('does not mark a sign cut off by the hands leaving, with no hold before it', () => {
    const out = run([...move(shape(1), [0.3, 0.5], [0.6, 0.5], 600), ...nothing(640, 10)])
    const found = out.filter((o) => o.segment)
    expect(found).toHaveLength(1)
    expect(found[0].leaving).toBeUndefined()
  })

  it('does not mark a later movement that ends in its own hold', () => {
    const out = run([
      ...hold(place(shape(11), 0.3, 0.5), 600),
      ...move(shape(11), [0.3, 0.5], [0.6, 0.5], 600, 'right', 600),
      ...hold(place(shape(11), 0.6, 0.5), 600, 'right', 1200),
      ...nothing(1840, 10)
    ])
    const found = out.filter((o) => o.segment)
    expect(found).toHaveLength(2)
    expect(found.map((o) => o.leaving)).toEqual([undefined, undefined])
  })

  it('one picture with the wrong left or right does not type a held letter twice', () => {
    const frames = hold(shape(1), 2000)
    frames[30].hands = [{ ...frames[30].hands[0], side: 'left' }]
    expect(segments(frames)).toHaveLength(1)
  })

  it('nor when two hands swap labels for one picture', () => {
    const left = hold(place(shape(2), 0.7, 0.5), 2000, 'left')
    const frames = hold(place(shape(1), 0.3, 0.5), 2000).map((f, i) => ({ t: f.t, hands: [...f.hands, ...left[i].hands] }))
    frames[30].hands = frames[30].hands.map((h) => ({ ...h, side: h.side === 'left' ? 'right' : 'left' }))
    expect(segments(frames)).toHaveLength(1)
  })

  it.each([3000, 400])('types only the first and last shape of a hand re-forming over %i ms', (ms) => {
    const a = place(shape(11), 0.5, 0.5), b = place(shape(12), 0.5, 0.5)
    const steps = ms / 40
    const morph: Frame[] = Array.from({ length: steps }, (_, i) => {
      const part = (i + 1) / steps
      const points = a.map(([x, y, z], j): Point => [x + (b[j][0] - x) * part, y + (b[j][1] - y) * part, z + (b[j][2] - z) * part])
      return { t: 600 + (i + 1) * 40, hands: [{ side: 'right', points }] }
    })
    const found = segments([...hold(a, 600), ...morph, ...hold(b, 600, 'right', 640 + ms)])
    expect(found).toHaveLength(2)
    const end = handShape(found[1][found[1].length - 1].hands[0].points)
    handShape(b).forEach((v, i) => expect(Math.abs(end[i] - v)).toBeLessThanOrEqual(STILL))
  })

  it('notices a hand that slowly slides a whole palm along', () => {
    const slid = move(shape(1), [0.5, 0.5], [0.6, 0.5], 3000, 'right', 600)
    const found = segments([...hold(place(shape(1), 0.5, 0.5), 600), ...slid, ...hold(place(shape(1), 0.6, 0.5), 600, 'right', 3600)])
    expect(found).toHaveLength(2)
  })

  it('types a held letter once, even as the hand drifts a little', () => {
    expect(segments(hold(shape(1), 3000))).toHaveLength(1)
    // the palm is 0.1 of the picture, so this is 0.2 palms
    expect(segments(move(shape(1), [0.5, 0.5], [0.52, 0.5], 3000))).toHaveLength(1)
  })

  it('types each of three held letters once', () => {
    const a = place(shape(11), 0.5, 0.5), b = place(shape(12), 0.5, 0.5)
    expect(segments([...hold(a, 600), ...hold(b, 600, 'right', 640), ...hold(a, 600, 'right', 1280)])).toHaveLength(3)
  })

  it('a sign cut at the longest length during a short loss ends at a hand', () => {
    const frames = move(shape(1), [0, 0.5], [30, 0.5], 5960)
    const [sign] = segments([...frames, ...nothing(6000, 2)])
    expect(sign).toEqual(frames)
  })
})

