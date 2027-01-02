// Training: decides when a hand is in position, and records it only then.
import type { HandFrame } from '../signs/types'
import { features, handSize, indexGap, middleGap } from './geometry'
import { SHAPES, ShapeReader, type Samples, type Shape } from './shapes'

export type Finger = 'thumb' | 'index' | 'middle' | 'ring' | 'little'
export type CheckId =
  | `${'index' | 'middle' | 'ring' | 'little'}${'Out' | 'Curled'}`
  | 'thumbIndexApart' | 'thumbIndexTouch' | 'thumbMiddleTouch' | 'indexClear' | 'notFist' | 'together' | 'thumbOut' | 'thumbIn'
/** One thing that must be so for a hand to be in position, and the fingers it is about. */
export interface Check { id: CheckId; ok: boolean; fingers: Finger[] }

const JOINTS = { index: [8, 6], middle: [12, 10], ring: [16, 14], little: [20, 18] } as const
const STRAIGHT = 1.05 // about 1.4 straight and 0.6 curled

/** Loose rules for when to record. What the shapes really look like is learned from the recording. */
export function checks(shape: Shape, h: HandFrame): Check[] {
  const p = h.points
  const apart = (a: number, b: number) => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1])
  const size = handSize(h)
  const reach = (f: keyof typeof JOINTS) => apart(JOINTS[f][0], 0) / (apart(JOINTS[f][1], 0) || 1)
  const out = (f: keyof typeof JOINTS): Check => ({ id: `${f}Out`, ok: reach(f) > STRAIGHT, fingers: [f] })
  const curled = (f: keyof typeof JOINTS): Check => ({ id: `${f}Curled`, ok: reach(f) < STRAIGHT, fingers: [f] })
  const thumbAway = apart(4, 5) / size // thumb tip to index knuckle
  switch (shape) {
    case 'point':
      return [out('index'), { id: 'thumbIndexApart', ok: indexGap(h) > 0.25, fingers: ['thumb'] }, curled('middle'), curled('ring'), curled('little')]
    case 'pinchIndex':
      return [{ id: 'thumbIndexTouch', ok: indexGap(h) < 0.3, fingers: ['thumb', 'index'] }, { id: 'notFist', ok: reach('index') > 0.8, fingers: ['index'] }]
    case 'pinchMiddle':
      return [{ id: 'thumbMiddleTouch', ok: middleGap(h) < 0.3, fingers: ['thumb', 'middle'] }, { id: 'indexClear', ok: indexGap(h) > middleGap(h), fingers: ['index'] }]
    case 'twoFingers':
      return [out('index'), out('middle'), { id: 'together', ok: apart(8, 12) / size < 0.45, fingers: ['index', 'middle'] }, curled('ring'), curled('little')]
    case 'fist':
      return [curled('index'), curled('middle'), curled('ring'), curled('little'), { id: 'thumbIn', ok: thumbAway < 0.7, fingers: ['thumb'] }]
    case 'thumb':
      return [{ id: 'thumbOut', ok: thumbAway > 0.5, fingers: ['thumb'] }, curled('index'), curled('middle'), curled('ring'), curled('little')]
    case 'pinky':
      return [out('little'), curled('index'), curled('middle'), curled('ring')]
    case 'one':
      return [out('index'), { id: 'thumbIn', ok: thumbAway < 0.7, fingers: ['thumb'] }, curled('middle'), curled('ring'), curled('little')]
    case 'three':
      return [out('index'), out('middle'), out('ring'), curled('little')]
    case 'four':
      return [out('index'), out('middle'), out('ring'), out('little'), { id: 'thumbIn', ok: thumbAway < 0.7, fingers: ['thumb'] }]
    case 'palm':
      return [{ id: 'thumbOut', ok: indexGap(h) > 0.5, fingers: ['thumb'] }, out('index'), out('middle'), out('ring'), out('little')]
  }
}

export const canSkip = (shape: Shape) => shape !== 'point' && shape !== 'pinchIndex'

const STEADY = 600 // in position this long before recording starts
const RECORD = 4000 // of recording, for each shape

/** Goes through the shapes one by one. Recording pauses whenever the hand leaves the position. */
export class Training {
  step = 0
  phase: 'waiting' | 'recording' | 'done' = 'waiting'
  progress = 0 // 0..1 of this shape
  checks: Check[] = []
  anyway = false // record even if a check disagrees
  samples: Samples = {}
  private steady = 0
  private last: number | null = null

  get shape(): Shape {
    return SHAPES[this.step]
  }

  get inPosition(): boolean {
    return this.checks.length > 0 && (this.anyway || this.checks.every((c) => c.ok))
  }

  push(hand: HandFrame | undefined, t: number): void {
    const dt = Math.min(100, t - (this.last ?? t))
    this.last = t
    if (this.phase === 'done') return
    this.checks = hand ? checks(this.shape, hand) : []
    if (!hand || !this.inPosition) {
      this.steady = 0
      return
    }
    if (this.phase === 'waiting') {
      this.steady += dt
      if (this.steady < STEADY) return
      this.phase = 'recording'
    }
    ;(this.samples[this.shape] ??= []).push(features(hand))
    this.progress += dt / RECORD
    if (this.progress >= 1) this.next()
  }

  skip(): void {
    if (!canSkip(this.shape)) return
    delete this.samples[this.shape]
    this.next()
  }

  private next(): void {
    this.progress = 0
    this.steady = 0
    this.anyway = false
    this.checks = []
    if (this.step + 1 < SHAPES.length) {
      this.step++
      this.phase = 'waiting'
    } else this.phase = 'done'
  }
}

/** How often each shape is told apart: learned from the first two thirds of its recording, tried on the rest. */
export function accuracy(samples: Samples): Partial<Record<Shape, number>> {
  const cut = (rows: number[][]) => Math.floor((rows.length * 2) / 3)
  const learned = ShapeReader.from(Object.fromEntries(Object.entries(samples).map(([s, rows]) => [s, rows.slice(0, cut(rows))])))
  if (!learned) return {}
  return Object.fromEntries(
    Object.entries(samples).map(([shape, rows]) => {
      const rest = rows.slice(cut(rows))
      return [shape, rest.filter((r) => learned.classify(r) === shape).length / (rest.length || 1)]
    })
  )
}
