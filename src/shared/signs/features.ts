// Turns hand points into numbers that can be compared.
//
// One row describes one moment:
// [right shape 63][left shape 63][right dx, dy, left dx, dy, between dx, dy]
// A hand that is not there is all zeros.
import type { Frame, HandFrame, Point } from './types'

export const STEPS = 24
export const FEATURES = 132
export const HOLD_MS = 400 // still for this long ends a sign, and is what a held letter is read from
export const GAP_FILL_MS = 150 // a hand lost for no longer than this is filled in

const SHAPE = 63 // 21 points of x, y, z
const WRIST = 0
const MIDDLE_BASE = 9 // the base of the middle finger

/** Wrist to middle finger base: the yardstick that makes near and far hands alike. */
function palmSize(points: Point[]): number {
  const [x, y, z] = points[WRIST]
  const [mx, my, mz] = points[MIDDLE_BASE]
  return Math.hypot(mx - x, my - y, mz - z) || 1
}

/** The 63 numbers for a hand's pose, wherever it is and however big it looks. */
export function handShape(points: Point[]): number[] {
  const [x, y, z] = points[WRIST]
  const size = palmSize(points)
  return points.flatMap(([px, py, pz]) => [(px - x) / size, (py - y) / size, (pz - z) / size])
}

/** The point part way from one hand's point to another's. */
function between(a: Point[], b: Point[], part: number): Point[] {
  return a.map(([x, y, z], i): Point => [x + (b[i][0] - x) * part, y + (b[i][1] - y) * part, z + (b[i][2] - z) * part])
}

/** Puts back a hand the tracker lost for a moment, guessed from the pictures around the gap. */
function fillGaps(frames: Frame[]): Frame[] {
  const filled = frames.map((f) => ({ t: f.t, hands: [...f.hands] }))
  for (const side of ['right', 'left'] as const) {
    const hands = frames.map((f) => f.hands.find((h) => h.side === side))
    let start = 0
    while (start < frames.length) {
      if (hands[start]) {
        start++
        continue
      }
      let end = start // the first picture after the gap
      while (end < frames.length && !hands[end]) end++
      const before = hands[start - 1]
      const after = hands[end]
      // how long the hand was gone; at the very end, counted from when it was last seen
      const gone = after ? frames[end].t - frames[start].t : before ? frames[end - 1].t - frames[start - 1].t : Infinity
      if (gone <= GAP_FILL_MS) {
        for (let i = start; i < end; i++) {
          let points = (before ?? after)!.points
          if (before && after) {
            const from = frames[start - 1].t
            const span = frames[end].t - from
            points = between(before.points, after.points, span > 0 ? (frames[i].t - from) / span : 0)
          }
          filled[i].hands.push({ side, points })
        }
      }
      start = end
    }
  }
  return filled
}

/** One row per picture, with positions measured from where the first hand started (the right one, if there). */
function describeFrames(frames: Frame[]): number[][] {
  // chosen by side, so the order the tracker lists the hands in does not matter
  const opening = frames.find((f) => f.hands.length > 0)
  const first = opening?.hands.find((h) => h.side === 'right') ?? opening?.hands[0]
  const [originX, originY] = first ? first.points[WRIST] : [0, 0]
  const size = first ? palmSize(first.points) : 1

  const offset = (from: Point, to: Point) => [(to[0] - from[0]) / size, (to[1] - from[1]) / size]
  const origin: Point = [originX, originY, 0]
  const pose = (hand?: HandFrame) => (hand ? handShape(hand.points) : new Array<number>(SHAPE).fill(0))
  const position = (hand?: HandFrame) => (hand ? offset(origin, hand.points[WRIST]) : [0, 0])

  return frames.map((frame) => {
    const right = frame.hands.find((h) => h.side === 'right')
    const left = frame.hands.find((h) => h.side === 'left')
    const apart = right && left ? offset(left.points[WRIST], right.points[WRIST]) : [0, 0]
    return [...pose(right), ...pose(left), ...position(right), ...position(left), ...apart]
  })
}

/** A movement as STEPS rows evenly spaced in time, so fast and slow signing compare. */
export function encode(frames: Frame[]): number[][] {
  if (frames.length === 0) return []
  const rows = describeFrames(fillGaps(frames))
  const start = frames[0].t
  const length = frames[frames.length - 1].t - start

  let after = 0 // first picture at or past the wanted time
  return Array.from({ length: STEPS }, (_, step) => {
    const t = start + (length * step) / (STEPS - 1)
    while (after < frames.length - 1 && frames[after].t < t) after++
    const before = Math.max(after - 1, 0)
    const gap = frames[after].t - frames[before].t
    const part = gap > 0 ? Math.min(Math.max((t - frames[before].t) / gap, 0), 1) : 0
    return rows[before].map((v, i) => v + (rows[after][i] - v) * part)
  })
}

/** The tracker now and then calls a hand by the wrong side for one picture: give it back its side. */
function steadySides(frames: Frame[]): Frame[] {
  const only = (f?: Frame) => (f?.hands.length === 1 ? f.hands[0].side : undefined)
  return frames.map((frame, i) => {
    const side = only(frames[i - 1])
    const flipped = side && side === only(frames[i + 1]) && only(frame) && only(frame) !== side
    return flipped ? { t: frame.t, hands: [{ ...frame.hands[0], side }] } : frame
  })
}

/** A piece the Segmenter cut out, encoded. Teaching and live signing both use this, so they compare. */
export function encodeSegment(frames: Frame[]): number[][] {
  return encode(steadySides(frames))
}

/**
 * The hand shape a segment ends on, encoded as if nothing else happened: how the hand got there, and
 * where it is, make no difference. Held letters use this, so one taught by raising the hand is the
 * same inside a word, where the hand is already up.
 */
export function encodeHold(frames: Frame[]): number[][] {
  if (frames.length === 0) return []
  const end = frames[frames.length - 1].t
  const last = fillGaps(steadySides(frames)).filter((f) => end - f.t <= HOLD_MS)
  const average = (side: HandFrame['side']): number[] => {
    const shapes = last.flatMap((f) => f.hands.filter((h) => h.side === side).map((h) => handShape(h.points)))
    // a hand in fewer than half the pictures is the tracker's mistake
    if (shapes.length * 2 < last.length || !shapes.length) return new Array<number>(SHAPE).fill(0)
    return shapes[0].map((_, i) => shapes.reduce((sum, s) => sum + s[i], 0) / shapes.length)
  }
  const row = [...average('right'), ...average('left'), ...new Array<number>(FEATURES - 2 * SHAPE).fill(0)]
  return Array.from({ length: STEPS }, () => [...row])
}

/** How far the wrists moved between two pictures: the larger of the two, in palm sizes. */
export function travel(a: Frame, b: Frame): number {
  let most = 0
  for (const from of a.hands) {
    const to = b.hands.find((h) => h.side === from.side)
    if (!to) continue
    const [x, y] = from.points[WRIST]
    const [tx, ty] = to.points[WRIST]
    most = Math.max(most, Math.hypot(tx - x, ty - y) / palmSize(from.points))
  }
  return most
}
