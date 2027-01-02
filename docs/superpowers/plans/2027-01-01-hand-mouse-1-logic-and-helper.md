# Hand mouse, part 1: gesture logic and Mac helper

**Goal:** Turn hand points into mouse, scroll, key and dictation commands, and carry them out on a Mac.

**Architecture:** The helper owns the camera, Apple Vision and the cursor. It prints hand points; akouo's
shared code turns them into commands and writes them back, one line per picture. Nothing is visible yet.

**Spec:** docs/superpowers/specs/2027-01-01-hand-mouse-design.md

## Constraints

- `src/shared/hands` has no camera, browser or Electron dependency. Points use `signs/types.ts` (`Frame`,
  `HandFrame`): MediaPipe order, y down, picture not mirrored, both axes in picture heights.
- Only points leave the helper, never pictures. Every button and key is released after 0.3 s of silence.
- Proven first: a helper inside an app signed with akouo's entitlements gets the camera through the
  app's permission (29 pictures a second, about 10 ms each at 1920x1080).

## Review focus

1. A hand lost while a button or key is held: released.
2. Opening a fist through a pinch: no click.
3. A thumb swinging up through sideways, or the reverse: only the intended gesture.
4. The dictating hand lowered while talking: dictation goes on.
5. akouo crashing mid-drag: the helper releases and quits.

## Tasks

- [x] **1. Shapes.** `geometry.ts`: `features(hand): number[]`, `gap`, `handSize`, `anchor`, `thumbAngle`
  (degrees, 90 = up), `palmFacing`. `shapes.ts`: `Shape`, `Samples`, `class ShapeReader { read(hand, current,
  firmness): Shape | null; openness(hand): number }`. Tests: `tests/hands-shapes.test.ts`.
- [x] **2. Gesture map.** `map.ts`: `Gesture`, `Action`, `Binding`, `GestureMap`, `preset(name, steering)`.
- [x] **3. Controller.** `controller.ts`: `class Controller { update(frame): Output; stop(): Output;
  dictating: boolean }`, `Output { steer: [number, number]; scroll: number; events: HandEvent[] }`.
  Tests: `tests/hands-controller.test.ts`, including every line of Review focus 1 to 4.
- [x] **4. Mac helper.** `native/hand-mouse/`: `Magnet.swift` (pure), `Finder.swift`, `Output.swift`,
  `Tracker.swift`, `main.swift`. Built by `scripts/setup-apple.sh` as `bin/akouo-hands`.
  `AKOUO_HANDS_DRY=1` prints what it would do instead of doing it. Tests: `tests/hands-helper.test.ts`,
  run where the helper is built, including Review focus 5.
