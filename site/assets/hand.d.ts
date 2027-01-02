// Types for hand.js, for the app. The website uses the JavaScript as it is.
import type { Gesture } from '../../src/shared/hands/map'
import type { Shape } from '../../src/shared/hands/shapes'

/** What the small screen beside the hand shows. */
export type Effect = 'move' | 'left' | 'right' | 'scroll' | 'dictate' | 'finish' | 'cancel' | 'keys' | 'desktop' | 'app' | 'close' | 'window' | 'none'
export interface GestureOptions {
  gesture: Gesture | 'wave'
  effect?: Effect // what akouo does with it unless it is changed, if missing
  label?: string // the keys or the app's name
  side?: 'left' | 'right'
  back?: boolean // the back of the hand to the camera
  icon?: boolean // only the hand, still, in a square
}
/** Both hands in a shape, for training. `turning`: the wrist tilts and turns over. */
export interface ShapeOptions { shape: Shape; turning?: boolean }
export type HandOptions = (GestureOptions & { shape?: undefined }) | (ShapeOptions & { gesture?: undefined })

export interface Pose { curl: number[]; thumb: number[]; fan?: number; touch?: number; show: number[] }
export const POSES: Record<Shape, Pose>
/** 21 points: x right, y up, z towards the viewer. A right hand as its owner sees it in a mirror. */
export function joints(pose: Pose): [number, number, number][]
export function draw(canvas: HTMLCanvasElement, options: HandOptions, p: number): void
export function play(canvas: HTMLCanvasElement, options: HandOptions): () => void
