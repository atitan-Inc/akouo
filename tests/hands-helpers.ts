import type { Frame, HandFrame, Point } from '../src/shared/signs/types'

type Finger = 'index' | 'middle' | 'ring' | 'little'
const BASES: Record<Finger, number> = { index: 5, middle: 9, ring: 13, little: 17 }

/**
 * A right hand, palm to the camera, in an unmirrored picture: fingers up, thumb to the picture's right.
 * `at` is the wrist. Palm height is `size`. `thumb` is where its tip is, from the wrist, in sizes.
 */
export function makeHand(o: { out?: Finger[]; thumb?: [number, number]; at?: [number, number]; size?: number; side?: HandFrame['side'] } = {}): HandFrame {
  const { out = [], thumb = [0.1, -0.7], at = [0.9, 0.7], size = 0.15, side = 'right' } = o
  const flip = side === 'right' ? 1 : -1
  const put = (x: number, y: number): Point => [at[0] + flip * x * size, at[1] + y * size, 0]
  const points: Point[] = Array.from({ length: 21 }, () => put(0, 0))
  const base: [number, number] = [0.35, -0.35]
  points[1] = put(0.2, -0.2)
  points[2] = put(...base)
  points[3] = put((base[0] + thumb[0]) / 2, (base[1] + thumb[1]) / 2)
  points[4] = put(...thumb)
  const across: Record<Finger, number> = { index: 0.3, middle: 0.1, ring: -0.1, little: -0.3 }
  for (const finger of Object.keys(BASES) as Finger[]) {
    const i = BASES[finger]
    const x = across[finger]
    const straight = out.includes(finger)
    points[i] = put(x, -1)
    points[i + 1] = put(x, -1.4)
    points[i + 2] = put(x, straight ? -1.7 : -1.1)
    points[i + 3] = put(x, straight ? -2 : -0.8)
  }
  return { side, points }
}

export const frame = (t: number, ...hands: HandFrame[]): Frame => ({ t, hands })

/** The same hand turned in the picture, about its wrist. */
export function turned(h: HandFrame, degrees: number): HandFrame {
  const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]
  const [wx, wy] = h.points[0]
  return { ...h, points: h.points.map(([x, y]): Point => [wx + (x - wx) * c - (y - wy) * s, wy + (x - wx) * s + (y - wy) * c, 0]) }
}

/** The same hand turned over: seen from its other side. */
export const flipped = (h: HandFrame): HandFrame => ({ ...h, points: h.points.map(([x, y]): Point => [2 * h.points[9][0] - x, y, 0]) })
