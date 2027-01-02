// Settings → Signing: turn signing on, teach the alphabet and your own signs, and move them.
// The camera is on only while a panel below is open. Only hand points are read from it.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ALPHABET,
  MAX_SIGNS,
  MOST_TAUGHT_EXAMPLES,
  MOVING_LETTERS,
  TAUGHT_EXAMPLES,
  daysAgo,
  lettersTaught,
  lettersToSetUp,
  removeSign,
  renameSign,
  sameShortcut,
  teachState,
  upsertSign,
  usedForDictation
} from '@shared/signs/library'
import { MIN_EXAMPLES } from '@shared/signs/match'
import { recognise, toExample } from '@shared/signs/recognise'
import type { Example, Frame, Library, Sign } from '@shared/signs/types'
import { useT } from '../i18n'
import type { StringKey } from '../i18n/en'
import { useApp } from '../state'
import { ExampleCapture, SignCamera, problemKey } from '../signs/reader'
import { Group, Section } from '../pages/Settings'
import { CameraSelect } from './CameraSelect'
import { ShortcutInput, shortcutProblem } from './KeyInputs'
import { Notice, Row, Toggle } from './ui'

const TRACE_MS = 10_000

type Panel =
  | { kind: 'teach'; editing?: Sign }
  | { kind: 'alphabet'; letters: string[]; session: number }
  | { kind: 'trace' }
  | null

/** The message of an error, without the words Electron puts in front of one from the main process. */
function plain(e: unknown): string {
  return (e as Error).message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
}

/**
 * The taught signs, and changes to them. Each change reads the saved signs again just before it,
 * one change at a time, so nothing saved elsewhere is written over.
 */
function useSigns() {
  const [library, setLibrary] = useState<Library | null>(null)
  const [problem, setProblem] = useState('') // about the signs file itself
  const [error, setError] = useState('')
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const inTurn = useCallback(<R,>(task: () => Promise<R>): Promise<R> => {
    const done = queue.current.then(task)
    queue.current = done.catch(() => {})
    return done
  }, [])

  // A file that was set aside is reported only once, so what was said about it stays on screen.
  const reload = useCallback(async () => {
    const saved = await window.akouo.signs.get()
    setLibrary(saved.library)
    if (saved.problem) setProblem(saved.problem)
  }, [])
  useEffect(() => {
    reload().catch((e) => setError(plain(e)))
  }, [reload])

  /** True if the change was saved. If not, the screen keeps showing what really is saved. */
  const edit = (change: (lib: Library) => Library): Promise<boolean> =>
    inTurn(async () => {
      setError('')
      try {
        const saved = await window.akouo.signs.get()
        const next = change(saved.library)
        await window.akouo.signs.save(next)
        setLibrary(next)
        setProblem(saved.problem ?? '') // saving worked, so an earlier problem is over
        return true
      } catch (e) {
        setError(plain(e))
        await reload().catch(() => {})
        return false
      }
    })

  return { library, setLibrary, problem, setProblem, error, setError, edit, inTurn }
}

/** Whether this is still on screen, so a save that finishes late doesn't close something else. */
function useShown() {
  const shown = useRef(true)
  useEffect(() => {
    shown.current = true
    return () => {
      shown.current = false
    }
  }, [])
  return shown
}

/** The camera, on for as long as this is on screen. `onFrame` is told about the hands in it. */
function SignVideo({ onFrame }: { onFrame: (f: Frame) => void }) {
  const t = useT()
  const { settings: s } = useApp()
  const preview = useRef<HTMLVideoElement>(null)
  const latest = useRef(onFrame)
  latest.current = onFrame
  const [on, setOn] = useState(false)
  const [problem, setProblem] = useState<StringKey | null>(null)

  useEffect(() => {
    const camera = new SignCamera()
    let open = true
    const failed = (e: unknown) => {
      if (!open) return
      setOn(false)
      setProblem(problemKey(e))
    }
    setProblem(null)
    camera
      .start(s.silent.cameraId, (f) => latest.current(f), failed)
      .then((stream) => {
        if (!open || !preview.current || !camera.stream) return
        preview.current.srcObject = stream
        setOn(true)
      })
      .catch(failed)
    return () => {
      open = false
      camera.stop()
      setOn(false)
    }
  }, [s.silent.cameraId])

  return (
    <>
      <video ref={preview} className={`signing-cam ${on ? 'on' : ''}`} autoPlay muted playsInline />
      {problem && <Notice kind="error">{t(problem)}</Notice>}
    </>
  )
}

/** Teaches one sign, or teaches it again: sign it 3 to 5 times, try it, save it. */
function TeachPanel({
  library,
  editing,
  edit,
  onClose
}: {
  library: Library
  editing?: Sign
  edit: (change: (lib: Library) => Library) => Promise<boolean>
  onClose: () => void
}) {
  const t = useT()
  const [text, setText] = useState(editing?.text ?? '')
  const [examples, setExamples] = useState<Example[]>([])
  const [trying, setTrying] = useState(false)
  const [read, setRead] = useState<string | null>(null) // what "Try it" last read; '' is not sure
  const [saving, setSaving] = useState(false)
  const shown = useShown()
  const capture = useRef(new ExampleCapture())
  const taught = { id: editing?.id, text, kind: 'sign' as const }
  const { enough, clash } = teachState(examples, library, taught)

  /** The signs as they would be with this one saved, which is what "Try it" reads against. */
  const withThisSign = (): Library => {
    if (examples.length < MIN_EXAMPLES) return library
    try {
      return upsertSign(library, { ...taught, text: text.trim() || t('sign.thisSign'), examples }, Date.now())
    } catch {
      return library // for example, the list is full
    }
  }

  const onFrame = (frame: Frame) => {
    const cut = capture.current.cut(frame)
    if (!cut) return
    if (trying) return setRead(recognise(withThisSign(), cut)?.sign.text ?? '')
    const example = toExample(taught, cut)
    if (example) setExamples((list) => (list.length < MOST_TAUGHT_EXAMPLES ? [...list, example] : list))
  }

  const save = async () => {
    setSaving(true)
    const saved = await edit((lib) => upsertSign(lib, { ...taught, examples }, Date.now()))
    setSaving(false)
    if (saved && shown.current) onClose()
  }

  return (
    <div className="signing-panel">
      <label className="signing-text">
        <div>{t('sign.whatType')}</div>
        <input type="text" value={text} autoFocus maxLength={200} onChange={(e) => setText(e.target.value)} />
      </label>
      <SignVideo onFrame={onFrame} />
      <div className="muted small">{trying ? t('sign.tryHint') : t('sign.signIt')}</div>
      <div className="signing-count" role="status">
        {trying
          ? read !== null && t('sign.reads', { text: read || t('sign.unsure') })
          : t('sign.count', { n: examples.length, min: TAUGHT_EXAMPLES, max: MOST_TAUGHT_EXAMPLES })}
      </div>
      {clash && (
        <Notice kind="warn">
          {clash.kind === 'letter' ? t('sign.clashLetter', { letter: clash.text.toUpperCase() }) : t('sign.clash', { text: clash.text })}
        </Notice>
      )}
      <div className="button-row">
        <button className="btn small" onClick={save} disabled={!enough || saving}>
          {t('sign.save')}
        </button>
        <button
          className="btn ghost small"
          onClick={() => {
            setTrying(!trying)
            setRead(null)
          }}
        >
          {t(trying ? 'sign.stopTrying' : 'sign.tryIt')}
        </button>
        <button className="btn ghost small" onClick={() => setExamples((list) => list.slice(0, -1))} disabled={trying || !examples.length}>
          {t('sign.removeLast')}
        </button>
        <button className="btn ghost small" onClick={onClose}>
          {t('sign.cancel')}
        </button>
      </div>
    </div>
  )
}

/** Teaches letters one after another: each is held, or for J and Z made, 3 times, then saved. */
function AlphabetPanel({
  letters,
  edit,
  onDone,
  onClose
}: {
  letters: string[]
  edit: (change: (lib: Library) => Library) => Promise<boolean>
  onDone: (saved: boolean) => void // the last letter was saved, or skipped
  onClose: () => void
}) {
  const t = useT()
  const shown = useShown()
  const [at, setAt] = useState(0)
  const [examples, setExamples] = useState<Example[]>([])
  const capture = useRef(new ExampleCapture()) // kept from letter to letter, so a hand still held is not counted twice
  const letter = letters[at]
  const full = examples.length >= TAUGHT_EXAMPLES // being saved

  const onFrame = (frame: Frame) => {
    const example = capture.current.push(frame, { kind: 'letter', text: letter })
    if (example) setExamples((list) => (list.length < TAUGHT_EXAMPLES ? [...list, example] : list))
  }

  const next = (saved: boolean) => {
    setExamples([])
    if (at + 1 < letters.length) setAt(at + 1)
    else onDone(saved)
  }

  // Skip and Redo: what the hand is doing now was meant for the letter as it was.
  const skip = () => {
    capture.current.restart()
    next(false)
  }
  const redo = () => {
    capture.current.restart()
    setExamples([])
  }

  useEffect(() => {
    if (!full) return
    void edit((lib) => upsertSign(lib, { text: letter, kind: 'letter', examples }, Date.now())).then((saved) => {
      if (!shown.current) return
      if (saved) next(true)
      else setExamples([])
    })
  }, [full])

  const big = letter.toUpperCase()
  return (
    <div className="signing-panel">
      <div className="signing-letter">{big}</div>
      <div>{t(MOVING_LETTERS.includes(letter) ? 'sign.moveLetter' : 'sign.holdLetter', { letter: big })}</div>
      <SignVideo onFrame={onFrame} />
      <div className="signing-count" role="status">
        {t('sign.letterCount', { n: examples.length, total: TAUGHT_EXAMPLES })}
      </div>
      <div className="button-row">
        <button className="btn ghost small" onClick={skip} disabled={full}>
          {t('sign.skip')}
        </button>
        <button className="btn ghost small" onClick={redo} disabled={full}>
          {t('sign.redo')}
        </button>
        <button className="btn ghost small" onClick={onClose}>
          {t('sign.close')}
        </button>
      </div>
    </div>
  )
}

/** For development: saves 10 seconds of hand points to test against. */
function TracePanel({ onClose }: { onClose: () => void }) {
  const t = useT()
  const frames = useRef<Frame[]>([])
  const finished = useRef(false)
  const [started, setStarted] = useState(false)
  const [path, setPath] = useState('')
  const [error, setError] = useState('')

  const onFrame = (frame: Frame) => {
    if (finished.current) return
    frames.current.push(frame)
    setStarted(true)
    if (frame.t - frames.current[0].t < TRACE_MS) return
    finished.current = true
    window.akouo.signs.saveTrace(frames.current).then(setPath, (e) => setError(plain(e)))
  }

  return (
    <div className="signing-panel">
      {!path && !error && <SignVideo onFrame={onFrame} />}
      {started && !path && !error && <div role="status">{t('sign.tracing')}</div>}
      {path && <Notice kind="ok">{t('sign.traced', { path })}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="button-row">
        <button className="btn ghost small" onClick={onClose}>
          {t('sign.close')}
        </button>
      </div>
    </div>
  )
}

/** One taught sign in the list. */
function SignRow({
  sign,
  onTeach,
  onRename,
  onDelete
}: {
  sign: Sign
  onTeach: () => void
  onRename: (text: string) => Promise<boolean>
  onDelete: () => void
}) {
  const t = useT()
  const [draft, setDraft] = useState<string | null>(null) // the new text while renaming
  const name = sign.kind === 'letter' ? t('sign.letterName', { letter: sign.text.toUpperCase() }) : sign.text
  const count = sign.examples.length === 1 ? t('sign.oneExample') : t('sign.examples', { n: sign.examples.length })
  const days = sign.lastUsedAt === undefined ? null : daysAgo(sign.lastUsedAt, Date.now())
  const used =
    days === null ? t('sign.notUsed') : days === 0 ? t('sign.usedToday') : days === 1 ? t('sign.usedYesterday') : t('sign.usedDaysAgo', { n: days })

  const rename = async () => {
    if (await onRename(draft ?? '')) setDraft(null)
  }

  if (draft !== null)
    return (
      <div className="row">
        <div className="row-label">
          <input
            type="text"
            value={draft}
            autoFocus
            maxLength={200}
            aria-label={t('sign.renameLabel')}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void rename()
              if (e.key === 'Escape') setDraft(null)
            }}
          />
        </div>
        <div className="row-control button-row">
          <button className="btn small" onClick={rename}>
            {t('sign.save')}
          </button>
          <button className="btn ghost small" onClick={() => setDraft(null)}>
            {t('sign.cancel')}
          </button>
        </div>
      </div>
    )

  return (
    <Row label={name} hint={`${count} · ${used}`}>
      <div className="button-row">
        <button className="btn ghost small" onClick={onTeach}>
          {t('sign.teachAgain')}
        </button>
        {/* a letter renamed onto another would replace it, so letters are only taught again */}
        {sign.kind === 'sign' && (
          <button className="btn ghost small" onClick={() => setDraft(sign.text)}>
            {t('sign.rename')}
          </button>
        )}
        <button className="btn ghost small danger" onClick={onDelete}>
          {t('sign.delete')}
        </button>
      </div>
    </Row>
  )
}

export function SigningSection() {
  const t = useT()
  const { settings: s, update } = useApp()
  const { library, setLibrary, problem, setProblem, error, setError, edit, inTurn } = useSigns()
  const [panel, setPanel] = useState<Panel>(null)
  const [shortcutOk, setShortcutOk] = useState(true)
  const [done, setDone] = useState('') // the last thing that worked, such as an export
  const [area, setArea] = useState<'alphabet' | 'signs' | 'move'>('signs') // where to show what happened
  const sessions = useRef(0)
  const enabled = s.signing.enabled

  useEffect(() => {
    const check = () => void window.akouo.app.signingShortcutOk().then(setShortcutOk)
    check()
    return window.akouo.engine.onHotkeys(check) // such as once Accessibility is allowed
  }, [enabled, s.signing.hotkey, s.toggleHotkey, s.silent.hotkey, s.hands.hotkey])

  // Closing akouo's window only hides it. Where the system says the page is hidden, close the
  // panel, which turns the camera off.
  useEffect(() => {
    const hidden = () => document.hidden && setPanel(null)
    document.addEventListener('visibilitychange', hidden)
    return () => document.removeEventListener('visibilitychange', hidden)
  }, [])

  const open = (next: Panel) => {
    setError('')
    setDone('')
    setPanel(next)
  }
  const teachLetters = (letters: string[]) => {
    setArea('alphabet')
    open({ kind: 'alphabet', letters, session: ++sessions.current })
  }
  const teachSign = (editing?: Sign) => {
    setArea('signs')
    open({ kind: 'teach', editing })
  }
  const teachAgain = (sign: Sign) => (sign.kind === 'letter' ? teachLetters([sign.text]) : teachSign(sign))
  // A teach panel for a sign that is renamed or deleted would save the old one back, so close it.
  const closeTeaching = (id: string) => setPanel((p) => (p?.kind === 'teach' && p.editing?.id === id ? null : p))

  const setSigning = (patch: Partial<typeof s.signing>) => update({ signing: { ...s.signing, ...patch } })
  const setShortcut = async (hotkey: string) => {
    if (usedForDictation(hotkey, s) || sameShortcut(hotkey, s.hands.hotkey)) return t('sign.shortcutClash')
    await setSigning({ hotkey })
    const ok = await window.akouo.app.signingShortcutOk()
    setShortcutOk(ok)
    return ok
  }
  const clashes = usedForDictation(s.signing.hotkey, s) || sameShortcut(s.signing.hotkey, s.hands.hotkey)

  const exportSigns = async () => {
    setArea('move')
    setError('')
    setDone('')
    try {
      const path = await window.akouo.signs.export()
      if (path) setDone(t('sign.exported', { path }))
    } catch (e) {
      // a system error such as "ENOENT: …" means nothing to most people
      const message = plain(e)
      if (/^E[A-Z]+:/.test(message)) {
        console.warn('[signing] the signs were not exported:', e)
        setError(t('sign.exportFailed'))
      } else setError(message)
    }
  }
  const importSigns = async () => {
    if (!confirm(t('sign.importConfirm'))) return
    open(null)
    setArea('move')
    await inTurn(async () => {
      try {
        const result = await window.akouo.signs.import()
        if (result.ok) {
          setLibrary(result.library)
          setProblem('')
          setDone(t('sign.imported'))
        } else if (result.message) setError(result.message)
      } catch (e) {
        setError(plain(e))
      }
    })
  }

  const taught = library ? lettersTaught(library) : []
  const signs = [...(library?.signs ?? [])].sort((a, b) => (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt))
  const full = signs.length >= MAX_SIGNS
  const message = (
    <>
      {error && <Notice kind="error">{error}</Notice>}
      {done && <Notice kind="ok">{done}</Notice>}
    </>
  )

  return (
    <Section title={t('sign.title')} subtitle={t('sign.subtitle')}>
      {problem && <Notice kind="warn">{problem}</Notice>}
      <Group>
        <Row label={t('sign.enable')}>
          <Toggle
            checked={enabled}
            onChange={(on) => {
              open(null)
              void setSigning({ enabled: on })
            }}
          />
        </Row>
      </Group>
      {enabled && !library && error && <Notice kind="error">{error}</Notice>}
      {enabled && library && (
        <>
          <Group title={t('sign.starting')}>
            <Row label={t('sign.shortcut')} hint={t('sign.shortcutHint')}>
              <ShortcutInput chord value={s.signing.hotkey} onChange={setShortcut} />
            </Row>
            {!shortcutOk && <Notice kind="warn">{t(clashes ? 'sign.shortcutClash' : shortcutProblem(s.signing.hotkey))}</Notice>}
            <Row label={t('sign.camera')}>
              <CameraSelect />
            </Row>
          </Group>

          <Group title={t('sign.alphabet')}>
            <Row label={t('sign.lettersCount', { n: taught.length })} hint={t('sign.lettersHint')}>
              <button className="btn ghost small" onClick={() => teachLetters(lettersToSetUp(library))}>
                {t('sign.setUp')}
              </button>
            </Row>
            {panel?.kind === 'alphabet' && (
              <AlphabetPanel
                key={panel.session}
                letters={panel.letters}
                edit={edit}
                onClose={() => open(null)}
                onDone={(saved) => {
                  setPanel(null)
                  if (panel.letters.length > 1) setDone(t('sign.alphabetDone'))
                  else if (saved) setDone(t('sign.letterSaved', { letter: panel.letters[0].toUpperCase() }))
                }}
              />
            )}
            {area === 'alphabet' && message}
            <div className="signing-letters">
              {[...ALPHABET].map((letter) => {
                const known = taught.includes(letter)
                return (
                  <button
                    key={letter}
                    className={known ? 'taught' : ''}
                    aria-label={t(known ? 'sign.letterTaught' : 'sign.letterNew', { letter: letter.toUpperCase() })}
                    onClick={() => teachLetters([letter])}
                  >
                    {letter.toUpperCase()}
                  </button>
                )
              })}
            </div>
          </Group>

          <Group title={t('sign.mySigns')}>
            <Row label={t('sign.newSign')} hint={signs.length ? undefined : t('sign.noSigns')}>
              <button className="btn small" onClick={() => teachSign()} disabled={full}>
                {t('sign.teach')}
              </button>
            </Row>
            {full && <Notice kind="info">{t('sign.full', { n: MAX_SIGNS })}</Notice>}
            {panel?.kind === 'teach' && (
              <TeachPanel key={panel.editing?.id ?? 'new'} library={library} editing={panel.editing} edit={edit} onClose={() => open(null)} />
            )}
            {area === 'signs' && message}
            {signs.map((sign) => (
              <SignRow
                key={sign.id}
                sign={sign}
                onTeach={() => teachAgain(sign)}
                onRename={async (text) => {
                  setArea('signs')
                  setDone('')
                  const saved = await edit((lib) => renameSign(lib, sign.id, text))
                  if (saved && text.trim() !== sign.text) closeTeaching(sign.id)
                  return saved
                }}
                onDelete={() => {
                  const question =
                    sign.kind === 'letter' ? t('sign.deleteLetterConfirm', { letter: sign.text.toUpperCase() }) : t('sign.deleteConfirm', { text: sign.text })
                  if (!confirm(question)) return
                  setArea('signs')
                  setDone('')
                  closeTeaching(sign.id)
                  void edit((lib) => removeSign(lib, sign.id))
                }}
              />
            ))}
          </Group>

          <Group title={t('sign.move')}>
            {area === 'move' && message}
            <Row label={t('sign.exportLabel')} hint={t('sign.exportHint')}>
              <button className="btn ghost small" onClick={exportSigns}>
                {t('sign.export')}
              </button>
            </Row>
            <Row label={t('sign.importLabel')} hint={t('sign.importHint')}>
              <button className="btn ghost small" onClick={importSigns}>
                {t('sign.import')}
              </button>
            </Row>
          </Group>

          {import.meta.env.DEV && (
            <Group title={t('sign.testing')}>
              <Row label={t('sign.traceLabel')} hint={t('sign.traceHint')}>
                <button className="btn ghost small" onClick={() => open({ kind: 'trace' })}>
                  {t('sign.trace')}
                </button>
              </Row>
              {panel?.kind === 'trace' && <TracePanel onClose={() => open(null)} />}
            </Group>
          )}
        </>
      )}
    </Section>
  )
}
