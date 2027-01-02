// Changes to the library of taught signs, and the check on a signs file before it is used.
//
// Nothing here changes a library it is given: every edit returns a new one. The edits refuse
// whatever parseLibrary would refuse, so what is saved can always be opened again.
import type { Settings } from '../types'
import { FEATURES, STEPS } from './features'
import { tooClose } from './match'
import type { Example, Library, Sign } from './types'
import { modifierChord } from '../chord'

export const ALPHABET = 'abcdefghijklmnopqrstuvwxyz'
export const MOVING_LETTERS = ['j', 'z'] // made with a movement; every other letter is held still
export const MAX_SIGNS = 500
export const MAX_EXAMPLES = 12
export const TAUGHT_EXAMPLES = 3 // how many times a sign is signed to teach it, at least
export const MOST_TAUGHT_EXAMPLES = 5 // and at most
const MAX_TEXT = 200

const NOT_A_SIGNS_FILE = 'This isn’t an akouo signs file.'
const NEWER_VERSION = 'This signs file was made by a newer version of akouo.'
const DAMAGED = 'This signs file is damaged, so it can’t be opened.'
const TOO_MANY = `akouo can keep up to ${MAX_SIGNS} signs.`

/** Why a signs file can't be used. 'newer' and 'tooMany' files are fine, but not for this version. */
export class SignsFileError extends Error {
  constructor(
    readonly reason: 'notSigns' | 'newer' | 'tooMany' | 'damaged',
    message: string
  ) {
    super(message)
  }
}

/** The text as it is kept: trimmed, and lower case for a letter. */
function cleanText(text: unknown, kind: Sign['kind']): string {
  const trimmed = typeof text === 'string' ? text.trim() : ''
  if (!trimmed) throw new Error('A sign needs some text to type.')
  if (trimmed.length > MAX_TEXT) throw new Error(`A sign’s text can be up to ${MAX_TEXT} characters.`)
  if (kind === 'sign') return trimmed
  const letter = trimmed.toLowerCase()
  if (letter.length !== 1 || !ALPHABET.includes(letter)) throw new Error('A letter must be one letter from a to z.')
  return letter
}

/** A copy of one example, if it is STEPS rows of FEATURES numbers. */
function cleanExample(example: unknown): Example {
  const frames = (example as Partial<Example> | null)?.frames
  const whole =
    Array.isArray(frames) &&
    frames.length === STEPS &&
    frames.every((row) => Array.isArray(row) && row.length === FEATURES && row.every((n) => Number.isFinite(n)))
  if (!whole) throw new Error('A recording of a sign is damaged.')
  return { frames: frames.map((row) => [...row]) }
}

function newId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** Whether `other` is the one sign kept for the same letter as `sign`. */
function sameLetter(sign: Sign, other: Sign): boolean {
  return sign.kind === 'letter' && other.kind === 'letter' && sign.text === other.text
}

/** Puts `sign` where `old` was, or at the end, and drops any other sign for the same letter. */
function place(lib: Library, sign: Sign, old: Sign | undefined): Library {
  const signs = old ? lib.signs.map((s) => (s === old ? sign : s)) : [...lib.signs, sign]
  return { ...lib, signs: signs.filter((s) => s === sign || !sameLetter(sign, s)) }
}

export function upsertSign(
  lib: Library,
  input: { id?: string; text: string; kind: Sign['kind']; examples: Example[] },
  now: number
): Library {
  const text = cleanText(input.text, input.kind)
  const examples = input.examples.slice(-MAX_EXAMPLES).map(cleanExample)
  const old =
    lib.signs.find((s) => s.id === input.id) ??
    lib.signs.find((s) => input.kind === 'letter' && s.kind === 'letter' && s.text === text)
  if (!old && lib.signs.length >= MAX_SIGNS) throw new Error(TOO_MANY)
  const kept = old ?? { id: input.id || newId(), createdAt: now }
  return place(lib, { ...kept, text, kind: input.kind, examples }, old)
}

export function removeSign(lib: Library, id: string): Library {
  return { ...lib, signs: lib.signs.filter((s) => s.id !== id) }
}

export function renameSign(lib: Library, id: string, text: string): Library {
  const old = lib.signs.find((s) => s.id === id)
  if (!old) return lib
  return place(lib, { ...old, text: cleanText(text, old.kind) }, old)
}

/** Notes that a sign was just used. */
export function touch(lib: Library, id: string, now: number): Library {
  return { ...lib, signs: lib.signs.map((s) => (s.id === id ? { ...s, lastUsedAt: now } : s)) }
}

/** How many days ago a time was, by the calendar: 0 is today, whatever the hour. */
export function daysAgo(then: number, now: number): number {
  const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)
  return Math.max(0, Math.round((midnight(now) - midnight(then)) / 86_400_000)) // rounded, as clock changes make uneven days
}

export function lettersTaught(lib: Library): string[] {
  return lib.signs
    .filter((s) => s.kind === 'letter')
    .map((s) => s.text)
    .sort()
}

/** Whether this is a letter known by its hand shape alone, rather than by a movement. */
export function isHeldLetter({ kind, text }: Pick<Sign, 'kind' | 'text'>): boolean {
  return kind === 'letter' && !MOVING_LETTERS.includes(text)
}

/** The part of the library a segment is compared with: the held letters, or everything that moves. */
export function pool(lib: Library, held: boolean): Library {
  return { ...lib, signs: lib.signs.filter((s) => isHeldLetter(s) === held) }
}

/**
 * Whether newly recorded examples of `taught` are enough to save, and any sign they look too much
 * like, among those they will be compared with. Its `id` is the sign being taught again, if any.
 */
export function teachState(
  examples: Example[],
  lib: Library,
  taught: Pick<Sign, 'kind' | 'text'> & { id?: string }
): { enough: boolean; clash: Sign | null } {
  return { enough: examples.length >= TAUGHT_EXAMPLES, clash: tooClose(pool(lib, isHeldLetter(taught)), examples, taught.id) }
}

/**
 * The letters "Set up the alphabet" goes through: those not taught yet, so it never records over
 * one by accident. Once all are taught, it goes through every letter again.
 */
export function lettersToSetUp(lib: Library): string[] {
  const taught = lettersTaught(lib)
  const left = [...ALPHABET].filter((letter) => !taught.includes(letter))
  return left.length ? left : [...ALPHABET]
}

/** A copy of one sign from a file, holding only the fields akouo knows. */
function parseSign(value: unknown): Sign {
  const { id, text, kind, examples, createdAt, lastUsedAt } = (value ?? {}) as Record<string, unknown>
  const known =
    typeof id === 'string' &&
    id !== '' &&
    (kind === 'sign' || kind === 'letter') &&
    Array.isArray(examples) &&
    examples.length <= MAX_EXAMPLES &&
    Number.isFinite(createdAt) &&
    (lastUsedAt === undefined || Number.isFinite(lastUsedAt))
  if (!known) throw new Error(DAMAGED)
  const sign: Sign = {
    id,
    text: cleanText(text, kind),
    kind,
    examples: examples.map(cleanExample),
    createdAt: createdAt as number
  }
  if (lastUsedAt !== undefined) sign.lastUsedAt = lastUsedAt as number
  return sign
}

/** Reads a signs file. Throws a SignsFileError, with a message to show the person, if anything in it is wrong. */
export function parseLibrary(json: string): Library {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    throw new SignsFileError('notSigns', NOT_A_SIGNS_FILE)
  }
  const { version, signs } = (data ?? {}) as Record<string, unknown>
  if (typeof version === 'number' && version > 1) throw new SignsFileError('newer', NEWER_VERSION)
  if (version !== 1 || !Array.isArray(signs)) throw new SignsFileError('notSigns', NOT_A_SIGNS_FILE)
  if (signs.length > MAX_SIGNS) throw new SignsFileError('tooMany', TOO_MANY)

  let clean: Sign[]
  try {
    clean = signs.map(parseSign)
  } catch {
    throw new SignsFileError('damaged', DAMAGED) // one message for the whole file, whichever sign is wrong
  }
  if (new Set(clean.map((s) => s.id)).size !== clean.length) throw new SignsFileError('damaged', DAMAGED)
  return { version: 1, signs: clean }
}

/** A signs file's contents. Feature numbers are rounded to 3 decimals, which keeps the file small. */
export function serializeLibrary(lib: Library): string {
  const round = (n: number) => Math.round(n * 1000) / 1000
  const signs = lib.signs.map((s) => ({
    ...s,
    examples: s.examples.map((e) => ({ frames: e.frames.map((row) => row.map(round)) }))
  }))
  return JSON.stringify({ ...lib, signs })
}

type Shortcuts = Pick<Settings, 'toggleHotkey' | 'silent' | 'signing'> & { hands?: Pick<Settings['hands'], 'hotkey'> }

/** The same keys, however the modifiers are ordered. */
export const sameShortcut = (a: string, b: string): boolean => (modifierChord(a) ?? a) === (modifierChord(b) ?? b)

export type ShortcutUse = 'voice' | 'silent' | 'signing' | 'hands'

// Voice dictation has never refused silent dictation's keys.
const REFUSED: Record<ShortcutUse, ShortcutUse[]> = {
  voice: ['signing', 'hands'],
  silent: ['voice', 'signing', 'hands'],
  signing: ['voice', 'silent', 'hands'],
  hands: ['voice', 'silent', 'signing']
}

/** Whether a change to one shortcut is refused because another of akouo's has those keys. */
export function shortcutTaken(use: ShortcutUse, hotkey: string, s: Required<Shortcuts>, hasHandMouse = true): boolean {
  const keys = { voice: s.toggleHotkey, silent: s.silent.hotkey, signing: s.signing.hotkey, hands: hasHandMouse ? s.hands.hotkey : '' }
  return !!hotkey && REFUSED[use].some((other) => sameShortcut(hotkey, keys[other]))
}

/** Whether akouo already uses this shortcut for voice or silent dictation. */
export function usedForDictation(hotkey: string, { toggleHotkey, silent }: Pick<Shortcuts, 'toggleHotkey' | 'silent'>): boolean {
  return sameShortcut(hotkey, toggleHotkey) || sameShortcut(hotkey, silent.hotkey)
}

/** Whether the signing shortcut can be registered without taking over another of akouo's. */
export function signingShortcutUsable({ signing, ...others }: Shortcuts): boolean {
  return signing.enabled && !!signing.hotkey && !usedForDictation(signing.hotkey, others)
}

/** The same for the hand mouse shortcut, which works whether hand mouse is on or off. It gives way to signing's. */
export function handsShortcutUsable({ signing, hands, ...others }: Shortcuts): boolean {
  const hotkey = hands?.hotkey
  return !!hotkey && !usedForDictation(hotkey, others) && !sameShortcut(hotkey, signing.hotkey)
}
