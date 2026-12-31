// Reads signing: camera → hand tracker → the shared logic that turns movements into text.
// The floating pill uses it to type, and teaching uses the same camera so both see hands alike.
import { Composer } from '@shared/signs/compose'
import { encode } from '@shared/signs/features'
import { match } from '@shared/signs/match'
import { Segmenter } from '@shared/signs/segment'
import { smooth } from '@shared/signs/smooth'
import type { Frame, Library, Sign } from '@shared/signs/types'
import { HandTracker } from './tracker'

const PICTURES_PER_SECOND = 25
const SMOOTH_OVER = 3 // pictures

/** The tracker now and then calls a hand by the wrong side for one picture: give it back its side. */
function steadySides(frames: Frame[]): Frame[] {
  const only = (f?: Frame) => (f?.hands.length === 1 ? f.hands[0].side : undefined)
  return frames.map((frame, i) => {
    const side = only(frames[i - 1])
    const flipped = side && side === only(frames[i + 1]) && only(frame) && only(frame) !== side
    return flipped ? { t: frame.t, hands: [{ ...frame.hands[0], side }] } : frame
  })
}

/** Turns a stream of hand pictures into text, using the signs that have been taught. */
export class SignStream {
  private segmenter = new Segmenter()
  private composer = new Composer()
  private used = new Set<string>()

  constructor(private library: Library) {}

  push(frame: Frame): { added?: Sign; unsure?: true; ended?: true } {
    const { segment, leaving, handsDown } = this.segmenter.push(frame)
    const result: { added?: Sign; unsure?: true; ended?: true } = {}
    if (segment) {
      const found = match(this.library, encode(steadySides(segment)))
      if (found) {
        this.composer.add(found.sign)
        this.used.add(found.sign.id)
        result.added = found.sign
      } else if (!leaving) {
        // a movement that is probably just the hands being lowered is not worth "Not sure"
        result.unsure = true
      }
    }
    if (handsDown) {
      this.composer.endWord()
      result.ended = true
    }
    return result
  }

  text(): string {
    return this.composer.text()
  }

  usedIds(): string[] {
    return [...this.used]
  }
}

/** The hand tracker's own files could not be loaded. */
export class TrackerMissing extends Error {}

/** Opens the camera and reports the hands in it, about 25 times a second. No pictures are kept. */
export class SignCamera {
  stream: MediaStream | null = null // the live camera, for the preview
  private tracker: HandTracker | null = null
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
    try {
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.srcObject = stream
      await video.play()
      const tracker = await HandTracker.create().catch((e) => {
        console.error('[signing] the hand tracker did not load:', e)
        throw new TrackerMissing('The hand tracker did not load.')
      })
      if (run !== this.run) {
        tracker.close()
        return stream
      }
      this.tracker = tracker

      const fail = (e: Error) => {
        this.stop()
        onError?.(e)
      }
      stream.getVideoTracks()[0].onended = () => fail(new Error('The camera stopped.'))
      let recent: Frame[] = []
      this.timer = setInterval(() => {
        if (!video.videoWidth) return // no picture yet
        try {
          recent = [...recent, tracker.read(video, performance.now())].slice(-SMOOTH_OVER)
          onFrame(smooth(recent))
        } catch (e) {
          console.error('[signing] the hand tracker failed:', e)
          fail(new Error('The hand tracker stopped working.'))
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
    this.tracker?.close()
    this.tracker = null
  }
}
