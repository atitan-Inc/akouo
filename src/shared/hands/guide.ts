// Training: decides when a hand is in position, and records it only then.
import type { HandFrame } from '../signs/types'
import { handSize, indexGap, middleGap, straightness } from './geometry'
import type { Side } from './map'
import { SHAPES, type Shape } from './shapes'
import { toRow, type Taught } from './taught'

export type Finger = 'thumb' | 'index' | 'middle' | 'ring' | 'little'
export type CheckId =
  | `${'index' | 'middle' | 'ring' | 'little'}${'Out' | 'Curled'}`
  | 'thumbIndexApart' | 'thumbIndexTouch' | 'thumbMiddleTouch' | 'indexClear' | 'notFist' | 'littleLower' | 'thumbOut' | 'thumbIn'
/** One thing that must be so for a hand to be in position, and the fingers it is about. */
export interface Check { id: CheckId; ok: boolean; fingers: Finger[] }

const KNUCKLES = { index: 5, middle: 9, ring: 13, little: 17 } as const
const STRAIGHT = 0.85 // 1 is straight, 0.7 half curled, 0.3 curled

/** Loose rules for when to record. What the shapes really look like is learned from the recording. */
export function checks(shape: Shape, h: HandFrame): Check[] {
  const p = h.points
  const apart = (a: number, b: number) => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1])
  const size = handSize(h)
  const reach = (f: keyof typeof KNUCKLES) => straightness(h, KNUCKLES[f])
  const out = (f: keyof typeof KNUCKLES): Check => ({ id: `${f}Out`, ok: reach(f) > STRAIGHT, fingers: [f] })
  const curled = (f: keyof typeof KNUCKLES): Check => ({ id: `${f}Curled`, ok: reach(f) < STRAIGHT, fingers: [f] })
  const thumbAway = apart(4, 5) / size // thumb tip to index knuckle
  const thumbIn: Check = { id: 'thumbIn', ok: thumbAway < 0.8, fingers: ['thumb'] }
  switch (shape) {
    case 'point':
      return [out('index'), { id: 'thumbIndexApart', ok: indexGap(h) > 0.25, fingers: ['thumb'] }, curled('middle'), curled('ring'), curled('little')]
    case 'pinchIndex':
      return [{ id: 'thumbIndexTouch', ok: indexGap(h) < 0.3, fingers: ['thumb', 'index'] }, { id: 'notFist', ok: reach('index') > 0.5, fingers: ['index'] }]
    case 'pinchMiddle':
      return [{ id: 'thumbMiddleTouch', ok: middleGap(h) < 0.3, fingers: ['thumb', 'middle'] }, { id: 'indexClear', ok: indexGap(h) > middleGap(h), fingers: ['index'] }]
    case 'twoFingers':
      return [out('index'), out('middle'), curled('ring'), curled('little')]
    case 'fist':
      return [curled('index'), curled('middle'), curled('ring'), curled('little'), thumbIn]
    case 'thumb':
      return [{ id: 'thumbOut', ok: thumbAway > 0.5, fingers: ['thumb'] }, curled('index'), curled('middle'), curled('ring'), curled('little')]
    case 'pinky':
      return [out('little'), curled('index'), curled('middle'), curled('ring')]
    case 'one':
      return [out('index'), thumbIn, curled('middle'), curled('ring'), curled('little')]
    case 'three':
      // The little finger comes up with the ring finger on most hands, so lower is enough.
      return [out('index'), out('middle'), out('ring'), { id: 'littleLower', ok: reach('little') < STRAIGHT || apart(20, 0) < 0.85 * apart(16, 0), fingers: ['little'] }]
    case 'four':
      return [out('index'), out('middle'), out('ring'), out('little'), thumbIn]
    case 'palm':
      return [{ id: 'thumbOut', ok: indexGap(h) > 0.5, fingers: ['thumb'] }, out('index'), out('middle'), out('ring'), out('little')]
  }
}

export const canSkip = (shape: Shape) => shape !== 'point' && shape !== 'pinchIndex'

const STEADY = 600 // in position this long before recording starts
const RECORD = 5000 // of recording, for each shape and hand
export const TURN_FROM = 0.4 // after this much, the wrist should tilt and turn

export interface Learner {
  checks: Check[] // empty while the hand is out of sight
  progress: number // 0..1 of this shape
  recording: boolean
  steady: number
}
const learner = (): Learner => ({ checks: [], progress: 0, recording: false, steady: 0 })

/** Goes through the shapes one by one, with both hands at once. A hand records only while in position. */
export class Training {
  step = 0
  done = false
  hands: Record<Side, Learner> = { left: learner(), right: learner() }
  anyway = false // record even if a check disagrees
  taught: Taught = { left: {}, right: {} }
  private last: number | null = null

  get shape(): Shape {
    return SHAPES[this.step]
  }

  ready(side: Side): boolean {
    const { checks } = this.hands[side]
    return checks.length > 0 && (this.anyway || checks.every((c) => c.ok))
  }

  push(hands: HandFrame[], t: number): void {
    const dt = Math.min(100, t - (this.last ?? t))
    this.last = t
    if (this.done) return
    for (const side of ['left', 'right'] as const) {
      const hand = hands.find((h) => h.side === side)
      const l = this.hands[side]
      l.checks = hand ? checks(this.shape, hand) : []
      if (!hand || l.progress >= 1 || !this.ready(side)) {
        l.steady = 0
        continue
      }
      l.recording ||= (l.steady += dt) >= STEADY
      if (!l.recording) continue
      ;(this.taught[side][this.shape] ??= []).push(toRow(hand))
      l.progress = Math.min(1, l.progress + dt / RECORD)
    }
    if (this.hands.left.progress >= 1 && this.hands.right.progress >= 1) this.next()
  }

  /** One hand is enough to go on, and it then serves for both. The first two shapes need that much. */
  get canNext(): boolean {
    return canSkip(this.shape) || this.hands.left.progress >= 1 || this.hands.right.progress >= 1
  }

  skip(): void {
    if (!this.canNext) return
    for (const side of ['left', 'right'] as const) if (this.hands[side].progress < 1) delete this.taught[side][this.shape]
    this.next()
  }

  private next(): void {
    this.hands = { left: learner(), right: learner() }
    this.anyway = false
    if (this.step + 1 < SHAPES.length) this.step++
    else this.done = true
  }
}
