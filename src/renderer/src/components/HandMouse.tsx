// Settings → Hand mouse
import { useEffect, useState } from 'react'
import { BOTH_GESTURES, GESTURES, canHold, choices, holdFor, mapFor, rebind, shapeOf, sidesOf, steerWith, type Action, type Binding, type Facing, type HandsSettings, type Preset, type Side } from '@shared/hands/map'
import type { HandsFrame, HandsStatus } from '@shared/hands/messages'
import { useT } from '../i18n'
import type { StringKey } from '../i18n/en'
import { Group, Section } from '../pages/Settings'
import { shortcutLabel, useApp } from '../state'
import { sameShortcut, usedForDictation } from '@shared/signs/library'
import { ShortcutInput, shortcutProblem } from './KeyInputs'
import { GestureHand, effectOf, labelOf } from './GestureHand'
import { HandTraining } from './HandTraining'
import { Notice, Row, Select, Toggle } from './ui'

/** Whether a hand is making this gesture right now. */
export function making({ gesture, hand, facing }: Binding, f: HandsFrame | null): boolean {
  if (hand === 'both') return f?.shapes.left === 'pinchIndex' && f.shapes.right === 'pinchIndex'
  const shape = f?.shapes[hand]
  if (!f || !shape) return false
  const palm = f.hands.find((h) => h.side === hand)?.palm
  if (facing && palm !== undefined && (facing === 'palm') !== palm) return false
  if (gesture === 'thumbSide') return shape === 'thumb' && f.scrolling[hand]
  if (gesture === 'thumbUp') return shape === 'thumb' && !f.scrolling[hand]
  return shape === shapeOf(gesture)
}

export function useActionLabel(): (a: Action) => string {
  const t = useT()
  return (a) => {
    if (a.kind === 'keys') return shortcutLabel(a.keys, window.akouo.app.platform)
    if (a.kind === 'app' && a.name) return t('hands.do.open', { name: a.name })
    if (a.kind === 'dictate' && a.hold) return t('hands.do.dictateHold')
    return t((a.kind === 'button' ? `hands.do.${a.button}` : `hands.do.${a.kind}`) as StringKey)
  }
}

function CameraRow({ h, set }: { h: HandsSettings; set: (patch: Partial<HandsSettings>) => void }) {
  const t = useT()
  const [names, setNames] = useState<string[]>([])
  useEffect(() => {
    navigator.mediaDevices
      .enumerateDevices()
      .then((d) => setNames([...new Set(d.filter((x) => x.kind === 'videoinput' && x.label).map((x) => x.label))]))
      .catch(() => {})
  }, [])
  const options = [...new Set([...names, h.cameraName].filter(Boolean))]
  return (
    <Row label={t('sign.camera')}>
      <Select value={h.cameraName} options={[{ value: '', label: t('silent.cameraDefault') }, ...options.map((n) => ({ value: n, label: n }))]} onChange={(cameraName) => set({ cameraName })} />
    </Row>
  )
}

// Set when the shortcut is pressed before training, so the page opens on it as the switch would.
let trainAsked = false
export function askTraining() {
  trainAsked = true
}

function ShortcutRow() {
  const t = useT()
  const { settings: s, update } = useApp()
  const { hotkey } = s.hands
  const [ok, setOk] = useState(true)
  const clash = (key: string) => usedForDictation(key, s) || sameShortcut(key, s.signing.hotkey)
  useEffect(() => {
    const check = () => void window.akouo.app.handsShortcutOk().then(setOk)
    check()
    return window.akouo.engine.onHotkeys(check)
  }, [hotkey, s.signing.hotkey, s.toggleHotkey, s.silent.hotkey])
  const save = async (next: string) => {
    if (next && clash(next)) return t('sign.shortcutClash')
    await update({ hands: { ...s.hands, hotkey: next } })
    const works = await window.akouo.app.handsShortcutOk()
    setOk(works)
    return works
  }
  return (
    <>
      <Row label={t('sign.shortcut')} hint={t('hands.shortcutHint')}>
        <ShortcutInput chord value={hotkey} onChange={save} />
        {hotkey && (
          <button className="link" onClick={() => void save('')}>
            {t('hands.shortcutRemove')}
          </button>
        )}
      </Row>
      {!ok && <Notice kind="warn">{t(clash(hotkey) ? 'sign.shortcutClash' : shortcutProblem(hotkey))}</Notice>}
    </>
  )
}

export function HandMouseSection() {
  const t = useT()
  const { settings: s, update } = useApp()
  const h = s.hands
  const { platform } = window.akouo.app
  const [status, setStatus] = useState<HandsStatus | null>(null)
  const [training, setTraining] = useState(trainAsked)
  useEffect(() => {
    trainAsked = false
  }, [])
  const [editing, setEditing] = useState('')
  const [frame, setFrame] = useState<HandsFrame | null>(null)
  const set = (patch: Partial<HandsSettings>) => update({ hands: { ...h, ...patch } })

  useEffect(() => {
    void window.akouo.hands.status().then(setStatus)
    return window.akouo.hands.onStatus(setStatus)
  }, [])

  // Shows the gestures being made, but only while hand mouse has the camera on anyway.
  const looking = h.enabled && !!status?.trained && !training
  useEffect(() => {
    if (!looking) return
    const look = () => void window.akouo.hands.watch(document.hidden ? 'off' : 'look')
    const off = window.akouo.hands.onFrame(setFrame)
    look()
    document.addEventListener('visibilitychange', look)
    return () => {
      off()
      setFrame(null)
      document.removeEventListener('visibilitychange', look)
      void window.akouo.hands.watch('off')
    }
  }, [looking])

  const endTraining = () => {
    setTraining(false)
    void window.akouo.hands.watch('off')
    void window.akouo.hands.status().then((now) => {
      setStatus(now)
      if (now.trained && !status?.trained) void set({ enabled: true })
    })
  }
  const turn = (on: boolean) => (on && !status?.trained ? setTraining(true) : void set({ enabled: on }))

  if (status && !status.available) {
    return (
      <Section title={t('hands.title')} subtitle={t('hands.subtitle')}>
        <Notice>{platform === 'linux' ? t('hands.notHere') : t('hands.noHelper', { command: platform === 'win32' ? 'setup:windows' : 'setup:apple' })}</Notice>
      </Section>
    )
  }
  const map = mapFor(h)
  const hands: Binding['hand'][] = h.steering === 'left' ? ['right', 'left', 'both'] : ['left', 'right', 'both']
  return (
    <Section title={t('hands.title')} subtitle={t('hands.subtitle')}>
      <Group>
        <Row label={t('hands.enable')} hint={status?.trained ? undefined : t('hands.needsTraining')}>
          <Toggle checked={h.enabled && !!status?.trained} onChange={turn} />
        </Row>
        <ShortcutRow />
        {h.enabled && status && !status.accessibility && (
          <Notice kind="warn">
            {t('hands.accessibility')}{' '}
            <button className="link" onClick={() => void window.akouo.app.requestAccessibility()}>{t('hands.allow')}</button>
          </Notice>
        )}
        {status?.error && <Notice kind="error">{t(status.error !== 'camera' ? 'hands.helperError' : platform === 'win32' ? 'hands.cameraErrorWindows' : 'hands.cameraError')}</Notice>}
        <Row label={t('hands.training')} hint={t(status?.trained ? 'hands.trained' : 'hands.trainHint')}>
          <button className="btn ghost small" onClick={() => setTraining(true)}>{t(status?.trained ? 'hands.trainAgain' : 'hands.train')}</button>
        </Row>
      </Group>
      <Group title={t('hands.feel')}>
        <Row label={t('hands.preset')} hint={h.preset === 'custom' ? undefined : t(`hands.preset.${h.preset}.hint` as StringKey)}>
          <Select<Preset | 'custom'>
            value={h.preset}
            options={[
              { value: 'twoHands', label: t('hands.preset.twoHands') },
              { value: 'oneHand', label: t('hands.preset.oneHand') },
              ...(h.preset === 'custom' ? [{ value: 'custom' as const, label: t('hands.preset.custom') }] : [])
            ]}
            onChange={(preset) => set({ preset })}
          />
        </Row>
        <Row label={t('hands.steering')}>
          <Select<Side> value={h.steering} options={[{ value: 'right', label: t('hands.right') }, { value: 'left', label: t('hands.left') }]} onChange={(steering) => update({ hands: steerWith(h, steering) })} />
        </Row>
        <Row label={t('hands.speed')}>
          <input type="range" min={0.3} max={2.5} step={0.1} value={h.speed} aria-label={t('hands.speed')} onChange={(e) => set({ speed: Number(e.target.value) })} />
        </Row>
        <Row label={t('hands.snap')} hint={t('hands.snapHint')}>
          <Toggle checked={h.snap} onChange={(snap) => set({ snap })} />
        </Row>
        <CameraRow h={h} set={set} />
      </Group>
      <div className="hands-maps">
        {hands.map((hand) => (
          <Group key={hand} title={t(`hands.${hand}Hand` as StringKey)}>
            {(hand === 'both' ? BOTH_GESTURES : GESTURES).flatMap((gesture) => sidesOf(map, hand, gesture)).map((binding) => {
              const { gesture } = binding
              const name = (b: Binding) => `${b.hand} ${b.gesture} ${b.facing ?? ''}`
              const id = name(binding)
              return (
                <GestureRow
                  key={id}
                  binding={binding}
                  on={making(binding, frame)}
                  open={editing === id}
                  taught={!status?.trained || status.shapes.includes(shapeOf(gesture))}
                  onOpen={() => setEditing(editing === id ? '' : id)}
                  onChange={(b) => {
                    setEditing(name(b)) // stays open when it is split by side
                    void update({ hands: rebind(h, b) })
                  }}
                />
              )
            })}
          </Group>
        ))}
      </div>
      {training && <HandTraining onClose={endTraining} />}
    </Section>
  )
}

const same = (a: Action, b: Action) => a.kind === b.kind && (a.kind !== 'button' || a.button === (b as typeof a).button) && (a.kind !== 'dictate' || !a.hold === !(b as typeof a).hold)

function GestureRow({ binding: b, on, open, onOpen, taught, onChange }: { binding: Binding; on: boolean; open: boolean; taught: boolean; onOpen: () => void; onChange: (b: Binding) => void }) {
  const t = useT()
  const label = useActionLabel()
  const { action, gesture } = b
  const nothing = gesture === 'fist' ? t('hands.do.pause') : t('hands.do.none')
  return (
    <>
      <button className={`hands-gesture ${on ? 'on' : ''} ${action.kind === 'none' ? 'unset' : ''}`} aria-expanded={open} onClick={onOpen}>
        <GestureHand gesture={gesture} side={b.hand === 'left' ? 'left' : 'right'} back={b.facing === 'back'} icon />
        <span>{t(`hands.gesture.${gesture}` as StringKey)}{b.facing && `, ${t(`hands.${b.facing}`)}`}</span>
        <b>{action.kind === 'none' ? nothing : label(action)}</b>
      </button>
      {open && <GestureEditor binding={b} nothing={nothing} taught={taught} onChange={onChange} />}
    </>
  )
}

function GestureEditor({ binding: b, nothing, taught, onChange }: { binding: Binding; nothing: string; taught: boolean; onChange: (b: Binding) => void }) {
  const t = useT()
  const label = useActionLabel()
  const { settings: s } = useApp()
  const [desktops, setDesktops] = useState(true)
  const { action, gesture } = b
  const keys = action.kind === 'keys' ? action.keys : ''
  const desktopKeys = keys === 'Control+Left' || keys === 'Control+Right'
  useEffect(() => {
    if (desktopKeys) void window.akouo.hands.desktopKeys().then(setDesktops)
  }, [desktopKeys])

  const options = choices(gesture)
  const pinch = gesture === 'pinchIndex' || gesture === 'pinchMiddle'
  const waits = action.kind !== 'none' && action.kind !== 'move' && !(action.kind === 'scroll' && gesture === 'twoFingers') && canHold(gesture)
  const seconds = holdFor(b) / 1000
  const firmness = b.firmness ?? 1
  const side = b.hand === 'left' ? 'left' : 'right'
  return (
    <div className="hands-editor">
      <GestureHand gesture={gesture} side={side} back={b.facing === 'back'} effect={effectOf(b)} label={labelOf(action, label(action))} />
      <label>
        {t('hands.action')}
        <Select
          value={action.kind === 'keys' || action.kind === 'app' ? action.kind : String(options.findIndex((o) => same(o, action)))}
          options={[
            ...options.map((o, i) => ({ value: String(i), label: o.kind === 'none' ? nothing : label(o) })),
            ...(gesture === 'bothPinch' ? [] : [{ value: 'keys', label: t('hands.do.keys') }, { value: 'app', label: t('hands.do.app') }])
          ]}
          // A new action starts with its own usual wait.
          onChange={(v) => onChange({ ...b, holdMs: undefined, action: v === 'keys' ? { kind: 'keys', keys: '' } : v === 'app' ? { kind: 'app', path: '', name: '' } : options[Number(v)] })}
        />
      </label>
      {!taught && action.kind !== 'none' && <Notice kind="warn">{t('hands.untaught')}</Notice>}
      {b.hand !== 'both' && (action.kind !== 'none' || b.facing) && (
        <label>
          {t('hands.facing')}
          <Select<Facing | ''>
            value={b.facing ?? ''}
            options={[{ value: '', label: t('hands.facing.any') }, { value: 'palm', label: t('hands.facing.palm') }, { value: 'back', label: t('hands.facing.back') }]}
            onChange={(v) => onChange({ ...b, facing: v || undefined })}
          />
        </label>
      )}
      {action.kind === 'app' && (
        <label>
          {t('hands.app')}
          <button className="btn ghost small" onClick={async () => { const app = await window.akouo.hands.pickApp(); if (app) onChange({ ...b, action: { kind: 'app', ...app } }) }}>
            {action.name || t('hands.chooseApp')}
          </button>
        </label>
      )}
      {action.kind === 'keys' && (
        <label>
          {t('hands.keys')}
          <ShortcutInput any value={keys} onChange={async (pressed) => (onChange({ ...b, action: { ...action, keys: pressed } }), true)} />
        </label>
      )}
      {action.kind === 'keys' && canHold(gesture) && (
        <label>
          {t('hands.press')}
          <Select
            value={action.hold ? 'hold' : 'once'}
            options={[{ value: 'once', label: t('hands.press.once') }, { value: 'hold', label: t('hands.press.hold') }]}
            onChange={(v) => onChange({ ...b, action: { ...action, hold: v === 'hold' } })}
          />
        </label>
      )}
      {keys && (usedForDictation(keys, s) || sameShortcut(keys, s.signing.hotkey) || sameShortcut(keys, s.hands.hotkey)) && <Notice kind="warn">{t('hands.ownShortcut')}</Notice>}
      {desktopKeys && !desktops && <Notice kind="warn">{t('hands.desktopsOff')}</Notice>}
      {pinch && action.kind !== 'none' && (
        <label>
          {t('hands.firmness')}
          <span>
            {t('hands.light')} <input type="range" min={0.6} max={2} step={0.1} value={firmness} onChange={(e) => onChange({ ...b, firmness: Number(e.target.value) })} /> {t('hands.firm')}
          </span>
        </label>
      )}
      {waits && (
        <label>
          {t('hands.holdFor')}
          <span>
            <input type="range" min={action.kind === 'dictate' ? 0.2 : 0} max={1.5} step={0.05} value={seconds} onChange={(e) => onChange({ ...b, holdMs: Math.round(Number(e.target.value) * 1000) })} />{' '}
            {t('hands.seconds', { n: seconds.toFixed(2) })}
          </span>
        </label>
      )}
      {action.kind === 'move' && gesture === 'palm' && <p className="muted small">{t('hands.palmMoveHint')}</p>}
      {action.kind === 'window' && <p className="muted small">{t('hands.windowHint')}</p>}
      {action.kind === 'dictate' && !action.hold && (
        <>
          <div className="hands-after">
            <figure><GestureHand gesture="fist" effect="finish" side={side} /><figcaption>{t('hands.finish')}</figcaption></figure>
            <figure><GestureHand gesture="wave" side={side} /><figcaption>{t('hands.wave')}</figcaption></figure>
          </div>
          <p className="muted small">{t('hands.dictateHint')}</p>
        </>
      )}
    </div>
  )
}
