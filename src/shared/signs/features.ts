// Turns hand points into numbers that can be compared.
//
// One row describes one moment:
// [right shape 63][left shape 63][right dx, dy, left dx, dy, between dx, dy]
// A hand that is not there is all zeros.
import type { Frame, HandFrame, Point } from './types'

export const STEPS = 24
export const FEATURES = 132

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

/** One row per picture, with positions measured from where the first hand started. */
function describeFrames(frames: Frame[]): number[][] {
  const first = frames.find((f) => f.hands.length > 0)?.hands[0]
  const [originX, originY] = first ? first.points[WRIST] : [0, 0]
  const size = first ? palmSize(first.points) : 1

  const offset = (from: Point, to: Point) => [(to[0] - from[0]) / size, (to[1] - from[1]) / size]
  const origin: Point = [originX, originY, 0]
  const pose = (hand?: HandFrame) => (hand ? handShape(hand.points) : new Array<number>(SHAPE).fill(0))
  const position = (hand?: HandFrame) => (hand ? offset(origin, hand.points[WRIST]) : [0, 0])

  return frames.map((frame) => {
    const right = frame.hands.find((h) => h.side === 'right')
    const left = frame.hands.find((h) => h.side === 'left')
    const between = right && left ? offset(left.points[WRIST], right.points[WRIST]) : [0, 0]
    return [...pose(right), ...pose(left), ...position(right), ...position(left), ...between]
  })
}

/** A movement as STEPS rows evenly spaced in time, so fast and slow signing compare. */
export function encode(frames: Frame[]): number[][] {
  if (frames.length === 0) return []
  const rows = describeFrames(frames)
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
