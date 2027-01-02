// Finds the hands for hand mouse on Windows, in a window that is never shown. On a Mac the helper does it.
// Pictures are never kept or sent: only hand points leave this page, and they stay on this computer.
import { HandTracker, eachHand } from '../signs/tracker'

// In Chromium, but not yet in TypeScript. A hidden window's <video> can stall; this does not.
declare class MediaStreamTrackProcessor {
  constructor(o: { track: MediaStreamTrack })
  readable: ReadableStream<VideoFrame>
}

const { hands } = window.akouo
let tracker: Promise<HandTracker> | null = null
let turn = 0 // goes up with every change, so an older camera knows to stop
let track: MediaStreamTrack | undefined

hands.onCamera(async (name) => {
  const mine = ++turn
  track?.stop()
  if (name === null) return
  try {
    const cameras = await navigator.mediaDevices.enumerateDevices()
    const id = cameras.find((c) => c.kind === 'videoinput' && c.label === name)?.deviceId
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { deviceId: id ? { exact: id } : undefined, aspectRatio: { ideal: 16 / 9 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
    })
    const [opened] = stream.getVideoTracks()
    if (mine !== turn) return opened.stop()
    track = opened
    const landmarker = await (tracker ??= HandTracker.create())
    const frames = new MediaStreamTrackProcessor({ track: opened }).readable.getReader()
    for (;;) {
      const { value: frame, done } = await frames.read()
      if (mine !== turn) return frame?.close()
      if (done) throw new Error('the camera went away')
      const t = performance.now()
      try {
        hands.seen({ t, hands: eachHand(landmarker.find(frame, t), frame.displayWidth / frame.displayHeight) })
      } finally {
        frame.close()
      }
    }
  } catch (e) {
    console.warn('[hands]', e)
    if (mine === turn) hands.seen({ error: 'no camera' })
  }
})
