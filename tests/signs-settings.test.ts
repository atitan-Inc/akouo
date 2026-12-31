import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, withDefaults } from '@shared/defaults'
import { signingShortcutUsable } from '@shared/signs/library'

describe('signing settings', () => {
  it('signing is off by default with its own shortcut', () => {
    expect(DEFAULT_SETTINGS.signing).toEqual({ enabled: false, hotkey: 'Control+Alt+S' })
  })

  it('old settings files gain signing without losing anything', () => {
    const merged = withDefaults({ silent: { hotkey: 'Control+Shift+L' } } as never)
    expect(merged.signing).toEqual(DEFAULT_SETTINGS.signing)
    expect(merged.silent.hotkey).toBe('Control+Shift+L')
  })

  it('a partly saved signing setting is filled in', () => {
    const merged = withDefaults({ signing: { enabled: true } } as never)
    expect(merged.signing).toEqual({ enabled: true, hotkey: 'Control+Alt+S' })
  })

  it('a clashing shortcut is not registered', () => {
    const base = { toggleHotkey: 'Control+Shift+Space', silent: { ...DEFAULT_SETTINGS.silent, hotkey: 'Control+Shift+L' } }
    expect(signingShortcutUsable({ ...base, signing: { enabled: true, hotkey: 'Control+Alt+S' } })).toBe(true)
    expect(signingShortcutUsable({ ...base, signing: { enabled: false, hotkey: 'Control+Alt+S' } })).toBe(false)
    expect(signingShortcutUsable({ ...base, signing: { enabled: true, hotkey: 'Control+Shift+Space' } })).toBe(false)
    expect(signingShortcutUsable({ ...base, signing: { enabled: true, hotkey: 'Control+Shift+L' } })).toBe(false)
    expect(signingShortcutUsable({ ...base, signing: { enabled: true, hotkey: '' } })).toBe(false)
  })
})
