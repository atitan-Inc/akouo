// What each gesture does. Like a keyboard's keymap: one action per hand and gesture, all changeable.
import type { HandFrame } from '../signs/types'

export type Side = HandFrame['side']
export type Gesture =
  | 'point' | 'pinchIndex' | 'pinchMiddle' | 'twoFingers' | 'fist' | 'palm'
  | 'thumbSide' | 'thumbUp' // the same shape: how it starts decides which
  | 'pinkyLeft' | 'pinkyRight' // little finger out, then a slide

export type Action =
  | { kind: 'move' }
  | { kind: 'button'; button: 'left' | 'right' }
  | { kind: 'scroll' }
  | { kind: 'dictate' } // the palm starts; that hand's fist finishes and a wave cancels
  | { kind: 'keys'; keys: string; hold?: boolean } // an Electron shortcut, such as Command+C
  | { kind: 'none' }

export interface Binding {
  hand: Side
  gesture: Gesture
  action: Action
  firmness?: number // pinches: above 1 asks for a closer touch
  holdMs?: number // how long the gesture must be held first
}
export type GestureMap = Binding[]
export type Preset = 'oneHand' | 'twoHands'

/** The hand mouse part of the settings. */
export interface HandsSettings {
  enabled: boolean
  steering: Side
  preset: Preset | 'custom'
  map: GestureMap // used when the preset is 'custom'
  speed: number // 1 = normal
  snap: boolean // pull the cursor onto nearby buttons and links
  cameraName: string // '' = default camera
}

export const mapFor = (h: HandsSettings): GestureMap => (h.preset === 'custom' ? h.map : preset(h.preset, h.steering))

export const other = (side: Side): Side => (side === 'left' ? 'right' : 'left')

export function preset(name: Preset, steering: Side): GestureMap {
  const clicking = name === 'oneHand' ? steering : other(steering)
  const hands: Side[] = [...new Set([steering, clicking])]
  return [
    { hand: steering, gesture: 'point', action: { kind: 'move' } },
    { hand: steering, gesture: 'thumbSide', action: { kind: 'scroll' } },
    { hand: clicking, gesture: 'pinchIndex', action: { kind: 'button', button: 'left' } },
    { hand: clicking, gesture: 'pinchMiddle', action: { kind: 'button', button: 'right' } },
    { hand: clicking, gesture: 'palm', action: { kind: 'dictate' } },
    ...hands.flatMap((hand): GestureMap => [
      { hand, gesture: 'thumbUp', action: { kind: 'keys', keys: 'Return' } },
      // The screen follows the hand, as in a trackpad swipe.
      { hand, gesture: 'pinkyLeft', action: { kind: 'keys', keys: 'Control+Right' } },
      { hand, gesture: 'pinkyRight', action: { kind: 'keys', keys: 'Control+Left' } }
    ])
  ]
}

export function bindingFor(map: GestureMap, hand: Side, gesture: Gesture): Binding | undefined {
  return map.find((b) => b.hand === hand && b.gesture === gesture && b.action.kind !== 'none')
}
