// Names the shape a hand is making, by comparing it with the user's own training.
import type { HandFrame } from '../signs/types'
import { features, indexGap, middleGap } from './geometry'

export const SHAPES = ['point', 'pinchIndex', 'pinchMiddle', 'twoFingers', 'fist', 'thumb', 'pinky', 'palm', 'one', 'three', 'four'] as const
export type Shape = (typeof SHAPES)[number]
/** Training: rows of `features` for each shape. */
export type Samples = Partial<Record<Shape, number[][]>>

const NEIGHBOURS = 7
const REJECT = 1.5 // farther than this from everything trained is no shape at all
const TOUCH_ROOM = 1.25 // room beyond the user's own touches
const RELEASE = 1.6 // fingers must part this much farther than they closed
const INDEX_GAP = 8 // places in `features`
const MIDDLE_GAP = 9

const sorted = (rows: number[][], i: number) => rows.map((r) => r[i]).sort((a, b) => a - b)
const at = (values: number[], part: number) => values[Math.min(values.length - 1, Math.floor(values.length * part))]

export class ShapeReader {
  private rows: { shape: Shape; x: number[] }[]
  private mean: number[]
  private spread: number[]
  private touch: Partial<Record<Shape, number>> = {}
  private gaps: [number, number]

  private constructor(samples: Samples) {
    const all = Object.values(samples).flat()
    this.mean = all[0].map((_, i) => all.reduce((sum, r) => sum + r[i], 0) / all.length)
    this.spread = this.mean.map((m, i) => Math.max(1e-6, Math.sqrt(all.reduce((sum, r) => sum + (r[i] - m) ** 2, 0) / all.length)))
    this.rows = SHAPES.flatMap((shape) => (samples[shape] ?? []).map((r) => ({ shape, x: this.scale(r) })))
    for (const [shape, i] of [['pinchIndex', INDEX_GAP], ['pinchMiddle', MIDDLE_GAP]] as const) {
      if (samples[shape]?.length) this.touch[shape] = at(sorted(samples[shape], i), 0.9) * TOUCH_ROOM
    }
    const gaps = sorted(samples.point!, INDEX_GAP)
    this.gaps = [gaps[0], Math.max(at(gaps, 0.9), gaps[0] + 0.4)]
  }

  /** Null until the shapes the mouse cannot do without are trained. */
  static from(samples: Samples): ShapeReader | null {
    const enough = (s: Shape) => (samples[s]?.length ?? 0) >= NEIGHBOURS
    return enough('point') && enough('pinchIndex') ? new ShapeReader(samples) : null
  }

  private scale(row: number[]): number[] {
    return row.map((v, i) => (v - this.mean[i]) / this.spread[i])
  }

  /** The trained shape these `features` are closest to, if any is close. */
  classify(row: number[]): Shape | null {
    const x = this.scale(row)
    const near = this.rows
      .map((r) => ({ shape: r.shape, d: r.x.reduce((sum, v, i) => sum + (v - x[i]) ** 2, 0) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, NEIGHBOURS)
    if (Math.sqrt(near[0].d / x.length) > REJECT) return null
    return SHAPES.find((s) => near.filter((n) => n.shape === s).length > NEIGHBOURS / 2) ?? null
  }

  /**
   * The hand's shape, or null if unsure. A pinch also needs the fingertips to really touch, since a
   * half-closed hand looks like one overall. `firmness` above 1 asks for a closer touch.
   */
  read(hand: HandFrame, current: Shape | null, firmness = 1): Shape | null {
    const shape = this.classify(features(hand))
    const touch = shape && this.touch[shape]
    if (!touch) return shape
    const gap = shape === 'pinchIndex' ? indexGap(hand) : middleGap(hand)
    if (gap <= (touch / firmness) * (current === shape ? RELEASE : 1)) return shape
    return current === shape || current === null ? 'point' : current
  }

  /** 0 = thumb and index nearly touching, 1 = as wide as in training. */
  openness(hand: HandFrame): number {
    const [low, high] = this.gaps
    return Math.min(1, Math.max(0, (indexGap(hand) - low) / (high - low)))
  }
}
