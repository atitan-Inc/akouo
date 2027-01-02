// Settings → Hand mouse
import { useEffect, useState } from 'react'
import { mapFor, type Action, type Binding, type Gesture, type HandsSettings, type Preset, type Side } from '@shared/hands/map'
import type { HandsFrame, HandsStatus } from '@shared/hands/messages'
import { useT } from '../i18n'
import type { StringKey } from '../i18n/en'
import { Group, Section } from '../pages/Settings'
import { shortcutLabel, useApp } from '../state'
import { HandTraining } from './HandTraining'
import { Notice, Row, Select, Toggle } from './ui'

/** Whether a hand is making this gesture right now. */
export function making(gesture: Gesture, hand: Side, f: Pick<HandsFrame, 'shapes' | 'scrolling'> | null): boolean {
  const shape = f?.shapes[hand]
  if (!f || !shape) return false
  if (gesture === 'thumbSide') return shape === 'thumb' && f.scrolling[hand]
  if (gesture === 'thumbUp') return shape === 'thumb' && !f.scrolling[hand]
  if (gesture === 'pinkyLeft' || gesture === 'pinkyRight') return shape === 'pinky'
  return shape === gesture
}

export function useActionLabel(): (a: Action) => string {
  const t = useT()
  return (a) => {
    if (a.kind === 'keys') return shortcutLabel(a.keys, window.akouo.app.platform)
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

export function HandMouseSection() {
  const t = useT()
  const { settings: s, update } = useApp()
  const h = s.hands
  const [status, setStatus] = useState<HandsStatus | null>(null)
  const [training, setTraining] = useState(false)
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
        <Notice>{t(window.akouo.app.platform === 'darwin' ? 'hands.noHelper' : 'hands.macOnly')}</Notice>
      </Section>
    )
  }
  const map = mapFor(h)
  const hands: Side[] = h.steering === 'left' ? ['right', 'left'] : ['left', 'right']
  return (
    <Section title={t('hands.title')} subtitle={t('hands.subtitle')}>
      <Group>
        <Row label={t('hands.enable')} hint={status?.trained ? undefined : t('hands.needsTraining')}>
          <Toggle checked={h.enabled && !!status?.trained} onChange={turn} />
        </Row>
        {h.enabled && status && !status.accessibility && (
          <Notice kind="warn">
            {t('hands.accessibility')}{' '}
            <button className="link" onClick={() => void window.akouo.app.requestAccessibility()}>{t('hands.allow')}</button>
          </Notice>
        )}
        {status?.error && <Notice kind="error">{t(status.error === 'camera' ? 'hands.cameraError' : 'hands.helperError')}</Notice>}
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
          <Select<Side> value={h.steering} options={[{ value: 'right', label: t('hands.right') }, { value: 'left', label: t('hands.left') }]} onChange={(steering) => set({ steering })} />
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
            {map.filter((b) => b.hand === hand && b.action.kind !== 'none' && b.action.kind !== 'dictate').map((b) => (
              <GestureRow key={b.gesture} binding={b} on={making(b.gesture, hand, frame)} />
            ))}
          </Group>
        ))}
      </div>
      {training && <HandTraining onClose={endTraining} />}
    </Section>
  )
}

function GestureRow({ binding, on }: { binding: Binding; on: boolean }) {
  const t = useT()
  const label = useActionLabel()
  return (
    <div className={`hands-gesture ${on ? 'on' : ''}`}>
      <span>{t(`hands.gesture.${binding.gesture}` as StringKey)}</span>
      <b>{label(binding.action)}</b>
    </div>
  )
}
