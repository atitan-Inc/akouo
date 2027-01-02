// Teaches akouo the user's hand shapes. Fills the window, so it can be read from where the hands are.
import { useEffect, useReducer, useRef, useState } from 'react'
import { TURN_FROM, Training, type Finger } from '@shared/hands/guide'
import type { Side } from '@shared/hands/map'
import { SHAPES } from '@shared/hands/shapes'
import { accuracy } from '@shared/hands/taught'
import type { HandsFrame } from '@shared/hands/messages'
import { useT } from '../i18n'
import type { StringKey } from '../i18n/en'
import { chime } from '../recorder'
import { useApp } from '../state'
import { GestureHand } from './GestureHand'
import { Notice, Toggle } from './ui'

const BONES: Record<Finger, number[]> = {
  thumb: [0, 1, 2, 3, 4], index: [0, 5, 6, 7, 8], middle: [0, 9, 10, 11, 12], ring: [0, 13, 14, 15, 16], little: [0, 17, 18, 19, 20]
}
const SIDES: Side[] = ['left', 'right'] // as they look in the mirrored picture
const GOOD = 0.85 // told apart less often than this is worth training again
const ASPECT = 16 / 9

/** Green fingers are right, red ones need to move, and white ones do not matter for this shape. */
function drawHands(canvas: HTMLCanvasElement, frame: HandsFrame, tr: Training, name: (side: Side, palm: boolean) => string) {
  const ratio = window.devicePixelRatio
  const [w, h] = [canvas.clientWidth * ratio, canvas.clientHeight * ratio]
  if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, w, h)
  const k = h / 430
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const hand of frame.hands) {
    const { checks } = tr.hands[hand.side]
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
    // Which hand, and which side of it, akouo thinks it sees.
    ctx.font = `600 ${13 * k}px 'DM Sans Variable', sans-serif`
    ctx.textAlign = 'center'
    ctx.lineWidth = 4 * k
    ctx.strokeStyle = 'rgb(0 0 0 / 0.7)'
    const [x, y] = [(ASPECT - hand.points[0][0]) * h, Math.min(h - 8 * k, hand.points[0][1] * h + 24 * k)]
    const text = name(hand.side, hand.palm ?? true)
    ctx.strokeText(text, x, y)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(text, x, y)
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
  const label = useRef<(side: Side, palm: boolean) => string>(() => '')
  label.current = (side, palm) => `${t(`hands.${side}Hand`)}, ${t(palm ? 'hands.palm' : 'hands.back')}`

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
      const mark = () => `${tr.step} ${SIDES.map((side) => tr.hands[side].recording)}`
      const [step, before] = [tr.step, mark()]
      tr.push(frame.hands, frame.t)
      if (mark() !== before) chime(tr.step === step && !tr.done ? 'start' : 'stop')
      if (canvas.current) drawHands(canvas.current, frame, tr, label.current)
      setSeen(frame.hands.length > 0)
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
  const busy = SIDES.map((side) => ({ side, ...tr.hands[side] })).filter((h) => h.progress < 1)
  const now = busy.filter((h) => h.recording && tr.ready(h.side))
  const state = failed
    ? 'noCamera'
    : !seen
      ? 'show'
      : now.length
        ? now.some((h) => h.progress < TURN_FROM) ? 'recording' : 'turn'
        : busy.some((h) => tr.ready(h.side))
          ? 'hold'
          : busy.length === 1 && !busy[0].checks.length
            ? 'other'
            : busy.some((h) => h.recording) ? 'paused' : 'position'
  const again = () => {
    training.current = new Training()
    redraw()
  }

  return (
    <div className="hands-training" role="dialog" aria-modal="true" aria-label={t('hands.training')}>
      <div className={`hands-stage ${tr.done ? '' : state}`}>
        <video ref={video} autoPlay muted playsInline />
        <canvas ref={canvas} />
        {!tr.done && <div className={`hands-badge ${state}`} role="status">{t(`hands.state.${state}` as StringKey)}</div>}
      </div>
      {tr.done ? (
        <Results training={tr} onAgain={again} onClose={onClose} />
      ) : (
        <div className="hands-steps">
          <h1>{t('hands.step', { n: String(tr.step + 1), total: String(SHAPES.length), name: t(`hands.shape.${tr.shape}` as StringKey) })}</h1>
          <p>{t(`hands.how.${tr.shape}` as StringKey)}</p>
          <div className="hands-sides">
            <GestureHand shape={tr.shape} turning={state === 'turn'} />
            {SIDES.map((side) => {
              const { checks, progress } = tr.hands[side]
              return (
                <div key={side}>
                  <b>{t(`hands.${side}Hand`)}{progress >= 1 && ' ✓'}</b>
                  <progress value={progress} max={1} aria-label={t(`hands.${side}Hand`)} />
                  <div className="hands-checks">
                    {progress < 1 && checks.map((c) => (
                      <span key={c.id} className={c.ok ? 'ok' : 'no'}>
                        {c.ok ? '✓' : '✕'} {t(`hands.check.${c.id}` as StringKey)}
                      </span>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="hands-buttons">
            <Toggle checked={tr.anyway} onChange={(v) => { tr.anyway = v; redraw() }} label={t('hands.anyway')} />
            <span>
              {tr.canNext && <button className="btn ghost" onClick={() => { tr.skip(); redraw() }}>{t(SIDES.some((side) => tr.hands[side].progress >= 1) ? 'hands.oneIsEnough' : 'hands.skip')}</button>}{' '}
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
  const [scores] = useState(() => accuracy(training.taught))
  const [failed, setFailed] = useState(false)
  const shapes = SHAPES.filter((s) => scores[s] !== undefined)
  const name = (s: (typeof SHAPES)[number]) => t(`hands.shape.${s}` as StringKey)
  const weak = shapes.filter((s) => scores[s]! < GOOD)
  const save = async () => {
    if (await window.akouo.hands.saveTraining(training.taught)) onClose()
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
