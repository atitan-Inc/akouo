// Teaches akouo the user's hand shapes. Fills the window, so it can be read from where the hands are.
import { useEffect, useReducer, useRef, useState } from 'react'
import { Training, accuracy, canSkip, type Check, type Finger } from '@shared/hands/guide'
import { SHAPES } from '@shared/hands/shapes'
import type { HandsFrame } from '@shared/hands/messages'
import { useT } from '../i18n'
import type { StringKey } from '../i18n/en'
import { chime } from '../recorder'
import { useApp } from '../state'
import { Notice, Toggle } from './ui'

const BONES: Record<Finger, number[]> = {
  thumb: [0, 1, 2, 3, 4], index: [0, 5, 6, 7, 8], middle: [0, 9, 10, 11, 12], ring: [0, 13, 14, 15, 16], little: [0, 17, 18, 19, 20]
}
const GOOD = 0.85 // told apart less often than this is worth training again
const ASPECT = 16 / 9

/** Green fingers are right, red ones need to move, and white ones do not matter for this shape. */
function drawHands(canvas: HTMLCanvasElement, frame: HandsFrame, checks: Check[]) {
  const ratio = window.devicePixelRatio
  const [w, h] = [canvas.clientWidth * ratio, canvas.clientHeight * ratio]
  if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, w, h)
  const k = h / 430
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const hand of frame.hands) {
    for (const [finger, bones] of Object.entries(BONES) as [Finger, number[]][]) {
      const mine = checks.filter((c) => c.fingers.includes(finger))
      const color = !mine.length ? '#ffffff' : mine.every((c) => c.ok) ? '#34c759' : '#ff453a'
      const at = bones.map((i): [number, number] => [(ASPECT - hand.points[i][0]) * h, hand.points[i][1] * h]) // mirrored, like the video
      ctx.beginPath()
      at.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      ctx.lineWidth = 5 * k
      ctx.strokeStyle = color
      ctx.stroke()
      for (const [x, y] of at) {
        ctx.beginPath()
        ctx.arc(x, y, 5 * k, 0, Math.PI * 2)
        ctx.fillStyle = '#ffffff'
        ctx.fill()
        ctx.lineWidth = 3 * k
        ctx.stroke()
      }
    }
  }
}

export function HandTraining({ onClose }: { onClose: () => void }) {
  const t = useT()
  const { settings: s } = useApp()
  const training = useRef(new Training())
  const canvas = useRef<HTMLCanvasElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const [seen, setSeen] = useState(false) // a hand is in the picture
  const [failed, setFailed] = useState(false)
  const [visible, setVisible] = useState(!document.hidden)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close.current()
    const change = () => setVisible(!document.hidden)
    window.addEventListener('keydown', key)
    document.addEventListener('visibilitychange', change)
    return () => {
      window.removeEventListener('keydown', key)
      document.removeEventListener('visibilitychange', change)
    }
  }, [])

  // The camera is off while akouo's window is closed or covered. Training then goes on where it was.
  useEffect(() => {
    if (!visible) return
    const api = window.akouo.hands
    const off = api.onFrame((frame) => {
      const tr = training.current
      const before = `${tr.step} ${tr.phase}`
      // With two hands up, the steering hand is the one being taught.
      const hand = [...frame.hands].sort((a, b) => Number(b.side === s.hands.steering) - Number(a.side === s.hands.steering))[0]
      tr.push(hand, frame.t)
      const after = `${tr.step} ${tr.phase}`
      if (after !== before) chime(tr.phase === 'recording' ? 'start' : 'stop')
      if (canvas.current) drawHands(canvas.current, { ...frame, hands: hand ? [hand] : [] }, tr.checks)
      setSeen(!!hand)
      redraw()
    })
    void api.watch('train')

    let stream: MediaStream | null = null
    let gone = false
    void (async () => {
      try {
        const cameras = await navigator.mediaDevices.enumerateDevices()
        const id = cameras.find((c) => c.kind === 'videoinput' && c.label === s.hands.cameraName)?.deviceId
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { deviceId: id ? { exact: id } : undefined, aspectRatio: { ideal: ASPECT }, height: { ideal: 720 } }
        })
        if (gone) return stream.getTracks().forEach((track) => track.stop())
        if (video.current) video.current.srcObject = stream
      } catch (e) {
        console.warn('[hands] no camera picture:', e)
        setFailed(true)
      }
    })()
    return () => {
      gone = true
      off()
      void api.watch('pause')
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [visible])

  const tr = training.current
  const recording = tr.phase === 'recording' && tr.inPosition
  const state = failed ? 'noCamera' : !seen ? 'show' : recording ? 'recording' : tr.inPosition ? 'hold' : tr.phase === 'recording' ? 'paused' : 'position'
  const again = () => {
    training.current = new Training()
    redraw()
  }

  return (
    <div className="hands-training" role="dialog" aria-modal="true" aria-label={t('hands.training')}>
      <div className={`hands-stage ${tr.phase === 'done' ? '' : state}`}>
        <video ref={video} autoPlay muted playsInline />
        <canvas ref={canvas} />
        {tr.phase !== 'done' && <div className={`hands-badge ${state}`} role="status">{t(`hands.state.${state}` as StringKey)}</div>}
      </div>
      {tr.phase === 'done' ? (
        <Results training={tr} onAgain={again} onClose={onClose} />
      ) : (
        <div className="hands-steps">
          <h1>{t('hands.step', { n: String(tr.step + 1), total: String(SHAPES.length), name: t(`hands.shape.${tr.shape}` as StringKey) })}</h1>
          <p>{t(`hands.how.${tr.shape}` as StringKey)}</p>
          <div className="hands-checks">
            {tr.checks.map((c) => (
              <span key={c.id} className={c.ok ? 'ok' : 'no'}>
                {c.ok ? '✓' : '✕'} {t(`hands.check.${c.id}` as StringKey)}
              </span>
            ))}
          </div>
          <progress value={tr.progress} max={1} />
          <div className="hands-buttons">
            <Toggle checked={tr.anyway} onChange={(v) => { tr.anyway = v; redraw() }} label={t('hands.anyway')} />
            <span>
              {canSkip(tr.shape) && <button className="btn ghost" onClick={() => { tr.skip(); redraw() }}>{t('hands.skip')}</button>}{' '}
              <button className="btn ghost" onClick={onClose}>{t('hands.cancel')}</button>
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

function Results({ training, onAgain, onClose }: { training: Training; onAgain: () => void; onClose: () => void }) {
  const t = useT()
  const [scores] = useState(() => accuracy(training.samples))
  const [failed, setFailed] = useState(false)
  const shapes = SHAPES.filter((s) => scores[s] !== undefined)
  const name = (s: (typeof SHAPES)[number]) => t(`hands.shape.${s}` as StringKey)
  const weak = shapes.filter((s) => scores[s]! < GOOD)
  const save = async () => {
    if (await window.akouo.hands.saveTraining(training.samples)) onClose()
    else setFailed(true)
  }
  return (
    <div className="hands-steps">
      <h1>{t(weak.length ? 'hands.weak' : 'hands.ready')}</h1>
      <p>{shapes.map((s) => `${name(s)} ${Math.round(scores[s]! * 100)}%`).join('  ·  ')}</p>
      {weak.length > 0 && <p>{t('hands.exaggerate', { names: weak.map(name).join(', ') })}</p>}
      {failed && <Notice kind="error">{t('hands.notSaved')}</Notice>}
      <div className="hands-buttons">
        <button className="btn ghost" onClick={onAgain}>{t('hands.trainAgain')}</button>
        <button className="btn" onClick={() => void save()}>{t('hands.use')}</button>
      </div>
    </div>
  )
}
