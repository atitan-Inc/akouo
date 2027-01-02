// What the user taught, for each hand. Kept as hand points, so a better way of measuring hands does not
// need new training.
import type { HandFrame, Point } from '../signs/types'
import { features, handSize } from './geometry'
import { other, type Side } from './map'
import { SHAPES, ShapeReader, type Samples, type Shape } from './shapes'

/** Each row is x and y of the 21 points, measured from the wrist. */
export type Taught = Record<Side, Partial<Record<Shape, number[][]>>>

const WIDTH = 42
const USED = 60 // rows for each shape; more only slows reading
const MOST = 400
// As if the hand were tilted away: shorter along, or narrower across.
const TILTS: [along: number, across: number][] = [[1, 1], [0.7, 1], [1, 0.6]]

const round = (v: number) => Math.round(v * 1e4) / 1e4

export function toRow({ points: p }: HandFrame): number[] {
  return p.flatMap(([x, y]) => [round(x - p[0][0]), round(y - p[0][1])])
}

function fromRow(row: number[], side: Side): HandFrame {
  return { side, points: Array.from({ length: 21 }, (_, i): Point => [row[2 * i], row[2 * i + 1], 0]) }
}

/** The same hand seen at a tilt. A hand is nearly flat, so squeezing the picture of it comes close. */
export function tilt(h: HandFrame, along: number, across: number): HandFrame {
  const [w, m] = [h.points[0], h.points[9]]
  const length = Math.hypot(m[0] - w[0], m[1] - w[1]) || handSize(h)
  const [ux, uy] = [(m[0] - w[0]) / length, (m[1] - w[1]) / length]
  return {
    ...h,
    points: h.points.map(([x, y]): Point => {
      const a = ((x - w[0]) * ux + (y - w[1]) * uy) * along
      const b = ((y - w[1]) * ux - (x - w[0]) * uy) * across
      return [w[0] + a * ux - b * uy, w[1] + a * uy + b * ux, 0]
    })
  }
}

export function measure(rows: number[][], side: Side): number[][] {
  const step = Math.max(1, rows.length / USED)
  const used = Array.from({ length: Math.min(USED, rows.length) }, (_, i) => fromRow(rows[Math.floor(i * step)], side))
  return TILTS.flatMap(([along, across]) => used.map((h) => features(tilt(h, along, across))))
}

/** Reads each hand by its own training. A shape only one hand was taught serves both. */
export class HandsReader {
  private constructor(private readers: Record<Side, ShapeReader>) {}

  /** Null until either hand has the shapes the mouse cannot do without. */
  static from(taught: Taught): HandsReader | null {
    const make = (side: Side) => {
      const rows = (s: Shape): [Shape, number[][]][] => {
        const own = taught[side][s]?.length ? side : other(side)
        return taught[own][s]?.length ? [[s, measure(taught[own][s], own)]] : []
      }
      return ShapeReader.from(Object.fromEntries(SHAPES.flatMap(rows)) as Samples)
    }
    const [left, right] = [make('left'), make('right')]
    return left && right ? new HandsReader({ left, right }) : null
  }

  read(hand: HandFrame, current: Shape | null, firmness?: number): Shape | null {
    return this.readers[hand.side].read(hand, current, firmness)
  }

  openness(hand: HandFrame): number {
    return this.readers[hand.side].openness(hand)
  }
}

export const taughtShapes = (t: Taught) => SHAPES.filter((s) => t.left[s]?.length || t.right[s]?.length)

/** Only rows that could have come from training; anything else would upset the reader. */
export function cleanTaught(raw: unknown): Taught {
  const from = (raw ?? {}) as Record<string, Record<string, unknown> | undefined>
  const side = (name: Side) =>
    Object.fromEntries(
      SHAPES.flatMap((s) => {
        const rows = from[name]?.[s]
        const good = Array.isArray(rows) ? rows.filter((r): r is number[] => Array.isArray(r) && r.length === WIDTH && r.every(Number.isFinite)) : []
        return good.length ? [[s, good.slice(0, MOST)]] : []
      })
    )
  return { left: side('left'), right: side('right') }
}

const BLOCKS = 9

/** How often each shape is told apart, by the hand that does worse: learned from two blocks in three, tried on the third. */
export function accuracy(taught: Taught): Partial<Record<Shape, number>> {
  const scores: Partial<Record<Shape, number>> = {}
  for (const side of ['left', 'right'] as const) {
    const tested = (rows: number[][], i: number) => Math.floor((i * BLOCKS) / rows.length) % 3 === 1
    const entries = Object.entries(taught[side]) as [Shape, number[][]][]
    const learned = ShapeReader.from(Object.fromEntries(entries.map(([s, rows]) => [s, measure(rows.filter((_, i) => !tested(rows, i)), side)])))
    if (!learned) continue
    for (const [shape, rows] of entries) {
      const tries = rows.filter((_, i) => tested(rows, i))
      const right = tries.filter((r) => learned.classify(features(fromRow(r, side))) === shape).length / (tries.length || 1)
      scores[shape] = Math.min(scores[shape] ?? 1, right)
    }
  }
  return scores
}
