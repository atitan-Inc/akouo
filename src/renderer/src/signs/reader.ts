// Reads signing: camera → hand tracker → the shared logic that turns movements into text.
// The floating pill uses it to type, and teaching uses the same camera and cutting so both see hands alike.
import { Composer } from '@shared/signs/compose'
import { recognise, toExample, type Cut } from '@shared/signs/recognise'
import { Segmenter } from '@shared/signs/segment'
import { smooth } from '@shared/signs/smooth'
import type { Example, Frame, Library, Sign } from '@shared/signs/types'
import type { StringKey } from '../i18n/en'
import { HandTracker } from './tracker'

const PICTURES_PER_SECOND = 25
const SMOOTH_OVER = 3 // pictures

/** Turns a stream of hand pictures into text, using the signs that have been taught. */
export class SignStream {
  private segmenter = new Segmenter()
  private composer = new Composer()
  private used = new Set<string>()

  constructor(private library: Library) {}

  push(frame: Frame): { added?: Sign; unsure?: true; ended?: true } {
    const { segment, held, leaving, handsDown } = this.segmenter.push(frame)
    const result: { added?: Sign; unsure?: true; ended?: true } = {}
    if (segment) {
      const added = this.type({ segment, held })
      if (added) result.added = added
      // a movement that is probably just the hands being lowered is not worth "Not sure"
      else if (!leaving) result.unsure = true
    }
    if (handsDown) {
      this.composer.endWord()
      result.ended = true
    }
    return result
  }

  /** Signing is stopping: types the sign still being made, if it is one that was taught. */
  finish(): { added?: Sign } {
    const { segment, held } = this.segmenter.flush()
    const added = segment && this.type({ segment, held })
    this.composer.endWord()
    return added ? { added } : {}
  }

  /** Adds the taught sign this movement is, if it is clearly one. */
  private type(cut: Cut): Sign | undefined {
    const found = recognise(this.library, cut)
    if (!found) return
    this.composer.add(found.sign)
    this.used.add(found.sign.id)
    return found.sign
  }

  text(): string {
    return this.composer.text()
  }

  usedIds(): string[] {
    return [...this.used]
  }
}

/** Cuts a stream of hand pictures into examples for teaching, the same way live signing does. */
export class ExampleCapture {
  private segmenter = new Segmenter()
  private ignoring = false // the sign being made began before restart(), so it doesn't count

  /** Starts afresh: a sign being made now is left out, and a hand held still must change or leave first. */
  restart(): void {
    this.ignoring = this.segmenter.midSign
  }

  /** The new example of `taught`, if this picture completes one. */
  push(frame: Frame, taught: Pick<Sign, 'kind' | 'text'>): Example | undefined {
    const cut = this.cut(frame)
    return cut && toExample(taught, cut)
  }

  /** The movement or hold this picture completes, if any. Lowering the hands after a hold is not one. */
  cut(frame: Frame): Cut | undefined {
    const { segment, held, leaving } = this.segmenter.push(frame)
    if (this.ignoring) {
      this.ignoring = this.segmenter.midSign
      return undefined
    }
    return segment && !leaving ? { segment, held } : undefined
  }
}

// What can go wrong with the camera or tracker. The window showing it puts each into words.
/** The hand tracker's own files could not be loaded. */
export class TrackerMissing extends Error {}
/** The camera went away, for example by being unplugged. */
export class CameraStopped extends Error {}
/** The hand tracker loaded but could not read a picture. */
export class TrackerStopped extends Error {}

/** The words for a problem above, or for a camera that couldn't be opened. */
export function problemKey(e: unknown): StringKey {
  if (e instanceof TrackerMissing) return 'sign.trackerMissing'
  if (e instanceof CameraStopped) return 'sign.cameraStopped'
  if (e instanceof TrackerStopped) return 'sign.trackerStopped'
  console.warn('[signing] the camera did not start:', e)
  return 'sign.noCamera'
}

// Loading the tracker takes a moment, so each window loads it once and keeps it until it closes.
let loaded: Promise<HandTracker> | null = null

function handTracker(): Promise<HandTracker> {
  loaded ??= HandTracker.create().then(
    (tracker) => {
      window.addEventListener('pagehide', () => tracker.close(), { once: true })
      return tracker
    },
    (e) => {
      loaded = null // try again next time
      console.error('[signing] the hand tracker did not load:', e)
      throw new TrackerMissing('The hand tracker did not load.')
    }
  )
  return loaded
}

/** A tracker that failed may stay broken, so the next start loads a new one. */
function dropTracker(tracker: HandTracker): void {
  loaded = null
  try {
    tracker.close()
  } catch (e) {
    console.warn('[signing] the failed hand tracker did not close:', e)
  }
}

/** Opens the camera and reports the hands in it, about 25 times a second. No pictures are kept. */
export class SignCamera {
  stream: MediaStream | null = null // the live camera, for the preview
  private timer: ReturnType<typeof setInterval> | null = null
  private run = 0 // goes up at every stop, so a start still loading knows to give up

  /** `onError` is told if the camera or tracker stops working after starting; the camera is then off. */
  async start(cameraId: string, onFrame: (f: Frame) => void, onError?: (e: Error) => void): Promise<MediaStream> {
    this.stop()
    const run = this.run
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { deviceId: cameraId ? { exact: cameraId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' }
    })
    const off = () => stream.getTracks().forEach((t) => t.stop())
    if (run !== this.run) {
      off()
      return stream
    }
    this.stream = stream
    const fail = (e: Error) => {
      this.stop()
      onError?.(e)
    }
    // Watched from the start: the camera can be unplugged while the tracker is still loading.
    const [camera] = stream.getVideoTracks()
    camera.onended = () => fail(new CameraStopped('The camera stopped.'))
    try {
      if (camera.readyState === 'ended') throw new CameraStopped('The camera stopped.')
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.srcObject = stream
      await video.play()
      const tracker = await handTracker()
      if (run !== this.run) return stream

      let recent: Frame[] = []
      this.timer = setInterval(() => {
        if (!video.videoWidth) return // no picture yet
        try {
          recent = [...recent, tracker.read(video, performance.now())].slice(-SMOOTH_OVER)
          onFrame(smooth(recent))
        } catch (e) {
          console.error('[signing] the hand tracker failed:', e)
          dropTracker(tracker)
          fail(new TrackerStopped('The hand tracker stopped working.'))
        }
      }, 1000 / PICTURES_PER_SECOND)
      return stream
    } catch (e) {
      if (run !== this.run) return stream // stopped meanwhile: nothing to report
      this.stop()
      throw e
    }
  }

  stop(): void {
    this.run++
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.stream?.getTracks().forEach((t) => t.stop()) // turns the camera light off right away
    this.stream = null
  }
}
