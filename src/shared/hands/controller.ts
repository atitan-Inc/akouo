// Turns what two hands are doing into commands, using the gesture map. Times are in ms.
//
// The camera's picture is not mirrored, so a hand moving to the user's right moves left in it.
import type { HandFrame } from '../signs/types'
import type { TrackedHand } from './track'
import { anchor, handSize, palmFacing, thumbAngle } from './geometry'
import { bindingFor, holdFor, shapeOf, type Action, type Gesture, type GestureMap, type Side } from './map'
import type { Shape } from './shapes'

export type HandEvent =
  | { button: 'left' | 'right'; down: boolean }
  | { keys: string; down?: boolean } // without `down`: pressed once
  | { dictate: 'start' | 'finish' | 'cancel' }
  | { open: string } // an app's path
  | { close: true } // the front window

/** One per picture. Speeds hold until the next one. */
export interface Output {
  steer: [number, number] // screen points a second, y down
  scroll: number // points a second, above 0 scrolls up
  pointing: boolean // a hand is in the steering shape, moving or not
  window?: [number, number, number, number] // move x, y and grow width, height, in points since both hands took hold
  events: HandEvent[]
}

export interface Reader {
  read(hand: HandFrame, current: Shape | null, firmness?: number): Shape | null
  openness(hand: HandFrame): number
}

// How long a shape must last before it counts
const ENGAGE = 400 // after nothing, so a passing hand does nothing
const PINCH = 30
const SETTLE = 60
const UNKNOWN = 250 // an unreadable hand keeps its shape this long
const LOST = 300 // and so does one that went out of sight

// Steering, like a ThinkPad stick. Distances are in picture heights.
const GAP_SPEED = 900 // at the widest finger gap
const OFFSET_SPEED = 350 // at FULL_OFFSET from center
const FULL_OFFSET = 0.25
const DEAD_ZONE = 0.025
const RAMP = 0.03 // eases in past the dead zone
const DRAG_START = 0.02 // a pinching hand must move this far to drag
const DRAG_GAP = 0.4 // fingers are closed while dragging, so this gap is assumed

const TWO_FINGER_GAIN = 2500 // points for each picture height
const SCROLL_LOCK = 500 // after scrolling one way, before the other way counts
const TREMOR = 0.04 // picture heights a second; slower does not set a direction

const WINDOW_GAIN = 2000 // points for each picture height
const GROW_START = 0.03 // the hands must part or close this much first, so moving keeps the size

const THUMB_LEVEL = 35 // degrees: within this is sideways
const THUMB_UP = 60
const TILT_DEAD = 15
const TILT_FULL = 70
const TILT_SPEED = 2000

const FINISH_MS = 150
const STILL = 0.25 // hand sizes the palm may drift while starting dictation
const WAVE_STROKE = 0.5 // hand sizes
const WAVE_STROKES = 4 // side to side, twice
const WAVE_PAUSE = 800

const SLIDE = 0.6 // hand sizes, within SLIDE_MS
const SLIDE_MS = 300
const SLIDE_REST = 0.15 // must slow to this before sliding again

interface Waiting { gesture: Gesture | 'finish'; until: number; from: [number, number] }

class Hand {
  shape: Shape | null = null
  raw: Shape | null = null
  palm = true
  at: [number, number] = [0, 0] // smoothed
  before: [number, number] = [0, 0]
  size = 1
  seen = -Infinity
  dt = 0
  center: [number, number] | null = null
  dragging = false
  release: HandEvent | null = null
  waiting: Waiting | null = null
  thumb: { zone: 'side' | 'up' | null; since: number; mode: 'scroll' | 'spent' | null } = { zone: null, since: 0, mode: null }
  scrolled = { sign: 0, at: -Infinity }
  wave = { strokes: 0, way: 0, edge: 0, at: 0 }
  trail: { t: number; x: number }[] = []
  slid = false
  private since = -Infinity // when `raw` began
  private first = 0
  private filter = new OneEuro()

  constructor(readonly side: Side) {}

  /** Takes in a picture. True if the settled shape changed. */
  see(hand: HandFrame, t: number, read: (current: Shape | null) => Shape | null): boolean {
    if (this.seen === -Infinity) this.first = t
    this.dt = Math.min(50, t - Math.max(this.seen, this.first)) / 1000
    this.seen = t
    this.size = handSize(hand)
    this.before = this.at
    this.at = this.filter.next(anchor(hand), t)

    const raw = read(this.shape)
    if (raw !== this.raw) this.since = t
    this.raw = raw
    if (raw === this.shape) return false
    const pinch = raw === 'pinchIndex' || raw === 'pinchMiddle'
    // A fist opens and closes through a pinch, and a hand just raised may look like one.
    if (pinch && (this.shape === 'fist' || t - this.first < ENGAGE)) return false
    const wait = raw === null ? UNKNOWN : pinch ? PINCH : this.shape === null ? ENGAGE : SETTLE
    if (t - this.since < wait - 1) return false
    this.shape = raw
    return true
  }
}

const idle = (): Output => ({ steer: [0, 0], scroll: 0, pointing: false, events: [] })

export class Controller {
  /** The app sets this too, since dictation can start, fail or end without a gesture. */
  dictating = false
  speed = 1
  private grip: { mid: [number, number]; apart: [number, number] } | null = null // both hands hold the window
  private hands: Record<Side, Hand> = { left: new Hand('left'), right: new Hand('right') }

  constructor(private reader: Reader, private map: GestureMap) {}

  /** What each hand is settled in, and how far it is from center, for drawing. */
  get now(): Record<Side, { shape: Shape | null; palm: boolean; push: [number, number]; scrolling: boolean }> {
    const look = (h: Hand) => ({ shape: h.shape, palm: h.palm, push: offset(h), scrolling: h.thumb.mode === 'scroll' })
    return { left: look(this.hands.left), right: look(this.hands.right) }
  }

  /** Lets go of everything, for switching off or changing the map. */
  stop(): Output {
    const out = idle()
    for (const side of ['left', 'right'] as const) this.forget(side, out)
    return out
  }

  update(frame: { t: number; hands: TrackedHand[] }): Output {
    const out = idle()
    for (const side of ['left', 'right'] as const) {
      const hand = this.hands[side]
      const seen = frame.hands.find((h) => h.side === side)
      if (!seen) {
        if (frame.t - hand.seen > LOST) this.forget(side, out)
        continue
      }
      const turned = this.turn(hand, seen.palm ?? palmFacing(seen))
      const firmness = (shape: Shape | null) => (shape === 'pinchIndex' || shape === 'pinchMiddle' ? this.bound(hand, shape)?.firmness : undefined)
      const changed = hand.see(seen, frame.t, (current) => {
        const shape = this.unlessUnused(hand, this.reader.read(seen, current))
        const firm = firmness(shape)
        return firm ? this.unlessUnused(hand, this.reader.read(seen, current, firm)) : shape
      })
      if (changed || turned) this.change(hand, frame.t, out)
      this.during(hand, seen, frame.t, out)
    }
    this.window(out)
    return out
  }

  get holdingWindow(): boolean {
    return !!this.grip
  }

  /**
   * True if this pinch completes one with both hands. Not if the other hand's pinch is already pressing
   * something: letting go of that would click.
   */
  private takeWindow(hand: Hand): boolean {
    const mate = this.hands[hand.side === 'left' ? 'right' : 'left']
    if (bindingFor(this.map, 'both', 'bothPinch')?.action.kind !== 'window') return false
    if (hand.shape !== 'pinchIndex' || (mate.shape !== 'pinchIndex' && mate.raw !== 'pinchIndex') || mate.release) return false
    mate.waiting = null
    this.grip = this.gripNow()
    return true
  }

  private gripNow() {
    const [a, b] = [this.hands.left.at, this.hands.right.at]
    return {
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as [number, number],
      apart: [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])] as [number, number]
    }
  }

  private window(out: Output): void {
    const { grip } = this
    if (!grip) return
    const holds = (h: Hand) => h.shape === 'pinchIndex' || h.raw === 'pinchIndex'
    if (!holds(this.hands.left) || !holds(this.hands.right)) {
      this.grip = null
      return
    }
    const now = this.gripNow()
    const grow = [0, 1].map((i) => {
      const by = now.apart[i] - grip.apart[i]
      return Math.sign(by) * Math.max(0, Math.abs(by) - GROW_START) * WINDOW_GAIN
    })
    // The picture is not mirrored.
    out.window = [(grip.mid[0] - now.mid[0]) * WINDOW_GAIN, (now.mid[1] - grip.mid[1]) * WINDOW_GAIN, grow[0], grow[1]]
  }

  private bound(hand: Hand, gesture: Gesture) {
    return bindingFor(this.map, hand.side, gesture, hand.palm)
  }

  /** True if showing the other side of the hand now means something else. */
  private turn(hand: Hand, palm: boolean): boolean {
    if (hand.palm === palm) return false
    hand.palm = palm
    return !!hand.shape && this.map.some((b) => b.hand === hand.side && b.facing && shapeOf(b.gesture) === hand.shape)
  }

  private forget(side: Side, out: Output): void {
    this.letGo(this.hands[side], out)
    this.hands[side] = new Hand(side)
  }

  /** Finger counts nobody uses must not get in the way of the shapes most like them. */
  private unlessUnused(hand: Hand, shape: Shape | null): Shape | null {
    if (shape === 'one' && !this.bound(hand, 'one')) return 'point'
    if (shape === 'four' && !this.bound(hand, 'four')) return 'palm'
    return shape
  }

  private letGo(hand: Hand, out: Output): void {
    const { release } = hand
    hand.release = null
    if (release && 'dictate' in release) {
      if (this.dictating) this.dictate('finish', out)
    } else if (release) out.events.push(release)
  }

  private moves(hand: Hand, gesture: 'point' | 'palm'): boolean {
    return this.bound(hand, gesture)?.action.kind === 'move'
  }

  private dictates(side: Side): boolean {
    return this.map.some((b) => b.hand === side && b.action.kind === 'dictate')
  }

  private change(hand: Hand, t: number, out: Output): void {
    this.letGo(hand, out)
    hand.waiting = null
    hand.dragging = false
    hand.center = hand.at
    hand.thumb = { zone: null, since: t, mode: null }
    hand.scrolled = { sign: 0, at: -Infinity }
    hand.wave = { strokes: 0, way: 0, edge: hand.at[0], at: t }
    hand.trail = []
    hand.slid = false

    const { shape } = hand
    if (this.grip || this.takeWindow(hand)) return
    if (!shape || shape === 'thumb' || shape === 'pinky') return // these depend on what comes next
    if (shape === 'fist' && this.dictating && this.dictates(hand.side)) {
      hand.waiting = { gesture: 'finish', until: t + FINISH_MS, from: hand.at }
      return
    }
    const binding = this.bound(hand, shape)
    if (!binding) return
    const wait = holdFor(binding)
    if (wait) hand.waiting = { gesture: shape, until: t + wait, from: hand.at }
    else this.fire(hand, binding.action, out)
  }

  private fire(hand: Hand, action: Action, out: Output): void {
    if (action.kind === 'button') {
      out.events.push({ button: action.button, down: true })
      hand.release = { button: action.button, down: false }
    } else if (action.kind === 'keys' && action.hold) {
      out.events.push({ keys: action.keys, down: true })
      hand.release = { keys: action.keys, down: false }
    } else if (action.kind === 'keys') {
      out.events.push({ keys: action.keys })
    } else if (action.kind === 'app') {
      out.events.push({ open: action.path })
    } else if (action.kind === 'close') {
      out.events.push({ close: true })
    } else if (action.kind === 'dictate' && !this.dictating) {
      this.dictate('start', out)
      if (action.hold) hand.release = { dictate: 'finish' }
    }
  }

  private dictate(what: 'start' | 'finish' | 'cancel', out: Output): void {
    this.dictating = what === 'start'
    out.events.push({ dictate: what })
  }

  private during(hand: Hand, seen: HandFrame, t: number, out: Output): void {
    this.wait(hand, t, out)
    // While the hand is changing shape everything holds still, which keeps taps from slipping.
    const steady = hand.raw === hand.shape || (hand.raw === null && hand.dragging)
    if (!steady) return
    switch (hand.shape) {
      case 'point':
        if (!this.moves(hand, 'point')) break
        out.pointing = true
        this.steer(hand, this.reader.openness(seen), out)
        break
      case 'pinchIndex':
      case 'pinchMiddle':
        // One hand doing both: a held pinch drags.
        if (!hand.release || !(this.moves(hand, 'point') || this.moves(hand, 'palm'))) break
        if (Math.hypot(...offset(hand)) > DRAG_START) hand.dragging = true
        if (hand.dragging) this.steer(hand, DRAG_GAP, out)
        break
      case 'twoFingers':
        if (this.bound(hand, 'twoFingers')?.action.kind === 'scroll') this.drawScroll(hand, t, out)
        break
      case 'thumb':
        this.thumb(hand, thumbAngle(seen), t, out)
        break
      case 'pinky':
        this.slide(hand, t, out)
        break
      case 'palm':
        if (this.moves(hand, 'palm')) {
          out.pointing = true
          // An open hand has no gap to set the speed with, so how far it has moved does.
          this.steer(hand, Math.min(1, Math.hypot(...offset(hand)) / FULL_OFFSET), out)
        }
        if (this.dictating && this.dictates(hand.side)) this.wave(hand, t, out)
    }
  }

  private wait(hand: Hand, t: number, out: Output): void {
    const { waiting } = hand
    if (!waiting || hand.raw !== hand.shape) return
    if (waiting.gesture === 'finish') {
      if (t < waiting.until) return
      hand.waiting = null
      if (this.dictating) this.dictate('finish', out)
      return
    }
    const binding = this.bound(hand, waiting.gesture)
    if (!binding) return
    // A raised palm is an everyday movement, so this one must face the camera and keep still.
    if (binding.gesture === 'palm' && binding.action.kind === 'dictate') {
      const drift = Math.hypot(hand.at[0] - waiting.from[0], hand.at[1] - waiting.from[1]) / hand.size
      if (drift > STILL || (!hand.palm && binding.facing !== 'back')) {
        hand.waiting = { ...waiting, until: t + holdFor(binding), from: hand.at }
        return
      }
    }
    if (t < waiting.until) return
    hand.waiting = null
    this.fire(hand, binding.action, out)
  }

  private steer(hand: Hand, gap: number, out: Output): void {
    const [x, y] = offset(hand)
    const distance = Math.hypot(x, y)
    if (distance <= DEAD_ZONE) return
    const ramp = Math.min(1, (distance - DEAD_ZONE) / RAMP)
    const speed = (GAP_SPEED * gap + OFFSET_SPEED * Math.min(1, distance / FULL_OFFSET)) * ramp * this.speed
    out.steer[0] += (x / distance) * speed
    out.steer[1] += (y / distance) * speed
  }

  /** Two fingers: the page follows the hand. It keeps its direction while the hand comes back. */
  private drawScroll(hand: Hand, t: number, out: Output): void {
    if (!hand.dt) return
    const up = (hand.before[1] - hand.at[1]) / hand.dt
    const sign = Math.sign(up)
    const last = hand.scrolled
    if (Math.abs(up) > TREMOR && (sign === last.sign || !last.sign || t - last.at > SCROLL_LOCK)) hand.scrolled = { sign, at: t }
    if (sign && sign === hand.scrolled.sign) out.scroll -= up * TWO_FINGER_GAIN
  }

  /** Sideways first means scrolling, by tilt. Straight up means a press. */
  private thumb(hand: Hand, angle: number, t: number, out: Output): void {
    const { thumb } = hand
    if (thumb.mode === 'scroll') {
      const tilt = Math.min(1, Math.max(0, (Math.abs(angle) - TILT_DEAD) / (TILT_FULL - TILT_DEAD)))
      out.scroll += Math.sign(angle) * tilt * TILT_SPEED
      return
    }
    if (thumb.mode) return
    const zone = Math.abs(angle) < THUMB_LEVEL ? 'side' : angle > THUMB_UP ? 'up' : null
    if (zone !== thumb.zone) hand.thumb = { zone, since: t, mode: null }
    if (!zone) return
    const binding = this.bound(hand, zone === 'side' ? 'thumbSide' : 'thumbUp')
    if (!binding || t - hand.thumb.since < holdFor(binding) - 1) return
    hand.thumb.mode = binding.action.kind === 'scroll' ? 'scroll' : 'spent'
    if (hand.thumb.mode === 'spent') this.fire(hand, binding.action, out)
  }

  /** A quick slide fires once; the hand must rest before the next, so coming back does nothing. */
  private slide(hand: Hand, t: number, out: Output): void {
    hand.trail = [...hand.trail, { t, x: hand.at[0] }].filter((p) => t - p.t <= SLIDE_MS)
    const moved = (hand.at[0] - hand.trail[0].x) / hand.size
    if (hand.slid) {
      const xs = hand.trail.map((p) => p.x)
      const rested = t - hand.trail[0].t > SLIDE_MS * 0.8 && (Math.max(...xs) - Math.min(...xs)) / hand.size < SLIDE_REST
      if (rested) hand.slid = false
      return
    }
    if (Math.abs(moved) < SLIDE) return
    hand.slid = true
    hand.trail = []
    const binding = this.bound(hand, moved > 0 ? 'pinkyLeft' : 'pinkyRight')
    // A slide has no end to let go at, so keys are always pressed once.
    if (binding?.action.kind === 'keys') out.events.push({ keys: binding.action.keys })
    else if (binding) this.fire(hand, binding.action, out)
  }

  private wave(hand: Hand, t: number, out: Output): void {
    const w = hand.wave
    const x = hand.at[0]
    if (w.strokes && t - w.at > WAVE_PAUSE) Object.assign(w, { strokes: 0, way: 0, edge: x, at: t })
    const moved = (x - w.edge) / hand.size
    if (w.way && Math.sign(moved) === w.way) w.edge = x // still going the same way
    else if (Math.abs(moved) > WAVE_STROKE) Object.assign(w, { strokes: w.strokes + 1, way: Math.sign(moved), edge: x, at: t })
    if (w.strokes >= WAVE_STROKES) this.dictate('cancel', out)
  }
}

/** From center, as the user sees it: x to their right, y down. */
function offset(hand: Hand): [number, number] {
  const [cx, cy] = hand.center ?? hand.at
  return [cx - hand.at[0], hand.at[1] - cy]
}

/** One Euro filter: smooths a still hand heavily and a fast one hardly at all. */
class OneEuro {
  private last: { p: [number, number]; v: [number, number]; t: number } | null = null

  next(p: [number, number], t: number): [number, number] {
    const { last } = this
    if (!last || t <= last.t) {
      this.last ??= { p, v: [0, 0], t }
      return this.last.p
    }
    const dt = (t - last.t) / 1000
    const part = (cutoff: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt))
    const towards = (from: number, to: number, a: number) => from + (to - from) * a
    const v: [number, number] = [0, 1].map((i) => towards(last.v[i], (p[i] - last.p[i]) / dt, part(1))) as [number, number]
    const a = part(1.2 + 8 * Math.hypot(...v))
    this.last = { p: [towards(last.p[0], p[0], a), towards(last.p[1], p[1], a)], v, t }
    return this.last.p
  }
}
