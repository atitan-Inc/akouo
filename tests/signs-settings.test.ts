import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, defaultShortcuts, withDefaults } from '@shared/defaults'
import { daysAgo, signingShortcutUsable, usedForDictation } from '@shared/signs/library'

describe('signing settings', () => {
  it('signing is off by default with its own shortcut', () => {
    expect(DEFAULT_SETTINGS.signing).toEqual({ enabled: false, hotkey: defaultShortcuts().signing })
  })

  it('old settings files gain signing without losing anything', () => {
    const merged = withDefaults({ silent: { hotkey: 'Control+Shift+L' } } as never)
    expect(merged.signing).toEqual(DEFAULT_SETTINGS.signing)
    expect(merged.silent.hotkey).toBe('Control+Shift+L')
  })

  it('a partly saved signing setting is filled in', () => {
    const merged = withDefaults({ signing: { enabled: true } } as never)
    expect(merged.signing).toEqual({ enabled: true, hotkey: defaultShortcuts().signing })
  })

  it('a clashing shortcut is not registered', () => {
    const base = { toggleHotkey: 'Control+Shift+Space', silent: { ...DEFAULT_SETTINGS.silent, hotkey: 'Control+Shift+L' } }
    expect(signingShortcutUsable({ ...base, signing: { enabled: true, hotkey: 'Control+Alt+S' } })).toBe(true)
    expect(signingShortcutUsable({ ...base, signing: { enabled: false, hotkey: 'Control+Alt+S' } })).toBe(false)
    expect(signingShortcutUsable({ ...base, signing: { enabled: true, hotkey: 'Control+Shift+Space' } })).toBe(false)
    expect(signingShortcutUsable({ ...base, signing: { enabled: true, hotkey: 'Control+Shift+L' } })).toBe(false)
    expect(signingShortcutUsable({ ...base, signing: { enabled: true, hotkey: '' } })).toBe(false)
  })
  it('a clash with akouo’s own shortcuts is told apart from any other', () => {
    const others = { toggleHotkey: 'Control+Shift+Space', silent: { ...DEFAULT_SETTINGS.silent, hotkey: 'Control+Shift+L' } }
    expect(usedForDictation('Control+Shift+Space', others)).toBe(true)
    expect(usedForDictation('Control+Shift+L', others)).toBe(true)
    expect(usedForDictation('Control+Alt+S', others)).toBe(false)
  })
})

describe('when a sign was last used', () => {
  it('counts calendar days, not hours', () => {
    const at = (day: number, hour: number) => new Date(2026, 2, day, hour).getTime()
    expect(daysAgo(at(10, 0), at(10, 23))).toBe(0)
    expect(daysAgo(at(9, 23), at(10, 1))).toBe(1)
    expect(daysAgo(at(1, 12), at(31, 12))).toBe(30) // across a clock change, where there is one
    expect(daysAgo(at(11, 1), at(10, 1))).toBe(0) // the clock was set back
  })
})
