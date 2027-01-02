// The keyboard side of the signing and hand mouse shortcuts, with Electron and the keyboard hook stood in for.
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { Settings } from '@shared/types'

const CODES: Record<string, number> = { Meta: 1, Ctrl: 2, Alt: 3, Shift: 4, MetaRight: 5, K: 6, S: 7 }
const fake = vi.hoisted(() => ({ keys: new Map<string, () => void>(), allowed: true, hook: null as unknown }))

vi.mock('electron', () => ({
  globalShortcut: {
    register: (key: string, run: () => void) => {
      if (fake.keys.has(key)) return false
      // the real one throws for modifiers alone
      if (/^(Command|Control|Alt|Shift)(\+(Command|Control|Alt|Shift))*$/.test(key)) throw new Error('bad accelerator')
      fake.keys.set(key, run)
      return true
    },
    unregister: (key: string) => void fake.keys.delete(key),
    unregisterAll: () => fake.keys.clear(),
    isRegistered: (key: string) => fake.keys.has(key)
  },
  systemPreferences: { isTrustedAccessibilityClient: () => fake.allowed }
}))
vi.mock('../src/main/store', () => ({ binDir: () => '/tmp' }))
vi.mock('../src/main/paths', () => ({ resourcesBin: () => '/tmp' }))
vi.mock('../src/main/native', () => ({ uiohook: () => fake.hook }))

const pressed: string[] = []
const handlers = {
  onToggle: () => pressed.push('voice'),
  onPushStart: () => pressed.push('push start'),
  onPushEnd: () => pressed.push('push end'),
  onPushCancel: () => pressed.push('push cancel'),
  onHoldTap: () => pressed.push('tap'),
  onSilent: () => pressed.push('silent'),
  onSigning: () => pressed.push('signing'),
  onHands: () => pressed.push('hands')
}
const settings = (patch: { signing?: string; hands?: string; push?: string } = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  recordingMode: patch.push ? 'both' : 'toggle',
  pushToTalkKey: patch.push ?? 'option',
  toggleHotkey: 'Control+Shift+D',
  signing: { enabled: true, hotkey: patch.signing ?? 'Command+Control+Alt' },
  hands: { ...DEFAULT_SETTINGS.hands, hotkey: patch.hands ?? 'Control+Shift+H' }
})

let events = new EventEmitter()
let hotkeys: typeof import('../src/main/hotkeys')
const down = (...names: string[]) => names.forEach((n) => events.emit('keydown', { keycode: CODES[n] }))
const up = (...names: string[]) => names.forEach((n) => events.emit('keyup', { keycode: CODES[n] }))
const chord = () => (down('Meta', 'Ctrl', 'Alt'), up('Alt', 'Ctrl', 'Meta'))

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  events = new EventEmitter()
  fake.hook = { UiohookKey: CODES, uIOhook: Object.assign(events, { start: () => {}, stop: () => {} }) }
  fake.allowed = true
  fake.keys.clear()
  pressed.length = 0
  hotkeys = await import('../src/main/hotkeys')
})
afterEach(() => vi.useRealTimers())

describe('a shortcut of modifier keys alone', () => {
  it('toggles signing or hand mouse, whichever it is set for', () => {
    hotkeys.applyHotkeys(settings(), handlers)
    chord()
    expect(pressed).toEqual(['signing'])
    expect(hotkeys.signingShortcutOk()).toBe(true)
    hotkeys.applyHotkeys(settings({ signing: 'Control+Alt+S', hands: 'Command+Control+Alt' }), handlers)
    pressed.length = 0
    chord()
    expect(pressed).toEqual(['hands'])
    expect(hotkeys.handsShortcutOk()).toBe(true)
  })

  it('stays quiet for another shortcut on the same keys, or with a click', () => {
    hotkeys.applyHotkeys(settings(), handlers)
    down('Meta', 'Ctrl', 'Alt', 'K')
    up('K', 'Alt', 'Ctrl', 'Meta')
    down('Meta', 'Ctrl', 'Alt')
    events.emit('mousedown', {})
    up('Alt', 'Ctrl', 'Meta')
    expect(pressed).toEqual([])
  })

  it('is gone once signing is off or the shortcut changes', () => {
    hotkeys.applyHotkeys(settings(), handlers)
    hotkeys.applyHotkeys(settings({ signing: 'Control+Alt+S' }), handlers)
    chord()
    hotkeys.applyHotkeys({ ...settings(), signing: { enabled: false, hotkey: 'Command+Control+Alt' } }, handlers)
    chord()
    expect(pressed).toEqual([])
  })

  it('is reported as not working until macOS lets akouo watch the keyboard', () => {
    const platform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    try {
      fake.allowed = false
      const seen: boolean[] = []
      hotkeys.onHotkeyStatus((s) => seen.push(s.chordsOk))
      hotkeys.applyHotkeys(settings(), handlers)
      expect(hotkeys.signingShortcutOk()).toBe(false)
      expect(hotkeys.handsShortcutOk()).toBe(true) // an ordinary shortcut needs no permission
      fake.allowed = true
      vi.advanceTimersByTime(3000)
      expect(hotkeys.signingShortcutOk()).toBe(true)
      expect(seen.at(-1)).toBe(true)
      chord()
      expect(pressed).toEqual(['signing'])
    } finally {
      Object.defineProperty(process, 'platform', { value: platform })
    }
  })

  it('is reported as not working without the keyboard watcher', () => {
    fake.hook = null
    hotkeys.applyHotkeys(settings(), handlers)
    expect(hotkeys.signingShortcutOk()).toBe(false)
  })

  it('does not start hold-to-talk when its key is pressed as part of the shortcut', () => {
    for (const push of ['control', 'option', 'cmd']) {
      hotkeys.applyHotkeys(settings({ push }), handlers)
      for (const order of [['Meta', 'Ctrl', 'Alt'], ['Alt', 'Meta', 'Ctrl'], ['Ctrl', 'Alt', 'Meta']]) {
        pressed.length = 0
        down(...order)
        vi.advanceTimersByTime(2000)
        up(...order)
        expect(pressed, `${push} ${order}`).toEqual(['signing'])
      }
    }
  })

  it('leaves hold-to-talk alone on its own, and does not toggle after a long dictation', () => {
    hotkeys.applyHotkeys(settings({ push: 'control' }), handlers)
    down('Ctrl')
    vi.advanceTimersByTime(500)
    up('Ctrl')
    expect(pressed).toEqual(['push start', 'push end', 'tap'])
    pressed.length = 0
    down('Ctrl')
    vi.advanceTimersByTime(2000) // dictating: pressing more keys no longer cancels it
    down('Meta', 'Alt')
    up('Alt', 'Meta', 'Ctrl')
    expect(pressed).not.toContain('signing')
  })
})

describe('the hand mouse shortcut', () => {
  const run = (key: string) => fake.keys.get(key)?.()

  it('is registered whether hand mouse is on or off, and not when empty', () => {
    hotkeys.applyHotkeys(settings(), handlers)
    run('Control+Shift+H')
    expect(pressed).toEqual(['hands'])
    hotkeys.applyHotkeys(settings({ hands: '' }), handlers)
    expect(fake.keys.has('Control+Shift+H')).toBe(false)
    expect(hotkeys.handsShortcutOk()).toBe(true) // nothing to warn about
  })

  it('gives way to voice dictation and signing', () => {
    hotkeys.applyHotkeys(settings({ hands: 'Control+Shift+D' }), handlers)
    expect(hotkeys.handsShortcutOk()).toBe(false)
    run('Control+Shift+D')
    expect(pressed).toEqual(['voice'])
    hotkeys.applyHotkeys(settings({ signing: 'Control+Alt+S', hands: 'Control+Alt+S' }), handlers)
    expect(hotkeys.handsShortcutOk()).toBe(false)
    expect(hotkeys.signingShortcutOk()).toBe(false)
  })

  it('is reported when another app has it', () => {
    fake.keys.set('Control+Shift+H', () => {})
    hotkeys.applyHotkeys(settings(), handlers)
    expect(hotkeys.handsShortcutOk()).toBe(false)
  })
})
