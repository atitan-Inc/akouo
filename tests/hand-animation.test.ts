import { describe, expect, it } from 'vitest'
import { POSES, joints } from '../site/assets/hand.js'
import { palmFacing } from '../src/shared/hands/geometry'
import { checks } from '../src/shared/hands/guide'
import { SHAPES } from '../src/shared/hands/shapes'
import type { HandFrame, Point } from '../src/shared/signs/types'

// The drawing is a mirror picture with y up. The camera's is not mirrored, and has y down.
const seen = (shape: (typeof SHAPES)[number]): HandFrame => ({ side: 'right', points: joints(POSES[shape]).map(([x, y]): Point => [0.9 - x * 0.15, 0.7 - y * 0.15, 0]) })

describe('the animated hand', () => {
  it.each(SHAPES)('shows %s the way training asks for it', (shape) => {
    expect(checks(shape, seen(shape)).filter((c) => !c.ok).map((c) => c.id)).toEqual([])
  })
  it('shows the palm', () => expect(palmFacing(seen('palm'))).toBe(true))
})
