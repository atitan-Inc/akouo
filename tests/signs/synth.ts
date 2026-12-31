// Made-up hand movements for tests. The same seed always gives the same result.
import type { Frame, HandFrame, Point } from '@shared/signs/types'

const GAP = 40 // ms between pictures: 25 a second

/** Repeatable random numbers from 0 up to 1. */
function random(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let v = Math.imul(s ^ (s >>> 15), s | 1)
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61)
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296
  }
}

/** A made-up hand of 21 points with the wrist at 0, 0. */
export function shape(seed: number): Point[] {
  const next = random(seed)
  const points: Point[] = [[0, 0, 0]]
  // five fingers of four joints each, thumb first
  for (let finger = 0; finger < 5; finger++) {
    let angle = -Math.PI / 2 + (finger - 2) * 0.35
    let [x, y, z] = points[0]
    for (let joint = 0; joint < 4; joint++) {
      // the first joint sits on the palm; the others bend
      if (joint > 0) angle += (next() - 0.5) * 2.4
      const length = joint === 0 ? 0.1 : 0.035
      x += Math.cos(angle) * length
      y += Math.sin(angle) * length
      z += (next() - 0.5) * 0.02
      points.push([x, y, z])
    }
  }
  return points
}

export function place(points: Point[], x: number, y: number, scale = 1): Point[] {
  return points.map(([px, py, pz]) => [x + px * scale, y + py * scale, pz * scale])
}

function film(ms: number, t0: number, side: HandFrame['side'], at: (part: number) => Point[]): Frame[] {
  const steps = Math.round(ms / GAP)
  return Array.from({ length: steps + 1 }, (_, i) => {
    const part = steps === 0 ? 0 : i / steps
    return { t: t0 + part * ms, hands: [{ side, points: at(part) }] }
  })
}

export function hold(points: Point[], ms: number, side: HandFrame['side'] = 'right', t0 = 0): Frame[] {
  return film(ms, t0, side, () => points)
}

export function move(
  points: Point[],
  from: [number, number],
  to: [number, number],
  ms: number,
  side: HandFrame['side'] = 'right',
  t0 = 0
): Frame[] {
  return film(ms, t0, side, (part) =>
    place(points, from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part)
  )
}

/** Shakes every number by up to `amount` either way, like a real tracker. */
export function jitter(frames: Frame[], amount: number, seed: number): Frame[] {
  const next = random(seed)
  const shake = (v: number) => v + (next() * 2 - 1) * amount
  return frames.map((f) => ({
    t: f.t,
    hands: f.hands.map((h) => ({
      side: h.side,
      points: h.points.map(([x, y, z]): Point => [shake(x), shake(y), shake(z)])
    }))
  }))
}

/** A hand changing from one shape to another without the wrist moving. */
export function morph(from: Point[], to: Point[], ms: number, side: HandFrame['side'] = 'right', t0 = 0): Frame[] {
  return film(ms, t0, side, (part) =>
    from.map((a, i): Point => [a[0] + (to[i][0] - a[0]) * part, a[1] + (to[i][1] - a[1]) * part, a[2] + (to[i][2] - a[2]) * part])
  )
}

/** Pictures with no hands. */
export function away(ms: number, t0 = 0): Frame[] {
  return Array.from({ length: Math.round(ms / GAP) + 1 }, (_, i) => ({ t: t0 + i * GAP, hands: [] }))
}

/** One film after another, each starting a picture after the last. */
export function inTurn(...films: Frame[][]): Frame[] {
  let start = 0
  return films.flatMap((frames) => {
    const moved = frames.map((f) => ({ ...f, t: f.t - frames[0].t + start }))
    start = moved[moved.length - 1].t + GAP
    return moved
  })
}
