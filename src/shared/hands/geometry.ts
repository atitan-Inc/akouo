// Measures one hand. Lengths are in hand sizes, so near and far hands measure the same.
import type { HandFrame, Point } from '../signs/types'

const WRIST = 0
const THUMB_BASE = 2
const THUMB_TIP = 4
const INDEX_BASE = 5
const INDEX_TIP = 8
const MIDDLE_BASE = 9
const MIDDLE_TIP = 12
const LITTLE_BASE = 17
/** Knuckles of the index, middle, ring and little fingers. Their other joints follow. */
const FINGERS = [5, 9, 13, 17] as const

// z is a guess from some trackers and missing from others, so it is not used.
const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Two spans of the palm, so tilting the hand one way does not make it look tiny. */
export function handSize({ points: p }: HandFrame): number {
  return Math.max(apart(p[WRIST], p[MIDDLE_BASE]), 1.3 * apart(p[INDEX_BASE], p[LITTLE_BASE])) || 1
}

/** Where the hand is. Knuckles barely move when fingers do, so a tap does not shift it. */
export function anchor({ points: p }: HandFrame): [number, number] {
  return [(p[INDEX_BASE][0] + p[MIDDLE_BASE][0]) / 2, (p[INDEX_BASE][1] + p[MIDDLE_BASE][1]) / 2]
}

export const indexGap = (h: HandFrame) => apart(h.points[THUMB_TIP], h.points[INDEX_TIP]) / handSize(h)
export const middleGap = (h: HandFrame) => apart(h.points[THUMB_TIP], h.points[MIDDLE_TIP]) / handSize(h)

/**
 * 1 for a straight finger, about 0.3 for a curled one. From its own joints only: a straight line stays
 * straight however the hand is turned or tilted. `base` is its knuckle.
 */
export function straightness({ points: p }: HandFrame, base: number): number {
  const along = apart(p[base], p[base + 1]) + apart(p[base + 1], p[base + 2]) + apart(p[base + 2], p[base + 3])
  return apart(p[base], p[base + 3]) / (along || 1)
}

/** Numbers describing the hand's shape, whichever hand it is and wherever it is. */
export function features(h: HandFrame): number[] {
  const p = h.points
  const size = handSize(h)
  return [
    ...FINGERS.map((base) => apart(p[base + 3], p[WRIST]) / size),
    ...FINGERS.map((base) => straightness(h, base)),
    indexGap(h),
    middleGap(h),
    apart(p[INDEX_TIP], p[MIDDLE_TIP]) / size,
    apart(p[THUMB_TIP], p[INDEX_BASE]) / size,
    apart(p[THUMB_TIP], p[LITTLE_BASE]) / size
  ]
}

/** Which way the thumb points, in degrees: 90 up, 0 to either side, -90 down. */
export function thumbAngle({ points: p }: HandFrame): number {
  const [x, y] = [p[THUMB_TIP][0] - p[THUMB_BASE][0], p[THUMB_TIP][1] - p[THUMB_BASE][1]]
  return (Math.atan2(-y, Math.abs(x)) * 180) / Math.PI
}

/** Near 0 for a hand seen edge-on. Below 0 for a right palm or the back of a left hand, above 0 for the others. */
export function palmTurn(h: HandFrame): number {
  const [w, i, l] = [h.points[WRIST], h.points[INDEX_BASE], h.points[LITTLE_BASE]]
  return ((i[0] - w[0]) * (l[1] - w[1]) - (i[1] - w[1]) * (l[0] - w[0])) / handSize(h) ** 2
}

/** Whether the camera sees the palm rather than the back, going by this picture alone. */
export const palmFacing = (h: HandFrame) => (h.side === 'right' ? palmTurn(h) < 0 : palmTurn(h) > 0)
