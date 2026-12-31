// Finds where one sign starts and ends in the stream of pictures.
//
// A sign opens at the first picture with a hand. It closes when the hands hold
// still, when they leave the picture, or when it has gone on for too long.
import { HOLD_MS, handShape, travel } from './features'
import type { Frame, HandFrame } from './types'

export { HOLD_MS }
export const GONE_MS = 150 // no hand for this long means the hands are gone
export const MIN_MS = 200 // anything shorter is not a sign
export const MAX_MS = 6000 // nothing is longer than this
export const STILL = 0.08 // the most a still hand moves or changes, in palm sizes
export const RELEASE = 0.3 // a held pose must change by more than this before the next sign opens
export const WORD_GAP_MS = 1000 // keeping still this long after a sign ends the word

const SAME_PLACE = 0.5 // a hand this near where one just was, in palm sizes, is that hand

type Seen = { hand: HandFrame; t: number }

/** The most any point of a hand moved against its wrist, in palm sizes. */
function shapeChange(a: HandFrame, b: HandFrame): number {
  const from = handShape(a.points)
  const to = handShape(b.points)
  let most = 0
  for (let i = 0; i < from.length; i += 3) {
    most = Math.max(most, Math.hypot(to[i] - from[i], to[i + 1] - from[i + 1], to[i + 2] - from[i + 2]))
  }
  return most
}

/**
 * The hands now, along with any lost only a moment ago, which count as staying put.
 * A hand keeps the side it had where it was, so a wrong left or right label changes nothing.
 */
function follow(before: Seen[], frame: Frame): Seen[] {
  const lost = before.filter((s) => frame.t - s.t < GONE_MS)
  const take = (at: number) => (at < 0 ? undefined : lost.splice(at, 1)[0].hand.side)
  const away = (from: HandFrame, to: HandFrame) => travel({ t: 0, hands: [from] }, { t: 0, hands: [{ ...to, side: from.side }] })
  // first by place, then by label for a hand that has moved
  const placed = frame.hands.map((hand) => {
    const distances = lost.map((s) => away(s.hand, hand))
    const nearest = Math.min(...distances)
    return { hand, side: nearest <= SAME_PLACE ? take(distances.indexOf(nearest)) : undefined }
  })
  const now = placed.map(({ hand, side }) => ({
    hand: { side: side ?? take(lost.findIndex((s) => s.hand.side === hand.side)) ?? hand.side, points: hand.points },
    t: frame.t
  }))
  return [...now, ...lost]
}

/** Whether no hand arrived or left, and none moved or changed shape by more than the limit. */
function same(a: Frame, b: Frame, limit: number): boolean {
  if (a.hands.length !== b.hands.length || travel(a, b) > limit) return false
  return b.hands.every((to) => {
    const from = a.hands.find((h) => h.side === to.side)
    return from !== undefined && shapeChange(from, to) <= limit
  })
}

/** What one picture can lead to. */
export interface Found {
  segment?: Frame[]
  held?: true // the segment ended with the hands holding still
  leaving?: true // the segment is probably just the hands being lowered after a hold
  handsDown?: true
}

export class Segmenter {
  private open: Frame[] = [] // the pictures of the sign being made
  private recent: Frame[] = [] // the last HOLD_MS of pictures, to judge stillness
  private seen: Seen[] = [] // the hands of the last moment
  private held: Frame | null = null // the pose that closed a sign by holding, until the hands leave it
  private afterHold = false // the open sign began by moving on from a hold
  private saidDown = true // nothing to announce until a hand has been seen

  push(frame: Frame): Found {
    return frame.hands.length > 0 ? this.withHands(frame) : this.withoutHands(frame)
  }

  /** Whether a sign has started and not ended yet. */
  get midSign(): boolean {
    return this.open.length > 0
  }

  /** Signing is stopping: hands back the sign still being made, if it is long enough to be one. */
  flush(): Found {
    const last = Math.max(...this.seen.map((s) => s.t))
    return this.close(this.open.filter((f) => f.t <= last))
  }

  private withHands(frame: Frame): Found {
    const now = this.look(frame)
    if (this.held !== null) {
      // only a clear change from the held pose starts the next sign, so small drift never does
      if (same(this.held, now, RELEASE)) {
        if (this.saidDown || frame.t - this.held.t < WORD_GAP_MS || !this.isStill(now)) return {}
        this.saidDown = true
        return { handsDown: true }
      }
      this.held = null
      this.afterHold = true
    }
    if (this.open.length === 0) this.saidDown = false
    this.open.push(frame)
    const start = this.open[0].t

    if (frame.t - start >= HOLD_MS && this.isStill(now)) {
      this.held = now
      return { ...this.close(this.open), held: true }
    }
    return frame.t - start >= MAX_MS ? this.close(this.open) : {}
  }

  private withoutHands(frame: Frame): Found {
    const last = Math.max(...this.seen.map((s) => s.t)) // -Infinity if none
    if (last === -Infinity || frame.t - last < GONE_MS) {
      // a short loss: keep the picture as part of the sign and carry on
      if (this.open.length > 0) this.open.push(frame)
      const tooLong = this.open.length > 0 && frame.t - this.open[0].t >= MAX_MS
      return tooLong ? this.close(this.open.filter((f) => f.t <= last)) : {}
    }
    const leaving = this.afterHold
    const result: Found = this.close(this.open.filter((f) => f.t <= last))
    if (leaving && result.segment) result.leaving = true
    if (!this.saidDown) result.handsDown = true
    this.saidDown = true
    this.recent = []
    this.seen = []
    this.held = null
    return result
  }

  /** The hands at this picture, remembered for judging stillness. */
  private look(frame: Frame): Frame {
    this.seen = follow(this.seen, frame)
    const now = { t: frame.t, hands: this.seen.map((s) => s.hand) }
    this.recent = [...this.recent.filter((f) => f.t >= frame.t - HOLD_MS), now]
    return now
  }

  /** Whether every picture of the last HOLD_MS shows the hands as they are now. */
  private isStill(now: Frame): boolean {
    return this.recent.every((f) => same(f, now, STILL))
  }

  private close(frames: Frame[]): Found {
    this.open = []
    this.afterHold = false
    const long = frames.length > 0 && frames[frames.length - 1].t - frames[0].t >= MIN_MS
    return long ? { segment: frames } : {}
  }
}
