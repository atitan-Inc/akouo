// Decides whether a movement is one of the taught signs. When unsure, it says no.
// The numbers below are starting values that have not been tuned on real signing.
import type { Example, Library, Sign } from './types'

export const FLOOR = 0.9 // every sign accepts at least this distance
export const SPREAD_FACTOR = 1.6 // room beyond how much the sign's own examples differ
export const MARGIN = 1.25 // the runner-up must be this many times farther
export const MIN_EXAMPLES = 2

const BAND = 4 // how many steps sooner or later a part may happen

function gap(a: number[], b: number[]): number {
  if (a.length !== b.length) return Infinity // damaged: cannot be compared
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2
  return Math.sqrt(sum)
}

/**
 * How different two movements are (dynamic time warping): the rows are paired up
 * in order, allowing small differences in timing, and the gaps are averaged.
 */
export function distance(a: number[][], b: number[][]): number {
  if (a.length === 0 || b.length === 0) return Infinity
  const band = Math.max(BAND, Math.abs(a.length - b.length))
  type Path = { cost: number; length: number }
  const none: Path = { cost: Infinity, length: 0 }

  let above: Path[] = []
  for (let i = 0; i < a.length; i++) {
    const row = new Array<Path>(b.length).fill(none)
    for (let j = Math.max(i - band, 0); j <= Math.min(i + band, b.length - 1); j++) {
      let best = i === 0 && j === 0 ? { cost: 0, length: 0 } : none
      for (const from of [above[j - 1], above[j], row[j - 1]]) {
        if (from && from.cost < best.cost) best = from
      }
      row[j] = { cost: best.cost + gap(a[i], b[j]), length: best.length + 1 }
    }
    above = row
  }
  const end = above[b.length - 1]
  return end.cost / end.length
}

/** The examples that hold a movement. A damaged one with no rows is left out. */
function usable(sign: Sign): Example[] {
  return sign.examples.filter((e) => e.frames.length > 0)
}

/** How close a movement must be to count as this sign. */
export function threshold(sign: Sign): number {
  let sum = 0
  let pairs = 0
  usable(sign).forEach((one, i, examples) => {
    for (const other of examples.slice(i + 1)) {
      const apart = distance(one.frames, other.frames)
      if (!Number.isFinite(apart)) continue // would make the sign accept anything
      sum += apart
      pairs++
    }
  })
  return pairs ? Math.max(FLOOR, SPREAD_FACTOR * (sum / pairs)) : FLOOR
}

/** The distance to whichever of the sign's examples is closest; Infinity if none can be compared. */
function nearest(sign: Sign, seq: number[][]): number {
  return Math.min(...usable(sign).map((e) => distance(e.frames, seq)).filter(Number.isFinite))
}

/** The taught sign this movement is, or null if none is clearly it. */
export function match(library: Library, seq: number[][]): { sign: Sign; distance: number } | null {
  const ranked = library.signs
    .filter((sign) => usable(sign).length >= MIN_EXAMPLES)
    .map((sign) => ({ sign, distance: nearest(sign, seq) }))
    .filter((r) => Number.isFinite(r.distance))
    .sort((a, b) => a.distance - b.distance)

  const best = ranked[0]
  if (!best || best.distance > threshold(best.sign)) return null
  // another sign that types the same text is no cause for doubt
  const rival = ranked.find((r) => r.sign.text !== best.sign.text)
  if (rival && (rival.distance === best.distance || rival.distance < best.distance * MARGIN)) return null
  return best
}

/** A sign already taught that new examples could be mistaken for. */
export function tooClose(library: Library, examples: Example[], ignoreId?: string): Sign | null {
  const found = library.signs.find((sign) => {
    if (sign.id === ignoreId) return false
    const limit = threshold(sign)
    return examples.some((e) => nearest(sign, e.frames) <= limit) // Infinity is never within
  })
  return found ?? null
}
