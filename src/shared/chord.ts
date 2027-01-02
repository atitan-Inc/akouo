// A shortcut made only of modifier keys, such as Command+Control+Alt. The system can't register
// one of these, so akouo watches the keyboard for it: it fires when those keys are held together
// and let go with no other key pressed meanwhile.

export const MOD_ORDER = ['Command', 'Control', 'Alt', 'Shift']

// Keyboard hook names -> the modifier they are. Left and right count as one.
export const MOD_NAMES: Record<string, string> = {
  Meta: 'Command', MetaRight: 'Command', Ctrl: 'Control', CtrlRight: 'Control',
  Alt: 'Alt', AltRight: 'Alt', Shift: 'Shift', ShiftRight: 'Shift'
}

const ordered = (mods: string[]) => MOD_ORDER.filter((m) => mods.includes(m))

/** The shortcut in one spelling if it is modifier keys alone, otherwise null. */
export function modifierChord(accel: string): string | null {
  const parts = accel.split('+').map((p) => (p === 'Super' ? 'Command' : p))
  return parts.every((p) => MOD_ORDER.includes(p)) ? ordered(parts).join('+') : null
}

/** Told about every key going down and up, it says when a modifier chord was pressed. */
export class ChordWatch {
  private keys = new Set<string>() // modifier keys down now, by keyboard hook name
  private together: string[] = [] // what was held when the first one was let go
  private letting = false
  private spoiled = false

  held(): string[] {
    return ordered([...this.keys].map((k) => MOD_NAMES[k]))
  }

  down(name: string): void {
    if (!MOD_NAMES[name]) return this.spoil()
    if (this.keys.has(name)) return
    if (this.letting) this.spoiled = true // not all held at the same time
    this.keys.add(name)
  }

  /** The chord that was pressed, once its last key is let go. */
  up(name: string): string | null {
    if (!this.keys.has(name)) return null
    if (!this.letting) this.together = this.held()
    this.letting = true
    this.keys.delete(name)
    if (this.keys.size) return null
    const chord = this.spoiled ? null : this.together.join('+')
    this.reset()
    return chord
  }

  /** Something else happened while the keys were down, so this press is not a shortcut of its own. */
  spoil(): void {
    if (this.keys.size) this.spoiled = true
  }

  reset(): void {
    this.keys.clear()
    this.letting = this.spoiled = false
  }
}
