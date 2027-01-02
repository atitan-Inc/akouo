// What the background app tells its windows about hand mouse.
import type { Side } from './map'
import type { Shape } from './shapes'
import type { TrackedHand } from './track'

export interface HandsStatus {
  available: boolean // this computer has the helper
  trained: boolean
  shapes: Shape[] // the ones it was taught
  running: boolean // hands control the computer right now
  accessibility: boolean // allowed to move the cursor
  error: '' | 'camera' | 'helper'
}
/** 'pause' is training with the camera off. */
export type HandsWatch = 'off' | 'look' | 'train' | 'pause'
export interface HandsFrame {
  t: number
  hands: TrackedHand[]
  shapes: Record<Side, Shape | null>
  scrolling: Record<Side, boolean>
}

/** What to draw over the screen. Lengths are in points, from the top left of the window. */
export interface HandsView {
  cursor: [number, number]
  target: [number, number, number, number] | null // x, y, width, height
  push: [number, number] // from center
  fingers: [number, number] | null // from the middle of thumb and index to the index fingertip
  doing: 'move' | 'press' | 'menu' | 'scroll' | 'window' | 'rest'
}
