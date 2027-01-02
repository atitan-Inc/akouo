// A shortcut made only of modifier keys, such as Command+Control+Alt. The system can't register
// one of these, so akouo watches the keyboard for it: it fires when those keys are held together
// and let go with no other key pressed meanwhile.

export const MOD_ORDER = ['Command', 'Control', 'Alt', 'Shift']

// Keyboard hook names -> the modifier they are. Left and right count as one.
export const MOD_NAMES: Record<string, string> = {
  Meta: 'Command', MetaRight: 'Command', Ctrl: 'Control', CtrlRight: 'Control',
  Alt: 'Alt', AltRight: 'Alt', Shift: 'Shift', ShiftRight: 'Shift'
}

// The system can take a key's release for itself (the lock screen does), so a key that has said
// nothing for this long is no longer believed to be down.
const FORGET_MS = 5000

const ordered = (mods: string[]) => MOD_ORDER.filter((m) => mods.includes(m))

/** The shortcut in one spelling if it is modifier keys alone, otherwise null. */
export function modifierChord(accel: string): string | null {
  const parts = accel.split('+').map((p) => (p === 'Super' ? 'Command' : p))
  return parts.every((p) => MOD_ORDER.includes(p)) ? ordered(parts).join('+') : null
}

/** Told about every key going down and up, and the time, it says when a modifier chord was pressed. */
export class ChordWatch {
  private keys = new Map<string, number>() // modifier keys down now, by keyboard hook name, and when last heard of
  private together: string[] = [] // what was held when the first one was let go
  private letting = false
  private spoiled = false

  held(now: number): string[] {
    this.forget(now)
    return ordered([...this.keys.keys()].map((k) => MOD_NAMES[k]))
  }

  down(name: string, now: number): void {
    this.forget(now)
    if (!MOD_NAMES[name]) return this.spoil()
    if (!this.keys.has(name) && this.letting) this.spoiled = true // not all held at the same time
    this.keys.set(name, now)
  }

  /** The chord that was pressed, once its last key is let go. */
  up(name: string, now: number): string | null {
    this.forget(now)
    if (!this.keys.has(name)) return null
    if (!this.letting) this.together = this.held(now)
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

  private forget(now: number): void {
    let forgot = false
    for (const [name, at] of this.keys) if (now - at > FORGET_MS) forgot = this.keys.delete(name)
    if (!forgot) return
    // What is left is only part of what was pressed.
    if (this.keys.size) this.spoiled = true
    else this.reset()
  }

  reset(): void {
    this.keys.clear()
    this.letting = this.spoiled = false
  }
}
