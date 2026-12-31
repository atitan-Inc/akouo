// The file of taught signs, kept in akouo's data folder on this computer. It holds hand-point
// numbers only, never pictures or video.
import { dialog } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseLibrary, serializeLibrary } from '@shared/signs/library'
import type { Frame, Library } from '@shared/signs/types'
import { dataDir } from './store'

// Big enough for the fullest library akouo can save (MAX_SIGNS signs, MAX_EXAMPLES recordings each).
export const MAX_IMPORT_MB = 150
const MAX_TRACE_FRAMES = 2000
const BLOCKED = 'akouo can’t open your signs file, so it hasn’t changed it. Close anything that may be using it and restart akouo.'
const NOT_SAVED = 'akouo couldn’t save the signs.'

export type SaveResult = { ok: true } | { ok: false; message: string }

const signsFile = () => join(dataDir(), 'signs.json')

function writeSigns(file: string, lib: Library): void {
  const tmp = file + '.tmp'
  writeFileSync(tmp, serializeLibrary(lib))
  renameSync(tmp, file) // atomic replace, so a crash never leaves a half-written file
}

// True while there is a signs file akouo couldn't read or move out of the way. Nothing is
// written then, so that file can't be lost.
let blocked = false
let looked = false // whether loadSigns has run yet

// A damaged file is renamed, so the next save doesn't write over it. False if it couldn't be.
function setAside(file: string): boolean {
  const name = join(dataDir(), 'signs.broken.json')
  const free = existsSync(name) ? join(dataDir(), `signs.broken-${Date.now()}.json`) : name
  try {
    renameSync(file, free)
    console.warn('[signs] the signs file is damaged; kept it as', free)
    return true
  } catch (e) {
    console.warn('[signs] could not set the damaged signs file aside:', e)
    return false
  }
}

export function loadSigns(): Library {
  const empty: Library = { version: 1, signs: [] }
  const file = signsFile()
  looked = true
  let json: string
  try {
    json = readFileSync(file, 'utf8')
  } catch (e) {
    blocked = (e as NodeJS.ErrnoException).code !== 'ENOENT' // no file yet is fine
    if (blocked) console.warn('[signs] could not read the signs file:', e)
    return empty
  }
  try {
    const lib = parseLibrary(json)
    blocked = false
    return lib
  } catch {
    blocked = !setAside(file)
    return empty
  }
}

export function saveSigns(lib: Library): void {
  if (!looked) loadSigns() // never write over a file akouo hasn't looked at
  if (blocked) throw new Error(BLOCKED)
  writeSigns(signsFile(), lib)
}

/** A save asked for by a window: the library is checked first, and a refusal comes back as a message. */
export function saveSignsFromApp(payload: unknown): SaveResult {
  let library: Library
  try {
    library = parseLibrary(JSON.stringify(payload))
  } catch (e) {
    return { ok: false, message: (e as Error).message }
  }
  try {
    saveSigns(library)
  } catch (e) {
    console.warn('[signs] could not save:', e)
    return { ok: false, message: blocked ? BLOCKED : NOT_SAVED }
  }
  return { ok: true }
}

/** Saves a copy where the person chooses. Returns its path, or null if they closed the window. */
export async function exportSigns(): Promise<string | null> {
  const pick = await dialog.showSaveDialog({
    defaultPath: 'akouo-signs.json',
    filters: [{ name: 'JSON', extensions: ['json'] }]
  })
  if (pick.canceled || !pick.filePath) return null
  const library = loadSigns()
  if (blocked) throw new Error(BLOCKED) // an empty copy could replace a good backup
  writeSigns(pick.filePath, library)
  return pick.filePath
}

/** Replaces the library with a chosen file. The message is empty if no file was chosen. */
export async function importSigns(): Promise<{ ok: true; library: Library } | { ok: false; message: string }> {
  const pick = await dialog.showOpenDialog({
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile']
  })
  const file = pick.filePaths[0]
  if (pick.canceled || !file) return { ok: false, message: '' }

  let json: string
  try {
    if (statSync(file).size > MAX_IMPORT_MB * 1024 * 1024)
      return { ok: false, message: `That file is too big. A signs file can be up to ${MAX_IMPORT_MB} MB.` }
    json = readFileSync(file, 'utf8')
  } catch {
    return { ok: false, message: 'akouo couldn’t read that file.' }
  }

  let library: Library
  try {
    library = parseLibrary(json)
  } catch (e) {
    return { ok: false, message: (e as Error).message }
  }

  try {
    loadSigns() // sets a damaged file aside first, so it isn't written over
    saveSigns(library)
  } catch (e) {
    console.warn('[signs] could not save the imported signs:', e)
    return { ok: false, message: blocked ? BLOCKED : NOT_SAVED }
  }
  return { ok: true, library }
}

/** A recording for testing asked for by a window: refused unless it is a list of a sensible length. */
export function saveTraceFromApp(frames: unknown): string {
  if (!Array.isArray(frames) || frames.length > MAX_TRACE_FRAMES)
    throw new Error(`A recording for testing can hold up to ${MAX_TRACE_FRAMES} frames.`)
  return saveTrace(frames as Frame[])
}

/** For development: keeps a recording of hand points to test against. */
export function saveTrace(frames: Frame[]): string {
  const dir = join(dataDir(), 'sign-traces')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${Date.now()}.json`)
  writeFileSync(file, JSON.stringify(frames))
  return file
}
