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
/** Tip and middle joint of the index, middle, ring and little fingers. */
const FINGERS = [[8, 6], [12, 10], [16, 14], [20, 18]] as const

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

/** Numbers describing the hand's shape, whichever hand it is and wherever it is. */
export function features(h: HandFrame): number[] {
  const p = h.points
  const size = handSize(h)
  return [
    ...FINGERS.map(([tip]) => apart(p[tip], p[WRIST]) / size),
    ...FINGERS.map(([tip, mid]) => (apart(p[tip], p[WRIST]) - apart(p[mid], p[WRIST])) / size),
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

/** Whether the camera sees the palm rather than the back of the hand. */
export function palmFacing({ side, points: p }: HandFrame): boolean {
  const [w, i, l] = [p[WRIST], p[INDEX_BASE], p[LITTLE_BASE]]
  const turn = (i[0] - w[0]) * (l[1] - w[1]) - (i[1] - w[1]) * (l[0] - w[0])
  return side === 'right' ? turn < 0 : turn > 0
}
