import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, defaultShortcuts, withDefaults } from '@shared/defaults'
import { pressHandsShortcut } from '@shared/hands/shortcut'
import { handsShortcutUsable, shortcutTaken, signingShortcutUsable } from '@shared/signs/library'

const OLD = 'Control+Alt+S'

describe('the shortcuts akouo starts with', () => {
  it('depends on the computer', () => {
    expect(defaultShortcuts('darwin')).toEqual({ signing: 'Command+Control+Alt', hands: 'Command+Shift+;' })
    expect(defaultShortcuts('win32')).toEqual({ signing: OLD, hands: 'Control+Shift+;' })
    expect(defaultShortcuts('linux')).toEqual({ signing: OLD, hands: 'Control+Shift+;' })
    const mac = withDefaults({}, 'darwin')
    expect([mac.signing.hotkey, mac.hands.hotkey]).toEqual(['Command+Control+Alt', 'Command+Shift+;'])
    expect(withDefaults({}, 'win32').hands.hotkey).toBe('Control+Shift+;')
  })

  it('moves a Mac on the old signing shortcut to the new one, and keeps any other', () => {
    const saved = (hotkey: string) => ({ signing: { enabled: true, hotkey } })
    expect(withDefaults(saved(OLD), 'darwin').signing).toEqual({ enabled: true, hotkey: 'Command+Control+Alt' })
    expect(withDefaults(saved(OLD), 'win32').signing.hotkey).toBe(OLD)
    expect(withDefaults(saved('Control+Shift+K'), 'darwin').signing.hotkey).toBe('Control+Shift+K')
  })

  it('moves it only once, so the old shortcut can be chosen again', () => {
    const upgraded = withDefaults({ signing: { enabled: true, hotkey: OLD } }, 'darwin')
    const chosen = withDefaults({ ...upgraded, signing: { enabled: true, hotkey: OLD } }, 'darwin')
    expect(chosen.signing.hotkey).toBe(OLD)
  })

  it('keeps a hand mouse shortcut that was changed or removed', () => {
    for (const hotkey of ['', 'Control+Shift+H']) {
      expect(withDefaults({ hands: { ...DEFAULT_SETTINGS.hands, hotkey } }, 'darwin').hands.hotkey).toBe(hotkey)
    }
  })

  it('gives hand mouse none if the new default is already one of the person’s shortcuts', () => {
    const old = withDefaults({ signing: { enabled: true, hotkey: 'Command+Shift+;' } }, 'darwin')
    expect([old.signing.hotkey, old.hands.hotkey]).toEqual(['Command+Shift+;', ''])
    expect(withDefaults({ toggleHotkey: 'Control+Shift+;' }, 'win32').hands.hotkey).toBe('')
  })
})

describe('two things on one shortcut', () => {
  const settings = (signing: string, hands: string) => ({
    toggleHotkey: 'Control+Shift+Space',
    silent: { ...DEFAULT_SETTINGS.silent, hotkey: 'Control+Shift+L' },
    signing: { enabled: true, hotkey: signing },
    hands: { ...DEFAULT_SETTINGS.hands, hotkey: hands }
  })

  it('is refused for whichever is being changed, between signing and hand mouse', () => {
    const s = settings('Control+Alt+S', 'Control+Alt+H')
    expect(shortcutTaken('signing', 'Control+Alt+H', s)).toBe(true)
    expect(shortcutTaken('hands', 'Control+Alt+S', s)).toBe(true)
    expect(shortcutTaken('signing', 'Control+Alt+S', s)).toBe(false) // its own
    expect(shortcutTaken('hands', '', s)).toBe(false)
  })

  it('is refused for voice and silent dictation too', () => {
    const s = settings('Control+Alt+S', 'Control+Alt+H')
    for (const use of ['voice', 'silent'] as const) {
      expect(shortcutTaken(use, 'Control+Alt+S', s)).toBe(true)
      expect(shortcutTaken(use, 'Control+Alt+H', s)).toBe(true)
      expect(shortcutTaken(use, 'Control+Alt+H', s, false)).toBe(false) // no hand mouse here
      expect(shortcutTaken(use, 'Control+Alt+J', s)).toBe(false)
    }
    expect(shortcutTaken('silent', 'Control+Shift+Space', s)).toBe(true)
    expect(shortcutTaken('signing', 'Control+Shift+L', s)).toBe(true)
  })

  it('leaves signing working, and not hand mouse, if both are saved with it', () => {
    const same = settings('Control+Alt+H', 'Control+Alt+H')
    expect(signingShortcutUsable(same)).toBe(true)
    expect(handsShortcutUsable(same)).toBe(false)
    const apart = settings('Control+Alt+S', 'Control+Alt+H')
    expect(signingShortcutUsable(apart)).toBe(true)
    expect(handsShortcutUsable(apart)).toBe(true)
  })

  it('sees the same modifier keys whatever order they are written in', () => {
    const same = settings('Command+Control+Alt', 'Alt+Command+Control')
    expect(handsShortcutUsable(same)).toBe(false)
    expect(shortcutTaken('signing', same.hands.hotkey, same)).toBe(true)
  })

  it('refuses hand mouse a voice or silent dictation shortcut', () => {
    expect(handsShortcutUsable(settings(OLD, 'Control+Shift+Space'))).toBe(false)
    expect(handsShortcutUsable(settings(OLD, 'Control+Shift+L'))).toBe(false)
    expect(handsShortcutUsable(settings(OLD, ''))).toBe(false)
  })
})

describe('the hand mouse shortcut', () => {
  const off = { ...DEFAULT_SETTINGS.hands, enabled: false }
  const on = { ...DEFAULT_SETTINGS.hands, enabled: true }
  const ready = { available: true, trained: true }

  it('does what the switch does', () => {
    expect(pressHandsShortcut(off, ready)).toEqual({ hands: on })
    expect(pressHandsShortcut(on, ready)).toEqual({ hands: off })
  })

  it('asks for training first, as the switch does', () => {
    const untrained = { available: true, trained: false }
    expect(pressHandsShortcut(off, untrained)).toBe('train')
    expect(pressHandsShortcut(on, untrained)).toBe('train') // the switch shows off
  })

  it('does nothing where there is no hand mouse', () => {
    expect(pressHandsShortcut(off, { available: false, trained: false })).toBe('nothing')
  })
})
