// Fingerspelling as people do it: every letter is taught the way the alphabet setup asks (raise the
// hand, hold, lower it), then words are spelled with the hand kept up. All examples come from
// ExampleCapture, the same as in the app.
import { describe, expect, it } from 'vitest'
import { upsertSign } from '@shared/signs/library'
import type { Example, Frame, Library, Point, Sign } from '@shared/signs/types'
import { ExampleCapture, SignStream } from '../src/renderer/src/signs/reader'
import { away, hold, inTurn, jitter, morph, move, place, shape } from './signs/synth'

type Taught = Pick<Sign, 'kind' | 'text'>

const JITTER = 0.001
const UP: [number, number] = [0.5, 0.5]
const LOW: [number, number] = [0.5, 0.8] // 3 palms below
const SEEDS: Record<string, number> = { k: 11, a: 12, t: 13, e: 14, i: 15, x: 30 }
const hand = (name: string) => shape(SEEDS[name])
const at = (points: Point[]) => place(points, ...UP)

/** The hand comes up into a letter, holds it, and goes down again. */
const raiseHoldLower = (points: Point[], raise = LOW) =>
  inTurn(move(points, raise, UP, 400), hold(at(points), 600), move(points, UP, LOW, 400), away(400))

function capture(what: Taught, films: Frame[][]): Example[] {
  const taking = new ExampleCapture()
  return inTurn(...films).flatMap((f) => taking.push(f, what) ?? [])
}

function teach(lib: Library, what: Taught, once: Frame[]): Library {
  const examples = capture(what, [1, 2, 3].map((n) => jitter(once, JITTER, n)))
  expect(examples).toHaveLength(3)
  return upsertSign(lib, { ...what, examples }, 1)
}

const empty: Library = { version: 1, signs: [] }
const letter = (text: string): Taught => ({ kind: 'letter', text })
const kate = [...'kate'].reduce((lib, l) => teach(lib, letter(l), raiseHoldLower(hand(l))), empty)

/** Spells with the hand up the whole time: it only changes shape between letters. */
function spell(word: string, { stay = 500, between = [] as Frame[][] } = {}): Frame[] {
  const shapes = [...word].map((l) => at(hand(l)))
  const films = shapes.flatMap((points, i) => [...(i ? [morph(shapes[i - 1], points, 200)] : []), hold(points, stay), ...between])
  return inTurn(move(hand(word[0]), LOW, UP, 400), ...films, move(hand(word[word.length - 1]), UP, LOW, 400), away(400))
}

function read(lib: Library, feed: Frame[]) {
  const stream = new SignStream(lib)
  const events = jitter(feed, JITTER, 99).map((f) => stream.push(f))
  return { text: stream.text(), unsure: events.filter((e) => e.unsure).length }
}

describe('spelling with letters taught as raise, hold, lower', () => {
  it('a word spelled without lowering the hand comes out whole', () => {
    expect(read(kate, spell('kate'))).toEqual({ text: 'Kate', unsure: 0 })
  })

  it('a short pause between letters changes nothing', () => {
    expect(read(kate, spell('kate', { stay: 800 }))).toEqual({ text: 'Kate', unsure: 0 })
  })

  it('the hand relaxing for a moment between letters changes nothing', () => {
    const relaxed = hold(at(hand('x')), 300)
    expect(read(kate, spell('kate', { between: [relaxed] }))).toEqual({ text: 'Kate', unsure: 0 })
  })

  it('how far the hand was raised makes no difference', () => {
    for (const low of [0.75, 0.95]) {
      const once = raiseHoldLower(hand('t'), [0.4, low])
      expect(read(kate, once)).toEqual({ text: 'T', unsure: 0 })
    }
  })

  it('an untaught handshape held in a word types nothing and is unsure', () => {
    expect(read(kate, spell('kaxte'))).toEqual({ text: 'Kate', unsure: 1 })
  })

  it('lowering the hand slowly in the same shape does not type the letter again', () => {
    const feed = inTurn(move(hand('k'), LOW, UP, 400), hold(at(hand('k')), 600), move(hand('k'), UP, LOW, 1200), away(400))
    expect(read(kate, feed)).toEqual({ text: 'K', unsure: 0 })
  })

  it('a hand passing through in a letter’s shape is not that letter, live or when teaching', () => {
    const passing = inTurn(move(hand('k'), [0.2, 0.8], [0.8, 0.3], 900), away(400))
    expect(read(kate, passing)).toEqual({ text: '', unsure: 1 })
    expect(capture(letter('k'), [passing])).toEqual([])
  })
})

describe('movements beside held letters', () => {
  it('a sign that ends in a letter’s handshape is typed as the sign', () => {
    const signed = inTurn(move(hand('a'), [0.2, 0.7], UP, 700), hold(at(hand('a')), 600), away(400))
    const lib = teach(kate, { kind: 'sign', text: 'hello' }, signed)
    expect(read(lib, signed).text).toBe('hello')
    expect(read(lib, spell('kate')).text).toBe('Kate') // and the letter still works
  })

  // the shape of I, drawn down and to the side
  const drawJ = inTurn(move(hand('i'), LOW, UP, 400), move(hand('i'), UP, [0.35, 0.75], 500), hold(place(hand('i'), 0.35, 0.75), 600), away(400))

  it('J is known by its movement, not by holding the shape it starts from', () => {
    const lib = teach(kate, letter('j'), drawJ)
    expect(read(lib, drawJ).text).toBe('J')
    expect(read(lib, raiseHoldLower(hand('i')))).toEqual({ text: '', unsure: 1 })
    expect(read(lib, inTurn(hold(at(hand('i')), 600), away(400)))).toEqual({ text: '', unsure: 1 })
  })

  it('I and J can both be taught', () => {
    const lib = teach(teach(kate, letter('j'), drawJ), letter('i'), raiseHoldLower(hand('i')))
    expect(read(lib, drawJ).text).toBe('J')
    expect(read(lib, raiseHoldLower(hand('i'))).text).toBe('I')
    expect(read(lib, spell('kit')).text).toBe('Kit')
  })
})
