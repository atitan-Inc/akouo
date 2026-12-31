// The signs file and the signing shortcut in the main process, with Electron stood in for.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { FEATURES, STEPS } from '@shared/signs/features'
import type { Library } from '@shared/signs/types'
import type { Settings } from '@shared/types'

const fake = vi.hoisted(() => ({
  dir: '',
  pick: '', // the file chosen in the open or save window; '' means the window was closed
  keys: new Map<string, () => void>(),
  refused: new Set<string>() // shortcuts another app is holding
}))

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

const { exportSigns, importSigns, loadSigns, saveSigns, saveTrace } = await import('../src/main/signs')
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

beforeEach(() => {
  fake.dir = mkdtempSync(join(tmpdir(), 'akouo-signs-'))
  fake.pick = ''
  fake.keys.clear()
  fake.refused.clear()
})
afterEach(() => rmSync(fake.dir, { recursive: true, force: true }))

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
    writeFileSync(file('signs.json'), 'first')
    expect(loadSigns()).toEqual(empty)
    expect(existsSync(file('signs.json'))).toBe(false)
    writeFileSync(file('signs.json'), 'second')
    expect(loadSigns()).toEqual(empty)
    expect(readFileSync(file('signs.broken.json'), 'utf8')).toBe('first')
    const others = readdirSync(fake.dir).filter((f) => f !== 'signs.broken.json')
    expect(others).toHaveLength(1)
    expect(readFileSync(file(others[0]), 'utf8')).toBe('second')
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

    truncateSync(fake.pick, 50 * 1024 * 1024 + 1)
    expect(await importSigns()).toEqual({ ok: false, message: 'That file is too big. A signs file can be up to 50 MB.' })

    fake.pick = file('missing.json')
    expect(await importSigns()).toEqual({ ok: false, message: 'akouo couldn’t read that file.' })
    expect(loadSigns()).toEqual(library('old', 0.123))
  })

  it('writes a trace of hand points', () => {
    const frames = [{ t: 0, hands: [] }]
    const path = saveTrace(frames)
    expect(path.startsWith(join(fake.dir, 'sign-traces'))).toBe(true)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(frames)
  })
})

describe('the signing shortcut', () => {
  const pressed: string[] = []
  const handlers = {
    onToggle: () => pressed.push('voice'),
    onPushStart: () => {},
    onPushEnd: () => {},
    onPushCancel: () => {},
    onHoldTap: () => {},
    onSilent: () => pressed.push('silent'),
    onSigning: () => pressed.push('signing')
  }
  const settings = (hotkey: string, enabled = true): Settings => ({
    ...DEFAULT_SETTINGS,
    recordingMode: 'toggle',
    toggleHotkey: 'Control+Shift+D',
    silent: { ...DEFAULT_SETTINGS.silent, hotkey: 'Control+Shift+L' },
    signing: { enabled, hotkey }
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
    fake.refused.add('Control+Alt+S')
    for (const hotkey of ['Control+Shift+D', 'Control+Shift+L', '', 'Control+Alt+S']) {
      applyHotkeys(settings(hotkey), handlers)
      expect(press()).toEqual(['silent', 'voice'])
      expect(signingShortcutOk()).toBe(false)
      expect(silentShortcutOk()).toBe(true)
    }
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
