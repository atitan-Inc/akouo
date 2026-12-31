// Picks the camera that silent dictation and signing share.
import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import { useApp } from '../state'
import { Select } from './ui'

export function CameraSelect() {
  const t = useT()
  const { settings: s, update } = useApp()
  const [cams, setCams] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    navigator.mediaDevices
      .enumerateDevices()
      .then((d) => setCams(d.filter((x) => x.kind === 'videoinput')))
      .catch(() => {})
  }, [])
  return (
    <Select
      value={s.silent.cameraId}
      options={[{ value: '', label: t('silent.cameraDefault') }, ...cams.map((c, i) => ({ value: c.deviceId, label: c.label || `Camera ${i + 1}` }))]}
      onChange={(cameraId) => update({ silent: { ...s.silent, cameraId } })}
    />
  )
}
