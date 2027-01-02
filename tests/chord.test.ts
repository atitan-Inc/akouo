import { describe, expect, it } from 'vitest'
import { ChordWatch, modifierChord } from '@shared/chord'

const CHORD = 'Command+Control+Alt'
/** Feeds key presses ('+Meta') and releases ('-Meta') in order, and returns what fired. */
function play(watch: ChordWatch, keys: string): string[] {
  const fired: string[] = []
  for (const k of keys.split(' ')) {
    if (k[0] === '+') watch.down(k.slice(1))
    else {
      const chord = watch.up(k.slice(1))
      if (chord) fired.push(chord)
    }
  }
  return fired
}
const run = (keys: string) => play(new ChordWatch(), keys)

describe('a shortcut of modifier keys alone', () => {
  it('is told apart from other shortcuts, whatever the order and the name for Command', () => {
    expect(modifierChord(CHORD)).toBe(CHORD)
    expect(modifierChord('Alt+Super+Control')).toBe(CHORD)
    expect(modifierChord('Command+Shift+;')).toBeNull()
    expect(modifierChord('Control+Alt+S')).toBeNull()
    expect(modifierChord('F5')).toBeNull()
    expect(modifierChord('')).toBeNull()
  })

  it('fires when exactly those keys are let go', () => {
    expect(run('+Meta +Ctrl +Alt -Alt -Ctrl')).toEqual([])
    expect(run('+Meta +Ctrl +Alt -Alt -Ctrl -Meta')).toEqual([CHORD])
  })

  it('counts the left and the right keys', () => {
    expect(run('+MetaRight +CtrlRight +AltRight -MetaRight -CtrlRight -AltRight')).toEqual([CHORD])
    expect(run('+Meta +CtrlRight +Alt -CtrlRight -Meta -Alt')).toEqual([CHORD])
  })

  it('does not fire when another key was pressed with them', () => {
    expect(run('+Meta +Ctrl +Alt +K -K -Alt -Ctrl -Meta')).toEqual([])
    expect(run('+Meta +K -K +Ctrl +Alt -Alt -Ctrl -Meta')).toEqual([])
    // a key from before them doesn't count
    expect(run('+K -K +Meta +Ctrl +Alt -Alt -Ctrl -Meta')).toEqual([CHORD])
  })

  it('reports what was held, so fewer or more keys are a different shortcut', () => {
    expect(run('+Meta +Ctrl -Ctrl -Meta')).toEqual(['Command+Control'])
    expect(run('+Meta +Ctrl +Alt +Shift -Shift -Alt -Ctrl -Meta')).toEqual(['Command+Control+Alt+Shift'])
  })

  it('needs them held together', () => {
    expect(run('+Meta +Ctrl -Ctrl +Alt -Alt -Meta')).toEqual([])
  })

  it('fires once, and again the next time', () => {
    const watch = new ChordWatch()
    const once = '+Meta +Ctrl +Alt +Alt -Alt -Ctrl -Meta -Meta'
    expect(play(watch, once)).toEqual([CHORD])
    expect(play(watch, once)).toEqual([CHORD])
    expect(play(watch, '+Meta +K -K -Meta')).toEqual([])
    expect(play(watch, once)).toEqual([CHORD])
  })

  it('can be spoiled, by a click for one', () => {
    const watch = new ChordWatch()
    play(watch, '+Meta +Ctrl +Alt')
    watch.spoil()
    expect(play(watch, '-Alt -Ctrl -Meta')).toEqual([])
    watch.spoil() // nothing is held, so the next one is not affected
    expect(play(watch, '+Meta +Ctrl +Alt -Alt -Ctrl -Meta')).toEqual([CHORD])
  })
})
