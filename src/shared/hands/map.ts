// What each gesture does. Like a keyboard's keymap: one action per hand and gesture, all changeable.
import type { HandFrame } from '../signs/types'
import type { Shape } from './shapes'

export type Side = HandFrame['side']
export const GESTURES = [
  'point', 'pinchIndex', 'pinchMiddle', 'twoFingers', 'fist', 'palm',
  'one', 'three', 'four', // fingers up, thumb in
  'thumbSide', 'thumbUp', // the same shape: how it starts decides which
  'pinkyLeft', 'pinkyRight' // little finger out, then a slide
] as const
/** Made with both hands at once. */
export const BOTH_GESTURES = ['bothPinch'] as const
export type Gesture = (typeof GESTURES)[number] | (typeof BOTH_GESTURES)[number]

export type Action =
  | { kind: 'move' }
  | { kind: 'button'; button: 'left' | 'right' }
  | { kind: 'scroll' }
  | { kind: 'window' } // moves and resizes the front window; both hands only
  // That hand's fist finishes and waving its palm cancels. With `hold`, letting go finishes.
  | { kind: 'dictate'; hold?: boolean }
  | { kind: 'keys'; keys: string; hold?: boolean } // an Electron shortcut, such as Command+C
  | { kind: 'app'; path: string; name: string } // opens it, or brings it to the front
  | { kind: 'close' } // closes the front window
  | { kind: 'none' }

export type Facing = 'palm' | 'back'
export interface Binding {
  hand: Side | 'both'
  gesture: Gesture
  action: Action
  firmness?: number // pinches: above 1 asks for a closer touch
  facing?: Facing // only with this side to the camera; either if missing
  holdMs?: number // how long the gesture must be held first
}
export type GestureMap = Binding[]
// Where this runs: the app's own process has no navigator it can trust, and its windows have no process.
const WINDOWS = globalThis.process?.platform === 'win32' || /^Win/.test(globalThis.navigator?.platform ?? '')
/** The keys that switch desktop. The screen follows the hand, as in a trackpad swipe. */
export const desktopKeys = (windows = WINDOWS) => {
  const keys = windows ? 'Super+Control' : 'Control'
  return { pinkyLeft: `${keys}+Right`, pinkyRight: `${keys}+Left` }
}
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
  hotkey: string // turns hand mouse on and off; '' = no shortcut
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
      { hand, gesture: 'pinkyLeft', action: { kind: 'keys', keys: desktopKeys().pinkyLeft } },
      { hand, gesture: 'pinkyRight', action: { kind: 'keys', keys: desktopKeys().pinkyRight } }
    ]),
    { hand: 'both', gesture: 'bothPinch', action: { kind: 'window' } }
  ]
}

export function bindingFor(map: GestureMap, hand: Binding['hand'], gesture: Gesture, palm?: boolean): Binding | undefined {
  const shows = (b: Binding) => !b.facing || palm === undefined || (b.facing === 'palm') === palm
  return map.find((b) => b.hand === hand && b.gesture === gesture && shows(b) && b.action.kind !== 'none' && !(b.action.kind === 'keys' && !b.action.keys) && !(b.action.kind === 'app' && !b.action.path))
}

/** A gesture's bindings as the user sees them: one, or one for each side of the hand. */
export function sidesOf(map: GestureMap, hand: Binding['hand'], gesture: Gesture): Binding[] {
  const found = map.filter((b) => b.hand === hand && b.gesture === gesture)
  const unset: Binding = { hand, gesture, action: { kind: 'none' } }
  if (!found.some((b) => b.facing)) return [found[0] ?? unset]
  return (['palm', 'back'] as const).map((facing) => found.find((b) => b.facing === facing) ?? { ...unset, facing })
}

/** The trained shape a gesture starts from. */
export function shapeOf(gesture: Gesture): Shape {
  if (gesture === 'thumbSide' || gesture === 'thumbUp') return 'thumb'
  if (gesture === 'pinkyLeft' || gesture === 'pinkyRight') return 'pinky'
  return gesture === 'bothPinch' ? 'pinchIndex' : gesture
}

/** A slide is over at once, so nothing can be held with it. */
export const canHold = (gesture: Gesture) => gesture !== 'pinkyLeft' && gesture !== 'pinkyRight' && gesture !== 'bothPinch'

/** What a gesture can be set to, apart from keys and apps, which any one hand can have. */
export function choices(gesture: Gesture): Action[] {
  if (gesture === 'bothPinch') return [{ kind: 'window' }, { kind: 'none' }]
  return [
    ...(gesture === 'point' || gesture === 'palm' ? [{ kind: 'move' } as const] : []),
    ...(gesture === 'twoFingers' || gesture === 'thumbSide' ? [{ kind: 'scroll' } as const] : []),
    ...(canHold(gesture) ? [{ kind: 'button', button: 'left' } as const, { kind: 'button', button: 'right' } as const] : []),
    { kind: 'dictate' },
    ...(canHold(gesture) ? [{ kind: 'dictate', hold: true } as const] : []),
    { kind: 'close' },
    { kind: 'none' }
  ]
}

/** How long a gesture must last before it acts, in ms. */
export function holdFor(b: Binding): number {
  // Opening and closing things by accident is worse than a short wait.
  const big = b.action.kind === 'app' || b.action.kind === 'close'
  return b.holdMs ?? (big ? 600 : b.gesture === 'thumbSide' ? 150 : b.gesture === 'thumbUp' ? 200 : b.action.kind === 'dictate' ? 500 : 0)
}

/** The same settings with one gesture changed. That makes the map the user's own. */
export function rebind(h: HandsSettings, binding: Binding): HandsSettings {
  const clash = (b: Binding) => b.hand === binding.hand && b.gesture === binding.gesture && (!b.facing || !binding.facing || b.facing === binding.facing)
  const rest = mapFor(h).filter((b) => !clash(b))
  return { ...h, preset: 'custom', map: [...rest, binding] }
}

/** Changing the steering hand swaps what the hands do, in the user's own map too. */
export function steerWith(h: HandsSettings, steering: Side): HandsSettings {
  return steering === h.steering ? h : { ...h, steering, map: h.map.map((b) => ({ ...b, hand: b.hand === 'both' ? b.hand : other(b.hand) })) }
}
