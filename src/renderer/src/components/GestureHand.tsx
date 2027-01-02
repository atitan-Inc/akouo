// The animated hand that shows a gesture. Its drawing is shared with the website.
import { useEffect, useRef } from 'react'
import type { Action, Binding } from '@shared/hands/map'
import { play, type Effect, type HandOptions } from '../../../../site/assets/hand.js'

export function GestureHand({ className = '', ...options }: HandOptions & { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => play(canvas.current!, options), [JSON.stringify(options)])
  return <canvas ref={canvas} className={`gesture-hand ${className}`} aria-hidden="true" />
}

/** What the small screen shows for a gesture's action. */
export function effectOf({ gesture, action }: Pick<Binding, 'gesture' | 'action'>): Effect {
  if (action.kind === 'button') return action.button
  // Only where the desktop moves the way the hand does.
  if (action.kind === 'keys' && ((gesture === 'pinkyLeft' && action.keys === 'Control+Right') || (gesture === 'pinkyRight' && action.keys === 'Control+Left'))) return 'desktop'
  return action.kind
}

export const labelOf = (action: Action, shown: string): string | undefined =>
  action.kind === 'keys' ? (action.keys ? shown : '…') : action.kind === 'app' ? action.name : undefined
