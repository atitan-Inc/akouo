// Finds where one sign starts and ends in the stream of pictures.
//
// A sign opens at the first picture with a hand. It closes when the hands hold
// still, when they leave the picture, or when it has gone on for too long.
import { handShape, travel } from './features'
import type { Frame, HandFrame } from './types'

export const HOLD_MS = 400 // still for this long ends a sign
export const GONE_MS = 150 // no hand for this long means the hands are gone
export const MIN_MS = 200 // anything shorter is not a sign
export const MAX_MS = 6000 // nothing is longer than this
export const STILL = 0.08 // the most a still hand moves or changes, in palm sizes
export const WORD_GAP_MS = 1000 // keeping still this long after a sign ends the word

const STILL_OVER_MS = 100 // how far back a picture is compared to judge stillness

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

/** Whether no hand arrived, left, moved or changed shape between two pictures. */
function same(a: Frame, b: Frame): boolean {
  if (a.hands.length !== b.hands.length || travel(a, b) >= STILL) return false
  return b.hands.every((to) => {
    const from = a.hands.find((h) => h.side === to.side)
    return from !== undefined && shapeChange(from, to) <= STILL
  })
}

/** What one picture can lead to. */
export interface Found {
  segment?: Frame[]
  leaving?: true // the segment is probably just the hands being lowered after a hold
  handsDown?: true
}

export class Segmenter {
  private open: Frame[] = [] // the pictures of the sign being made
  private recent: Frame[] = [] // the last moment's pictures, to judge stillness
  private lastSeen = new Map<HandFrame['side'], { hand: HandFrame; t: number }>()
  private stillSince: number | null = null
  private heldSince: number | null = null // set after a hold closed a sign, until the hands move
  private afterHold = false // the open sign began by moving on from a hold
  private saidDown = true // nothing to announce until a hand has been seen

  push(frame: Frame): Found {
    return frame.hands.length > 0 ? this.withHands(frame) : this.withoutHands(frame)
  }

  private withHands(frame: Frame): Found {
    const still = this.isStill(frame)
    if (this.heldSince !== null) {
      if (still) {
        if (this.saidDown || frame.t - this.heldSince < WORD_GAP_MS) return {}
        this.saidDown = true
        return { handsDown: true }
      }
      this.heldSince = null
      this.afterHold = true
    }
    if (this.open.length === 0) this.saidDown = false
    this.open.push(frame)
    const start = this.open[0].t

    if (this.stillSince !== null && frame.t - Math.max(this.stillSince, start) >= HOLD_MS) {
      this.heldSince = frame.t
      return this.close(this.open)
    }
    return frame.t - start >= MAX_MS ? this.close(this.open) : {}
  }

  private withoutHands(frame: Frame): Found {
    const last = Math.max(...[...this.lastSeen.values()].map((s) => s.t)) // -Infinity if none
    if (last === -Infinity || frame.t - last < GONE_MS) {
      // a short loss: keep the picture as part of the sign and carry on
      if (this.open.length > 0) this.open.push(frame)
      const tooLong = this.open.length > 0 && frame.t - this.open[0].t >= MAX_MS
      return tooLong ? this.close(this.open) : {}
    }
    const leaving = this.afterHold
    const result: Found = this.close(this.open.filter((f) => f.t <= last))
    if (leaving && result.segment) result.leaving = true
    if (!this.saidDown) result.handsDown = true
    this.saidDown = true
    this.recent = []
    this.lastSeen.clear()
    this.stillSince = null
    this.heldSince = null
    return result
  }

  /** Compares this picture with the one a moment ago, and notes when stillness began. */
  private isStill(frame: Frame): boolean {
    // a hand lost for a moment counts as staying where it was
    for (const hand of frame.hands) this.lastSeen.set(hand.side, { hand, t: frame.t })
    const hands = [...this.lastSeen.values()].filter((s) => frame.t - s.t < GONE_MS).map((s) => s.hand)
    const now = { t: frame.t, hands }

    this.recent.push(now)
    while (this.recent.length > 1 && this.recent[1].t <= frame.t - STILL_OVER_MS) this.recent.shift()
    const before = this.recent[0]
    // until there is a picture old enough to compare with, nothing is known to be still
    const still = before.t <= frame.t - STILL_OVER_MS && same(before, now)
    this.stillSince = still ? (this.stillSince ?? before.t) : null
    return still
  }

  private close(frames: Frame[]): Found {
    this.open = []
    this.afterHold = false
    const long = frames.length > 0 && frames[frames.length - 1].t - frames[0].t >= MIN_MS
    return long ? { segment: frames } : {}
  }
}
