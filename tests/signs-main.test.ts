// The signs file and the signing shortcut in the main process, with Electron stood in for.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { FEATURES, STEPS } from '@shared/signs/features'
import { MAX_EXAMPLES, MAX_SIGNS } from '@shared/signs/library'
import type { Library } from '@shared/signs/types'
import type { Settings } from '@shared/types'

const fake = vi.hoisted(() => ({
  dir: '',
  pick: '', // the file chosen in the open or save window; '' means the window was closed
  keys: new Map<string, () => void>(),
  refused: new Set<string>(), // shortcuts another app is holding
  unreadable: '', // a file that can't be read just now
  unrenamable: '' // a file that can't be renamed just now
}))

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const busy = () => Object.assign(new Error('busy'), { code: 'EBUSY' })
  return {
    ...fs,
    readFileSync: (path: string, options: BufferEncoding) => {
      if (path === fake.unreadable) throw busy()
      return fs.readFileSync(path, options)
    },
    renameSync: (from: string, to: string) => {
      if (from === fake.unrenamable) throw busy()
      fs.renameSync(from, to)
    }
  }
})

vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: async () => ({ canceled: !fake.pick, filePaths: fake.pick ? [fake.pick] : [] }),
    showSaveDialog: async () => ({ canceled: !fake.pick, filePath: fake.pick })
  },
  globalShortcut: {
    register: (key: string, run: () => void) => {
      if (fake.keys.has(key) || fake.refused.has(key)) return false
      fake.keys.set(key, run)
      return true
    },
    unregister: (key: string) => void fake.keys.delete(key),
    unregisterAll: () => fake.keys.clear(),
    isRegistered: (key: string) => fake.keys.has(key)
  },
  systemPreferences: { isTrustedAccessibilityClient: () => true }
}))
vi.mock('../src/main/store', () => ({ dataDir: () => fake.dir, binDir: () => fake.dir }))
vi.mock('../src/main/native', () => ({ uiohook: () => null }))
vi.mock('../src/main/paths', () => ({ resourcesBin: () => fake.dir }))

const { exportSigns, importSigns, loadSigns, MAX_IMPORT_MB, saveSigns, saveSignsFromApp, saveTraceFromApp, signsBlocked, signsForApp } = await import('../src/main/signs')
const { applyHotkeys, signingShortcutOk, silentShortcutOk } = await import('../src/main/hotkeys')

const library = (text: string, fill = 0.123456789): Library => ({
  version: 1,
  signs: [
    {
      id: text,
      text,
      kind: 'sign',
      examples: [{ frames: Array.from({ length: STEPS }, () => Array<number>(FEATURES).fill(fill)) }],
      createdAt: 1767225600123
    }
  ]
})
const empty: Library = { version: 1, signs: [] }
const file = (name: string) => join(fake.dir, name)
const BLOCKED = 'akouo can’t open your signs file, so it hasn’t changed it. Close anything that may be using it and restart akouo.'
const warnings = () => vi.spyOn(console, 'warn').mockImplementation(() => {})

beforeEach(() => {
  fake.dir = mkdtempSync(join(tmpdir(), 'akouo-signs-'))
  fake.pick = ''
  fake.keys.clear()
  fake.refused.clear()
  fake.unreadable = ''
  fake.unrenamable = ''
  signsForApp() // finding no file clears anything left over from the test before
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(fake.dir, { recursive: true, force: true })
})

describe('the signs file', () => {
  it('is empty before anything is taught', () => {
    expect(loadSigns()).toEqual(empty)
    expect(readdirSync(fake.dir)).toEqual([])
  })

  it('keeps what is saved, with numbers rounded to 3 decimals', () => {
    saveSigns(library('hello'))
    expect(loadSigns()).toEqual(library('hello', 0.123))
    expect(readdirSync(fake.dir)).toEqual(['signs.json'])
  })

  it('sets a damaged file aside and never writes over an earlier one', () => {
    const warn = warnings()
    writeFileSync(file('signs.json'), 'first')
    expect(loadSigns()).toEqual(empty)
    expect(existsSync(file('signs.json'))).toBe(false)
    writeFileSync(file('signs.json'), 'second')
    expect(loadSigns()).toEqual(empty)
    expect(readFileSync(file('signs.broken.json'), 'utf8')).toBe('first')
    const others = readdirSync(fake.dir).filter((f) => f !== 'signs.broken.json')
    expect(others).toHaveLength(1)
    expect(readFileSync(file(others[0]), 'utf8')).toBe('second')
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('is exported to the chosen file, or not at all', async () => {
    saveSigns(library('hello'))
    expect(await exportSigns()).toBe(null)
    fake.pick = file('copy.json')
    expect(await exportSigns()).toBe(fake.pick)
    expect(JSON.parse(readFileSync(fake.pick, 'utf8'))).toEqual(library('hello', 0.123))
  })

  it('is replaced by a good imported file', async () => {
    saveSigns(library('old'))
    fake.pick = file('other.json')
    writeFileSync(fake.pick, JSON.stringify(library('new', 0.5)))
    expect(await importSigns()).toEqual({ ok: true, library: library('new', 0.5) })
    expect(loadSigns()).toEqual(library('new', 0.5))
  })

  it('stays as it was when the imported file is wrong, too big or not chosen', async () => {
    saveSigns(library('old'))
    expect(await importSigns()).toEqual({ ok: false, message: '' })

    fake.pick = file('other.json')
    writeFileSync(fake.pick, '{"version":2,"signs":[]}')
    expect(await importSigns()).toEqual({ ok: false, message: 'This signs file was made by a newer version of akouo.' })

    truncateSync(fake.pick, 150 * 1024 * 1024 + 1)
    expect(await importSigns()).toEqual({ ok: false, message: 'That file is too big. A signs file can be up to 150 MB.' })

    fake.pick = file('missing.json')
    expect(await importSigns()).toEqual({ ok: false, message: 'akouo couldn’t read that file.' })
    expect(loadSigns()).toEqual(library('old', 0.123))
  })

  it('can import the fullest library akouo can save', () => {
    // at most 8 characters for each number, comma included
    expect(MAX_SIGNS * MAX_EXAMPLES * STEPS * FEATURES * 8).toBeLessThan(MAX_IMPORT_MB * 1024 * 1024)
  })

  it('saves what a window sends only if it is a good library', () => {
    expect(saveSignsFromApp(library('hello'))).toEqual({ ok: true })
    expect(saveSignsFromApp({ version: 1, signs: [{ id: 'x' }] })).toEqual({
      ok: false,
      message: 'This signs file is damaged, so it can’t be opened.'
    })
    expect(saveSignsFromApp(undefined)).toMatchObject({ ok: false })
    expect(loadSigns()).toEqual(library('hello', 0.123))
  })

  it('writes a trace of hand points, if it is a list of up to 2000 frames', () => {
    const frames = Array.from({ length: 2000 }, (_, t) => ({ t, hands: [] }))
    const path = saveTraceFromApp(frames)
    expect(path.startsWith(join(fake.dir, 'sign-traces'))).toBe(true)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(frames)
    const refused = 'A recording for testing can hold up to 2000 frames.'
    expect(() => saveTraceFromApp([...frames, frames[0]])).toThrow(refused)
    expect(() => saveTraceFromApp({ length: 1 })).toThrow(refused)
    expect(readdirSync(file('sign-traces'))).toHaveLength(1)
  })
})

describe('a signs file that can’t be opened', () => {
  const good = () => JSON.stringify(library('mine', 0.5))
  const chooseOther = () => {
    fake.pick = file('other.json')
    writeFileSync(fake.pick, JSON.stringify(library('other')))
  }
  const expectNothingWritten = async () => {
    expect(() => saveSigns(library('new'))).toThrow(BLOCKED)
    expect(saveSignsFromApp(library('new'))).toEqual({ ok: false, message: BLOCKED })
    chooseOther()
    expect(await importSigns()).toEqual({ ok: false, message: BLOCKED })
  }

  it('is left in place when it can’t be read, and works again once it can', async () => {
    const warn = warnings()
    writeFileSync(file('signs.json'), good())
    fake.unreadable = file('signs.json')
    expect(loadSigns()).toEqual(empty)
    await expectNothingWritten()
    fake.pick = file('backup.json')
    await expect(exportSigns()).rejects.toThrow(BLOCKED)
    expect(existsSync(fake.pick)).toBe(false)
    expect(existsSync(file('signs.broken.json'))).toBe(false)
    expect(warn).toHaveBeenCalled()

    fake.unreadable = ''
    expect(readFileSync(file('signs.json'), 'utf8')).toBe(good())
    expect(loadSigns()).toEqual(library('mine', 0.5))
    saveSigns(library('new', 0.5))
    expect(loadSigns()).toEqual(library('new', 0.5))
  })

  it('is not written over when a damaged one can’t be renamed', async () => {
    const warn = warnings()
    writeFileSync(file('signs.json'), 'damaged')
    fake.unrenamable = file('signs.json')
    expect(loadSigns()).toEqual(empty)
    await expectNothingWritten()
    expect(readFileSync(file('signs.json'), 'utf8')).toBe('damaged')
    expect(warn).toHaveBeenCalled()

    fake.unrenamable = ''
    expect(loadSigns()).toEqual(empty)
    expect(readFileSync(file('signs.broken.json'), 'utf8')).toBe('damaged')
    saveSigns(library('new', 0.5))
    expect(loadSigns()).toEqual(library('new', 0.5))
  })

  it('is left alone when it is from a newer akouo or holds too many signs', async () => {
    warnings()
    const tooMany = JSON.stringify({ version: 1, signs: Array.from({ length: MAX_SIGNS + 1 }, (_, i) => ({ ...empty, id: `${i}` })) })
    for (const [json, message] of [
      ['{"version":2,"signs":[],"new":true}', 'Your signs were saved by a newer version of akouo. Update akouo to use them; they have not been changed.'],
      [tooMany, 'Your signs file holds more than 500 signs, which this version of akouo can’t open. It has not been changed.']
    ]) {
      writeFileSync(file('signs.json'), json)
      expect(signsForApp()).toEqual({ library: empty, problem: message })
      expect(signsForApp().problem).toBe(message) // for as long as it is so
      expect(signsBlocked()).toBe(message)
      expect(() => saveSigns(library('new'))).toThrow(message)
      expect(saveSignsFromApp(library('new'))).toEqual({ ok: false, message })
      chooseOther()
      expect(await importSigns()).toEqual({ ok: false, message })
      await expect(exportSigns()).rejects.toThrow(message)
      expect(readFileSync(file('signs.json'), 'utf8')).toBe(json)
      expect(readdirSync(fake.dir).sort()).toEqual(['other.json', 'signs.json'])
    }
    writeFileSync(file('signs.json'), good())
    expect(signsForApp()).toEqual({ library: library('mine', 0.5) })
    expect(signsBlocked()).toBe('')
  })

  it('tells a window why, and says once that a damaged one was set aside', () => {
    warnings()
    writeFileSync(file('signs.json'), good())
    fake.unreadable = file('signs.json')
    expect(signsForApp()).toEqual({ library: empty, problem: BLOCKED })
    fake.unreadable = ''
    expect(signsForApp()).toEqual({ library: library('mine', 0.5) })

    writeFileSync(file('signs.json'), 'damaged')
    loadSigns() // signing was started first, so no window was there to be told
    expect(signsBlocked()).toBe('')
    expect(signsForApp()).toEqual({
      library: empty,
      problem: 'akouo couldn’t read your signs file, so it kept it as signs.broken.json and started a new one.'
    })
    expect(signsForApp()).toEqual({ library: empty })
  })

  it('is looked at before the very first save', async () => {
    const warn = warnings()
    writeFileSync(file('signs.json'), good())
    fake.unreadable = file('signs.json')
    vi.resetModules()
    const fresh = await import('../src/main/signs')
    expect(() => fresh.saveSigns(library('new'))).toThrow(BLOCKED)
    fake.unreadable = ''
    expect(readFileSync(file('signs.json'), 'utf8')).toBe(good())
    expect(warn).toHaveBeenCalled()
  })
})

describe('the signing shortcut', () => {
  // the shortcuts note what they do in the log
  beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => {}))

  const pressed: string[] = []
  const handlers = {
    onToggle: () => pressed.push('voice'),
    onPushStart: () => {},
    onPushEnd: () => {},
    onPushCancel: () => {},
    onHoldTap: () => {},
    onSilent: () => pressed.push('silent'),
    onSigning: () => pressed.push('signing'),
    onHands: () => pressed.push('hands')
  }
  const settings = (hotkey: string, enabled = true): Settings => ({
    ...DEFAULT_SETTINGS,
    recordingMode: 'toggle',
    toggleHotkey: 'Control+Shift+D',
    silent: { ...DEFAULT_SETTINGS.silent, hotkey: 'Control+Shift+L' },
    signing: { enabled, hotkey },
    hands: { ...DEFAULT_SETTINGS.hands, hotkey: '' }
  })
  const press = () => {
    pressed.length = 0
    for (const run of fake.keys.values()) run()
    return [...pressed].sort()
  }

  it('is registered only while signing is on', () => {
    applyHotkeys(settings('Control+Alt+S'), handlers)
    expect(press()).toEqual(['signing', 'silent', 'voice'])
    expect(signingShortcutOk()).toBe(true)
    applyHotkeys(settings('Control+Alt+S', false), handlers)
    expect(press()).toEqual(['silent', 'voice'])
    expect(signingShortcutOk()).toBe(true) // nothing to warn about
  })

  it('leaves the voice and silent shortcuts alone when it clashes or is refused', () => {
    const warn = warnings()
    fake.refused.add('Control+Alt+S')
    for (const hotkey of ['Control+Shift+D', 'Control+Shift+L', '', 'Control+Alt+S']) {
      applyHotkeys(settings(hotkey), handlers)
      expect(press()).toEqual(['silent', 'voice'])
      expect(signingShortcutOk()).toBe(false)
      expect(silentShortcutOk()).toBe(true)
    }
    expect(warn).toHaveBeenCalledTimes(1) // only the one the system refused
    expect(warn).toHaveBeenCalledWith('[hotkeys] could not register signing shortcut', 'Control+Alt+S')
  })

  it('gives up its keys when voice or silent dictation takes them over', () => {
    applyHotkeys(settings('Control+Alt+S'), handlers)
    applyHotkeys({ ...settings('Control+Alt+S'), toggleHotkey: 'Control+Alt+S' }, handlers)
    expect(press()).toEqual(['silent', 'voice'])
    const silent = { ...DEFAULT_SETTINGS.silent, hotkey: 'Control+Alt+S' }
    applyHotkeys(settings('Control+Alt+S'), handlers)
    applyHotkeys({ ...settings('Control+Alt+S'), silent }, handlers)
    expect(press()).toEqual(['silent', 'voice'])
    expect(silentShortcutOk()).toBe(true)
  })
})
