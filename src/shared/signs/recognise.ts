// Turns what the Segmenter cuts out into examples when teaching, and into signs when reading.
// Both live here so that what is taught and what is read are always encoded the same way.
import { encodeHold, encodeSegment } from './features'
import { isHeldLetter, pool } from './library'
import { match } from './match'
import type { Found } from './segment'
import type { Example, Library, Sign } from './types'

/** A segment, and whether it ended with the hands holding still. */
export type Cut = Required<Pick<Found, 'segment'>> & Pick<Found, 'held'>

/** The taught sign this is, or null if none is clearly it. A movement wins over the letter it ends on. */
export function recognise(library: Library, { segment, held }: Cut): { sign: Sign; distance: number } | null {
  return match(pool(library, false), encodeSegment(segment)) ?? (held ? match(pool(library, true), encodeHold(segment)) : null)
}

/** This as an example of the sign being taught. A held letter that was not held gives none. */
export function toExample(taught: Pick<Sign, 'kind' | 'text'>, { segment, held }: Cut): Example | undefined {
  if (!isHeldLetter(taught)) return { frames: encodeSegment(segment) }
  return held && { frames: encodeHold(segment) }
}
