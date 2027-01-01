import { useEffect, useState } from 'react'
import { DOWNLOAD_URL, releaseUrl, updateWording, type RestartRefusal, type UpdateStatus } from '@shared/updates'
import { useT } from '../i18n'
import type { StringKey } from '../i18n/en'
import { useApp } from '../state'
import { Row, Toggle } from './ui'
import { Group } from '../pages/Settings'

// Where the updates are, kept current as the main process reports changes.
function useUpdates(): UpdateStatus | null {
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    window.akouo.updates.state().then(setStatus)
    return window.akouo.updates.onChange(setStatus)
  }, [])
  return status
}

// Asks to restart. Returns why not, when akouo refuses.
async function restart(): Promise<RestartRefusal | null> {
  const answer = await window.akouo.updates.restart()
  return answer.ok ? null : answer.reason
}

// The words for a refusal. (A state forced for a screenshot has nothing to install and says nothing.)
const REFUSALS: Partial<Record<RestartRefusal, StringKey>> = { busy: 'updates.busy', modelDownload: 'updates.busyModel', notReady: 'updates.notReadyYet' }

const whatsNew = (version?: string) => window.akouo.app.openExternal(releaseUrl(version))
const LATER_KEY = 'akouo.updates.later' // the version the person said "Later" to

// Why Restart was last refused, for as long as that is still true: it goes away when the update
// moves on, and "in the middle of a dictation" goes away when the dictation ends.
function useRefusal(kind: string | undefined) {
  const [refused, setRefused] = useState<RestartRefusal | null>(null)
  useEffect(() => setRefused(null), [kind])
  useEffect(() => {
    if (refused !== 'busy') return
    return window.akouo.dictation.onStatus((e) => {
      if (e.state !== 'recording' && e.state !== 'transcribing' && e.state !== 'cleaning') setRefused(null)
    })
  }, [refused])
  // A model download has no "finished" message here, so that reason is shown for a short while.
  useEffect(() => {
    if (refused !== 'modelDownload' && refused !== 'notReady') return
    const timer = setTimeout(() => setRefused(null), 8000)
    return () => clearTimeout(timer)
  }, [refused])
  return [refused, setRefused] as const
}

// At the top of the window: an update is downloaded and waits for a restart, or (in a copy that
// cannot install updates) a new version is out.
export function UpdateNotice() {
  const t = useT()
  const status = useUpdates()
  const [later, setLater] = useState(() => localStorage.getItem(LATER_KEY) ?? '')
  const [refused, setRefused] = useRefusal(status?.state.kind)
  // Restart asked for from the tray menu and refused: show the notice again, with the reason.
  useEffect(
    () =>
      window.akouo.updates.onRefused((reason) => {
        setLater('')
        setRefused(reason)
      }),
    []
  )
  if (!status) return null
  const { kind, version = '' } = status.state
  const why = refused && REFUSALS[refused]
  if (kind !== 'ready' && kind !== 'notify-only') return null
  if (later === `${kind}:${version}`) return null
  const notNow = () => {
    // "Later" for a downloaded update lasts until akouo is opened again; for a version this copy
    // cannot install, until the next version.
    if (kind === 'notify-only') localStorage.setItem(LATER_KEY, `${kind}:${version}`)
    setLater(`${kind}:${version}`)
  }
  return (
    <div className="terms-notice" role="status">
      <p>
        <strong>{kind === 'ready' ? t('updates.ready') : t('updates.notify', { version })}</strong>{' '}
        {kind === 'ready' ? t('updates.readyDetail', { version }) : t('updates.notifyDetail')}
        {why && <span className="update-busy"> {t(why)}</span>}
      </p>
      <div className="terms-notice-actions">
        <button className="btn ghost small" onClick={notNow}>
          {t('updates.later')}
        </button>
        <button className="btn ghost small" onClick={() => whatsNew(version)}>
          {t('updates.whatsNew')}
        </button>
        {kind === 'ready' ? (
          <button className="btn small" onClick={async () => setRefused(await restart())}>
            {t('updates.restart')}
          </button>
        ) : (
          <button className="btn small" onClick={() => window.akouo.app.openExternal(DOWNLOAD_URL)}>
            {t('updates.get')}
          </button>
        )}
      </div>
    </div>
  )
}

// Settings → System → Updates.
export function UpdateRows() {
  const t = useT()
  const { settings: s, update } = useApp()
  const status = useUpdates()
  const [refused, setRefused] = useRefusal(status?.state.kind)
  if (!status) return null
  const { state, can, version } = status
  const why = refused && REFUSALS[refused]
  const label = t('updates.version', { version })

  // A copy built from the source code never checks.
  if (can === 'never') {
    return (
      <Group title={t('updates.title')}>
        <Row label={label} hint={t('updates.source')}>
          <span />
        </Row>
      </Group>
    )
  }

  const wording = updateWording(state)
  const when = state.checkedAt ? new Date(state.checkedAt).toLocaleString(s.uiLanguage, { dateStyle: 'medium', timeStyle: 'short' }) : ''
  const line = t(wording.key as StringKey, { ...wording.vars, when })
  const working = state.kind === 'checking' || state.kind === 'downloading'
  return (
    <Group title={t('updates.title')}>
      {/* A copy that can only tell you about a new version gets the same switch, worded for what it does. */}
      <Row label={t(can === 'install' ? 'updates.auto' : 'updates.autoNotify')} hint={t(can === 'install' ? 'updates.autoHint' : 'updates.autoNotifyHint')}>
        <Toggle checked={s.autoUpdate} onChange={(autoUpdate) => update({ autoUpdate })} />
      </Row>
      <Row label={label} hint={why ? `${line} ${t(why)}` : can === 'notify' && state.kind !== 'notify-only' ? `${line} ${t('updates.notifyHint')}` : line}>
        <div className="update-actions">
          {(state.kind === 'ready' || state.kind === 'notify-only' || state.kind === 'available') && (
            <button className="btn ghost small" onClick={() => whatsNew(state.version)}>
              {t('updates.whatsNew')}
            </button>
          )}
          {state.kind === 'ready' ? (
            <button className="btn small" onClick={async () => setRefused(await restart())}>
              {t('updates.restart')}
            </button>
          ) : state.kind === 'available' ? (
            <button className="btn small" onClick={() => window.akouo.updates.download()}>
              {t('updates.download')}
            </button>
          ) : state.kind === 'notify-only' ? (
            <button className="btn small" onClick={() => window.akouo.app.openExternal(DOWNLOAD_URL)}>
              {t('updates.get')}
            </button>
          ) : (
            <button className="btn ghost small" disabled={working} onClick={() => window.akouo.updates.check()}>
              {t('updates.check')}
            </button>
          )}
        </div>
      </Row>
      <p className="muted small update-note">{t('updates.privacy')}</p>
    </Group>
  )
}
