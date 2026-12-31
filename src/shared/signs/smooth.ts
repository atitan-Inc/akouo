// Steadies the hand tracker's jitter by averaging the last few pictures.
import type { Frame, Point } from './types'

/**
 * The newest picture, with each hand's points averaged over the pictures given that show a hand
 * on the same side. Hands that are not in the newest picture are not added back.
 */
export function smooth(frames: Frame[]): Frame {
  const newest = frames[frames.length - 1]
  const hands = newest.hands.map(({ side, points }) => {
    const seen = frames.flatMap((f) => f.hands.filter((h) => h.side === side))
    const mean = points.map((_, i) => [0, 1, 2].map((axis) => seen.reduce((sum, h) => sum + h.points[i][axis], 0) / seen.length) as Point)
    return { side, points: mean }
  })
  return { t: newest.t, hands }
}
