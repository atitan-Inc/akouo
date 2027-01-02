// Follows each hand from picture to picture, to know which hand it is and which side of it shows.
//
// Trackers guess left or right from one picture, mostly by how the hand leans, so turning the wrist swaps
// their answer. Here the guess only counts when a hand first appears; after that it is the same hand.
import type { Frame, HandFrame } from '../signs/types'
import { anchor, palmTurn } from './geometry'
import type { Side } from './map'

export interface TrackedHand extends HandFrame {
  palm?: boolean // the camera sees the palm, not the back
}

const KEEP = 600 // ms a hand may be out of sight and still be the same one
const REACH = 0.35 // picture heights it may move between two pictures
const SURE_AFTER = 5 // pictures
const MIDDLE = 8 / 9 // of a 16:9 picture, in heights
const APART = 0.3 // hands this far apart are not crossed
const SWAP_AFTER = 200
const EDGE_ON = 0.12 // below this the hand is edge-on, and keeps the side it showed
const TURN_AFTER = 80

interface Track {
  side: Side
  votes: number // above 0 is the right hand
  pictures: number
  at: [number, number]
  step: [number, number] // how far it moved in the last picture, which tells passing hands apart
  seen: number
  turn: number // 1 or -1: the way the palm's corners run
  turning: number | null // since when it has looked the other way
}

const sideOf = (votes: number): Side => (votes > 0 ? 'right' : 'left')

export class HandTracks {
  private tracks: Track[] = []
  private crossed: number | null = null // since when the hands have been on each other's sides

  follow({ t, hands }: Frame): TrackedHand[] {
    this.tracks = this.tracks.filter((k) => t - k.seen < KEEP)
    const found = this.match(hands)
    hands.forEach((h, i) => {
      found[i] ??= this.add(h)
      this.see(found[i]!, h, t)
    })
    if (hands.length === 2) this.sort(found as Track[], t)
    else this.crossed = null
    return hands.map((h, i) => {
      const { side, turn } = found[i]!
      return { ...h, side, palm: side === 'right' ? turn < 0 : turn > 0 }
    })
  }

  /** Nearest first, so two hands near each other do not trade places. */
  private match(hands: HandFrame[]): (Track | undefined)[] {
    const found: (Track | undefined)[] = hands.map(() => undefined)
    hands
      .flatMap((h, i) => this.tracks.map((k) => ({ i, k, d: Math.hypot(anchor(h)[0] - k.at[0] - k.step[0], anchor(h)[1] - k.at[1] - k.step[1]) })))
      .filter((p) => p.d < REACH)
      .sort((a, b) => a.d - b.d)
      .forEach(({ i, k }) => {
        if (!found[i] && !found.includes(k)) found[i] = k
      })
    return found
  }

  private add(h: HandFrame): Track {
    const track: Track = { side: h.side, votes: 0, pictures: 0, at: anchor(h), step: [0, 0], seen: 0, turn: Math.sign(palmTurn(h)) || 1, turning: null }
    this.tracks.push(track)
    return track
  }

  private see(k: Track, h: HandFrame, t: number): void {
    const at = anchor(h)
    k.step = t - k.seen < 100 ? [at[0] - k.at[0], at[1] - k.at[1]] : [0, 0]
    k.at = at
    k.seen = t
    const turn = palmTurn(h)
    if (Math.abs(turn) < EDGE_ON || Math.sign(turn) === k.turn) k.turning = null
    else if (t - (k.turning ??= t) >= TURN_AFTER) {
      k.turn = Math.sign(turn)
      k.turning = null
    }
    if (k.pictures++ >= SURE_AFTER) return
    // The tracker's guess, that people show the palm first, and that the right hand is on the user's right.
    // The picture is not mirrored, so that is its left.
    const place = Math.max(-1.5, Math.min(1.5, (MIDDLE - k.at[0]) / 0.25))
    k.votes += (h.side === 'right' ? 1 : -1) + (turn < 0 ? 1 : -1) + place
    k.side = sideOf(k.votes)
  }

  /** With both hands in sight, where they are decides, unless they only just crossed. */
  private sort([a, b]: Track[], t: number): void {
    const right = a.at[0] < b.at[0] ? a : b
    const left = right === a ? b : a
    if (right.side === 'right' && left.side === 'left') {
      this.crossed = null
      return
    }
    const known = a.pictures > SURE_AFTER && b.pictures > SURE_AFTER && a.side !== b.side
    if (known && (left.at[0] - right.at[0] < APART || t - (this.crossed ??= t) < SWAP_AFTER)) return
    // One that was here already keeps its side for now; the newcomer is the other hand.
    const old = a.pictures > SURE_AFTER ? a : b.pictures > SURE_AFTER ? b : null
    if (!known && old && left.at[0] - right.at[0] < APART) {
      ;(old === a ? b : a).side = old.side === 'left' ? 'right' : 'left'
      return
    }
    right.side = 'right'
    left.side = 'left'
    this.crossed = null
  }
}
