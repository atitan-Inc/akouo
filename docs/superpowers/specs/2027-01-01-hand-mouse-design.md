# Hand mouse: control the computer with your hands

Design, 1 January 2027. Status: approved.

## Intent

Move the cursor, click, scroll and dictate without touching anything, using the webcam. Every gesture
can be reassigned, the way a Corne keyboard's keymap can: each hand has shapes, like keys, and the
user picks what each one does.

A one-hand prototype (HandMouse, a Mac app) works. Its main problem was accidental clicks, because
one hand both steers and clicks. akouo already tracks two hands for signing, and already dictates,
so it belongs here.

## Goals

- Steer with one hand and click with the other, or do both with one hand.
- Every gesture's action, and how firm or long it must be, is set by the user.
- Start and stop dictation with a gesture.
- Any gesture can press a keyboard shortcut.
- Camera pictures and hand movements never leave the computer.

## Non-goals

- Windows and Linux for now. Gesture logic stays in `src/shared`; they need their own helper, and
  MediaPipe run on the graphics chip.
- Layers (one shape changing what the other hand does) and user-taught gestures. akouo's sign matching could add
  taught gestures later, for actions that can wait: it reads a sign only after about 0.4 s of stillness.
- Reading text aloud. akouo has no such feature.

## Anti-goals

- Accidental clicks. When unsure, do nothing.
- A mouse button left held down because a hand, the camera or the app went away.

## Approaches

1. **Rebuild inside akouo on its own tracker (MediaPipe).** One tracker everywhere, but measurably
   slower and weaker on a Mac (below).
2. **Bundle the prototype as a helper.** Fastest to ship, but two places for settings and Mac only.
3. **Rebuild inside akouo, with the tracker chosen per system (proposed).** Apple Vision in the Mac
   helper, MediaPipe on the graphics chip elsewhere later. Both give the same 21 points, so the
   gesture logic, settings and training screens are shared.

Measured on an M5 Max, 1280x720, up to two hands. Found = every hand found, in 40 pictures made from
8 of Google's test photos (original, half size, third size, dark, blurred):

| Tracker | Typical time per picture | Slowest 5% | Found |
|---|---|---|---|
| Apple Vision | 6-11 ms | 19-25 ms | 39 of 40 |
| MediaPipe, graphics chip | 19-20 ms | 21 ms | 32 of 40 |
| MediaPipe, processor (akouo today) | 47-57 ms | 48-57 ms | 34 of 40 |

When a tracker found a hand, it always read straight and curled fingers correctly. These are still
photos; live video was not compared.

## What the user sees

Settings → Hand mouse. Off until turned on, then a short training.

```
 Hand mouse [on]     Preset: [Two hands ▾]     Steering hand: [Right ▾]

 ┌ camera: skeleton, and the gesture it sees now lights up below ┐

 LEFT HAND                            RIGHT HAND
 Thumb+index touch   Left button      Thumb+index out     Move cursor
 Thumb+middle touch  Right-click      Thumb sideways      Scroll
 Open palm           Dictate          Fist                Pause
 Thumbs up           Enter            Thumbs up           Enter
 Pinky out + slide   Desktops         Pinky out + slide   Desktops
 Fist                Nothing          Thumb+index touch   Nothing
 ...                                  ...
 [selected gesture]  Action ▾    Firmness ──●──    Hold for ──●── 0.5 s
```

- **Left button** is down while the fingers touch, so a tap clicks and a hold drags.
- **Presets:** *Two hands* as above, mirrored for a left steering hand. *One hand* is the prototype:
  move, left button, right-click, scroll, pause and dictate on the same hand. Changing either makes
  it *Custom*; choosing a preset again restores it.
- **Dictation:** an open palm facing the camera, held still for half a second, starts it. Closing that
  hand into a fist finishes it and types the text. Waving the open palm side to side twice cancels it.
  The hand can be lowered while talking: losing sight of it neither finishes nor cancels. To finish,
  show a fist again. While dictating, that hand's fist means finish, whatever else it is set to.
  The cursor keeps working if the other hand steers. Also offered: *Dictate while held*.
- **Thumb gestures:** with the other fingers curled, how the thumb starts decides what it does.
  - *Thumb sideways first* starts scrolling. Level is still; tilt it up to scroll up, down to scroll
    down, and further for faster. It keeps scrolling while tilted, so there is no hand to bring back.
    It ends when the thumb tucks in or the hand changes shape. Pointing straight up now is full speed,
    never Enter.
  - *Straight to thumbs up* presses Enter, once. The thumb must leave that shape before it can again.
- **Desktops:** pinky out, other fingers and thumb curled, then slide the hand left or right. One slide
  moves one desktop, and the screen follows the hand as in a trackpad swipe: slide left for the
  desktop on the right. Bringing the hand back does nothing; pause, or curl the pinky, to go again.
  It presses macOS's own Ctrl+arrow shortcuts, so akouo says so if those are turned off.
- **Scroll with two fingers** (index and middle up), from the prototype, can still be assigned.
- **Keyboard shortcut:** choose it as a gesture's action, then press the keys to record them, with the
  same recorder akouo's own shortcuts use. That recorder refuses single keys such as Space or Shift;
  here they are allowed, so it gains a third kind of capture. Two ways to press: *Once* (default: Cmd+C, Cmd+Tab) or
  *Hold while I hold the gesture* (Shift, Space, a game key). Shortcuts go to whichever app is in
  front. akouo warns if the keys are already one of its own shortcuts. Only
  thumbs up (Enter) and the pinky slide (desktops) are set from the start.
- **Training:** the prototype's trainer. A live skeleton colours each finger green or red, and it
  records only while the shape is right. One training serves both hands.
- **On screen:** finger dots around the cursor, a ring for center, an outline on the clickable thing
  it will snap to.

## Behaviour kept from the prototype

- Steering like a ThinkPad stick: center is where the hand entered the shape. Speed is linear in
  finger gap (larger share) plus distance from center (smaller share).
- A touch counts only when the fingertips meet, measured from the user's own training.
- Scroll holds its direction for half a second, so bringing the hand back does not reverse it.
- Snapping: slower over buttons and links, slides onto one when the cursor stops nearby, never pulls
  toward a window's close, minimise or zoom buttons. Can be turned off.

## How it works

- **Gesture map** (settings): a list of `{ hand, shape, action, firmness, holdMs }`, with one action
  per hand and shape. A shortcut action also carries its keys and whether they are held. New actions
  and two-hand gestures are added to this list, not special-cased.
- **Logic** in `src/shared/hands/`, pure and tested without a camera: shape recognition, one state
  per hand, and the map from gestures to actions.
- **Tracking:** a tracker reports up to two hands, 21 points each, left or right. On a Mac the helper
  does this with Apple Vision and sends the points to akouo. A click-through window draws the dots and
  outline. Camera on only while hand mouse is on.
- **Speed follows the computer:** it uses the fastest rate the camera offers (up to 60 a second) and
  full HD pictures when there is time to spare, and steps down when tracking cannot keep up, the
  computer is hot, or Low Power Mode is on.
- **Mac helper** `native/hand-mouse/main.swift`, built and run like `akouo-keys`. It is told a
  speed and direction, and moves the cursor at screen rate itself, because the camera's 30 or so pictures
  a second would look jerky. It also presses buttons and keys, scrolls, and finds clickable things.
- **Safety:** the helper releases every button and key if akouo exits or sends nothing for 0.3 seconds.
- **With other features:** the mouse pauses while signing or silent dictation uses the camera.
  Dictation goes through the existing `Dictation.start`, `stop` and `cancel`.
- Needs the Accessibility permission akouo already asks for.

## Order, as stacked pull requests

1. Shared gesture logic and the Mac helper, with tests. Nothing visible yet.
2. Settings page, training, on-screen dots and both presets: a working mouse.
3. The gesture editor, with the dictation, desktop and keyboard shortcut actions.
4. Both hands pinching: resize and move the front window.
5. Finger counts to open apps, and closing a window. One, three or four fingers; two already
   scrolls if assigned. *Close window* has no gesture until you choose one, since it can lose work.

## Calls made while writing (please check)

- Sideways must be held about 0.15 s to start scrolling, and thumbs up about 0.2 s to press Enter, so
  a thumb swinging through one on its way to the other does not set it off. Both can be changed.
- A raised open palm is an everyday movement, so dictation needs it facing the camera and still.
- Waving the palm means something only while dictating. Desktops use the pinky, so the two never clash.
- Desktop slides follow the hand, like a trackpad. The direction can be flipped.
- Closing a window still needs a shape: thumbs down is now part of scrolling.
- macOS can react to thumbs up and thumbs down with video effects. akouo's Info.plist asks for those
  to be off by default (`NSCameraReactionEffectGesturesEnabledDefault`). To confirm on a real Mac.
- Unlimited on every plan. Words dictated by gesture count as usual.
- Training is required before first use.

## Testing

Made-up hand movements for the shared logic: touches, holds, both hands at once, a hand lost while
dragging, every preset. The feel is checked by hand on a real Mac before each pull request.
