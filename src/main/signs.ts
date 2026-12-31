// The file of taught signs, kept in akouo's data folder on this computer. It holds hand-point
// numbers only, never pictures or video.
import { dialog } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseLibrary, serializeLibrary } from '@shared/signs/library'
import type { Frame, Library } from '@shared/signs/types'
import { dataDir } from './store'

const MAX_IMPORT_MB = 50

const signsFile = () => join(dataDir(), 'signs.json')

function writeSigns(file: string, lib: Library): void {
  const tmp = file + '.tmp'
  writeFileSync(tmp, serializeLibrary(lib))
  renameSync(tmp, file) // atomic replace, so a crash never leaves a half-written file
}

// A file akouo can't open is renamed, so the next save doesn't write over it.
function setAside(file: string): void {
  const name = join(dataDir(), 'signs.broken.json')
  const free = existsSync(name) ? join(dataDir(), `signs.broken-${Date.now()}.json`) : name
  try {
    renameSync(file, free)
    console.warn('[signs] could not open the signs file; kept it as', free)
  } catch (e) {
    console.warn('[signs] could not set the damaged signs file aside:', e)
  }
}

export function loadSigns(): Library {
  const file = signsFile()
  if (existsSync(file)) {
    try {
      return parseLibrary(readFileSync(file, 'utf8'))
    } catch {
      setAside(file)
    }
  }
  return { version: 1, signs: [] }
}

export function saveSigns(lib: Library): void {
  writeSigns(signsFile(), lib)
}

/** Saves a copy where the person chooses. Returns its path, or null if they closed the window. */
export async function exportSigns(): Promise<string | null> {
  const pick = await dialog.showSaveDialog({
    defaultPath: 'akouo-signs.json',
    filters: [{ name: 'JSON', extensions: ['json'] }]
  })
  if (pick.canceled || !pick.filePath) return null
  writeSigns(pick.filePath, loadSigns())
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
  } catch {
    return { ok: false, message: 'akouo couldn’t save the signs.' }
  }
  return { ok: true, library }
}

/** For development: keeps a recording of hand points to test against. */
export function saveTrace(frames: Frame[]): string {
  const dir = join(dataDir(), 'sign-traces')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${Date.now()}.json`)
  writeFileSync(file, JSON.stringify(frames))
  return file
}
