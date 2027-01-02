// Finds hands in a camera picture with Google's MediaPipe hand tracker. Its program files and model
// are bundled with akouo (scripts/setup-hands.mjs), so nothing is fetched or sent while signing.
//
// Keep @mediapipe/tasks-vision pinned to 0.10.35: versions from 1.0.0 on send usage data to Google.
import { FilesetResolver, HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision'
import type { Frame, HandFrame, Point } from '@shared/signs/types'

type Found = Pick<HandLandmarkerResult, 'landmarks' | 'handedness'>

/** Every hand the tracker found. `aspect` is the picture's width divided by its height. */
export function eachHand(found: Found, aspect: number): HandFrame[] {
  return found.landmarks.map((marks, i) => {
    // The camera's pictures are not mirrored (only the preview is), and for such pictures this
    // version of MediaPipe names the signer's own hand: "Right" is their right. Older MediaPipe
    // notes say the opposite, so check against a real photo again when changing the version.
    const side = found.handedness[i][0].categoryName === 'Right' ? 'right' : 'left'
    // The tracker gives x and z as parts of the picture's width and y of its height. Stretching
    // x and z by the aspect makes all three the same unit, so a wide camera does not squash hands.
    const points = marks.map((p): Point => [p.x * aspect, p.y, p.z * aspect])
    return { side, points }
  })
}

/** At most one hand for each side: the one the tracker is surest of. */
export function toHands(found: Found, aspect: number): HandFrame[] {
  const best = new Map<HandFrame['side'], { score: number; hand: HandFrame }>()
  eachHand(found, aspect).forEach((hand, i) => {
    const { score } = found.handedness[i][0]
    if (score > (best.get(hand.side)?.score ?? -1)) best.set(hand.side, { score, hand })
  })
  return [...best.values()].map((b) => b.hand)
}

export class HandTracker {
  private constructor(private landmarker: HandLandmarker) {}

  static async create(): Promise<HandTracker> {
    const file = (name: string) => new URL(`./mediapipe/${name}`, window.location.href).toString()
    const vision = await FilesetResolver.forVisionTasks(file('wasm'))
    const landmarker = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: file('hand_landmarker.task') },
      runningMode: 'VIDEO',
      numHands: 2
    })
    return new HandTracker(landmarker)
  }

  /** The hands in the video's picture right now. `t` is in ms and must rise from call to call. */
  read(video: HTMLVideoElement, t: number): Frame {
    return { t, hands: toHands(this.landmarker.detectForVideo(video, t), video.videoWidth / video.videoHeight) }
  }

  find(picture: VideoFrame, t: number): HandLandmarkerResult {
    return this.landmarker.detectForVideo(picture, t)
  }

  close(): void {
    this.landmarker.close()
  }
}
