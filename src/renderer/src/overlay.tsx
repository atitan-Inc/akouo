import '@fontsource-variable/dm-sans'
import '@fontsource-variable/inter'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Frame } from '@shared/signs/types'
import type { StatusEvent } from '@shared/types'
import { makeT } from './i18n'
import type { StringKey } from './i18n/en'
import { Recorder, VideoRecorder, chime } from './recorder'
import { CameraStopped, SignCamera, SignStream, TrackerMissing, TrackerStopped } from './signs/reader'
import './overlay.css'

const BARS = 15
const UNSURE_MS = 900
const SHOWN = 24 // letters of signed text that fit in the pill

// The words for what can go wrong while signing. Anything else shows the system's own message.
const SIGNING_PROBLEMS: [new () => Error, StringKey][] = [
  [TrackerMissing, 'sign.trackerMissing'],
  [CameraStopped, 'sign.cameraStopped'],
  [TrackerStopped, 'sign.trackerStopped']
]

type Signing = { camera: SignCamera; stream: SignStream; startedAt: number }

function Overlay() {
  const [status, setStatus] = useState<StatusEvent>({ state: 'idle' })
  const [levels, setLevels] = useState<number[]>(Array(BARS).fill(0.08))
  const recorder = useRef(new Recorder())
  const camera = useRef(new VideoRecorder())
  const preview = useRef<HTMLVideoElement>(null)
  const [watching, setWatching] = useState(false)
  const signing = useRef<Signing | null>(null)
  const [signed, setSigned] = useState('')
  const [unsure, setUnsure] = useState(false)
  const unsureTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [language, setLanguage] = useState('en')
  const t = makeT(language)
  const words = useRef(t) // for the handlers below, which are set up once
  words.current = t
  const sounds = useRef(true)
  const raf = useRef(0)

  useEffect(() => {
    const api = window.akouo
    void api.settings.get().then((s) => setLanguage(s.uiLanguage))
    // Turns the signing camera off and forgets what was on screen.
    const endSigning = () => {
      signing.current?.camera.stop()
      signing.current = null
      clearTimeout(unsureTimer.current)
      setUnsure(false)
      setWatching(false)
    }
    const offs = [
      api.settings.onChange((s) => setLanguage(s.uiLanguage)),
      api.recorder.onStartSigning(async ({ cameraId, library }) => {
        endSigning()
        setSigned('')
        const session = { camera: new SignCamera(), stream: new SignStream(library), startedAt: performance.now() }
        signing.current = session
        const failed = async (e: Error) => {
          if (signing.current !== session) return // stopped or cancelled meanwhile
          endSigning()
          const known = SIGNING_PROBLEMS.find(([problem]) => e instanceof problem)
          await api.recorder.fail(known ? words.current(known[1]) : e.message)
        }
        const read = (frame: Frame) => {
          const result = session.stream.push(frame)
          if (result.added) {
            setSigned(session.stream.text())
            setUnsure(false)
          }
          if (result.unsure) {
            clearTimeout(unsureTimer.current)
            setUnsure(true)
            unsureTimer.current = setTimeout(() => setUnsure(false), UNSURE_MS)
          }
        }
        try {
          const stream = await session.camera.start(cameraId, read, failed)
          if (signing.current !== session) return
          setWatching(true)
          if (preview.current) preview.current.srcObject = stream
        } catch (e) {
          await failed(e as Error)
        }
      }),
      // Every stop is answered, even with nothing: akouo is waiting for it.
      api.recorder.onStopSigning(async () => {
        const session = signing.current
        endSigning()
        session?.stream.finish() // the sign still being made counts too
        await api.recorder.submitSigned(
          session?.stream.text() ?? '',
          session ? performance.now() - session.startedAt : 0,
          session?.stream.usedIds() ?? []
        )
      }),
      api.dictation.onStatus(setStatus),
      api.recorder.onStart(async ({ microphoneId, playSounds }) => {
        sounds.current = playSounds
        try {
          await recorder.current.start(microphoneId)
          if (playSounds) chime('start')
          const tick = () => {
            const l = recorder.current.level()
            setLevels((prev) => [...prev.slice(1), Math.max(0.08, l)])
            raf.current = requestAnimationFrame(tick)
          }
          tick()
        } catch (e) {
          await api.recorder.fail((e as Error).message)
        }
      }),
      api.recorder.onStop(async () => {
        cancelAnimationFrame(raf.current)
        if (sounds.current) chime('stop')
        const { wav, durationMs, level } = await recorder.current.stop()
        await api.recorder.submit(wav, durationMs, level)
      }),
      api.recorder.onStartVideo(async ({ cameraId, playSounds }) => {
        sounds.current = playSounds
        try {
          const stream = await camera.current.start(cameraId)
          setWatching(true)
          if (preview.current) preview.current.srcObject = stream
          if (playSounds) chime('start')
        } catch (e) {
          setWatching(false)
          await api.recorder.fail((e as Error).message)
        }
      }),
      api.recorder.onStopVideo(async () => {
        if (sounds.current) chime('stop')
        setWatching(false)
        const { video, mime, durationMs, cropped, frames } = await camera.current.stop()
        await api.recorder.submitVideo(video, mime, durationMs, cropped, frames)
      }),
      api.recorder.onCancel(async () => {
        cancelAnimationFrame(raf.current)
        await recorder.current.cancel()
        camera.current.cancel()
        endSigning()
      })
    ]
    return () => {
      endSigning()
      offs.forEach((off) => off())
    }
  }, [])

  const { state } = status
  // How long akouo has been working on this one, so a long wait doesn't look stuck.
  const working = state === 'transcribing' || state === 'cleaning'
  const [since, setSince] = useState(0)
  const [, tick] = useState(0)
  useEffect(() => {
    if (!working) return
    setSince(Date.now())
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [working])
  const seconds = working && since ? Math.floor((Date.now() - since) / 1000) : 0
  const waitLabel = status.silent
    ? `${seconds >= 20 ? 'Still reading lips' : 'Reading lips'}… ${seconds}s`
    : seconds >= 3
      ? `${seconds >= 10 ? 'Still working' : 'Working'}… ${seconds}s`
      : ''
  // Keeps the preview attached when the pill re-renders.
  useEffect(() => {
    const live = signing.current?.camera.stream ?? camera.current.stream
    if (preview.current && live && preview.current.srcObject !== live) preview.current.srcObject = live
  })
  return (
    <div className={`pill pill-${state}${status.silent || status.signing ? ' pill-camera' : ''}`}>
      {state === 'recording' && status.silent && (
        <div className="silent">
          <video ref={preview} className={`cam ${watching ? 'on' : ''}`} autoPlay muted playsInline />
          <span className="label">Silent · reading lips</span>
        </div>
      )}
      {state === 'recording' && status.signing && (
        <div className="silent">
          <video ref={preview} className={`cam ${watching ? 'on' : ''}`} autoPlay muted playsInline />
          {/* the end of the text, which is the part being signed now */}
          <span className="label">{unsure ? t('sign.unsure') : signed.length > SHOWN ? `…${signed.slice(-SHOWN)}` : signed || t('sign.pill')}</span>
        </div>
      )}
      {state === 'recording' && !status.silent && !status.signing && (
        <div className="bars">
          {levels.map((l, i) => (
            <span key={i} style={{ height: `${Math.round(6 + l * 26)}px` }} />
          ))}
        </div>
      )}
      {working && (
        <div className="working">
          <span className="dot" />
          <span className="dot" />
          <span className="dot" />
          {(waitLabel || status.message) && <span className="label small wait">{status.message ? `${status.message} ${seconds}s` : waitLabel}</span>}
        </div>
      )}
      {state === 'done' && <div className="label">✓ {(status.text ?? '').slice(0, 26)}{(status.text ?? '').length > 26 ? '…' : ''}</div>}
      {(state === 'error' || state === 'idle') && status.message && <div className="label small">{status.message}</div>}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Overlay />)
