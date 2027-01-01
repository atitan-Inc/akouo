import { useEffect, useMemo, useState } from 'react'
import type { AutoAnswer, Available } from '@shared/auto'
import { autoRows, pinChoices, recentLanguages, switchChoices, usualLeavesComputer, type AutoRow } from '@shared/autoRows'
import { SPOKEN_LANGUAGES, languageName } from '@shared/languages'
import { aiProvider, type AiProviderId } from '@shared/providers'
import type { HistoryEntry, Settings } from '@shared/types'
import { useT } from '../i18n'
import { useApp } from '../state'
import { Notice, Select, Toggle } from './ui'

const ALL_CODES = SPOKEN_LANGUAGES.map((l) => l.code).filter((c) => c !== 'auto')

// The One service / Auto choice and, with Auto on, what it may use and what it would do for each language.
export function AutoPanel() {
  const t = useT()
  const { settings, update } = useApp()
  const auto = settings.ai.auto
  const setAuto = (patch: Partial<Settings['ai']['auto']>) => update({ ai: { ...settings.ai, auto: { ...auto, ...patch } } })

  return (
    <div className="auto-panel">
      <Choice
        label={t('auto.cleanWith')}
        name="auto-on"
        value={auto.on ? 'auto' : 'one'}
        options={[
          { value: 'one', label: t('auto.one') },
          { value: 'auto', label: t('auto.each') }
        ]}
        onChange={(v) => setAuto({ on: v === 'auto' })}
      />
      {auto.on && <AutoDetails setAuto={setAuto} />}
      <p className="muted small">{t('offline.explain')}</p>
    </div>
  )
}

function Choice({
  label,
  name,
  value,
  options,
  onChange
}: {
  label: string
  name: string
  value: string
  options: { value: string; label: string }[]
  onChange: (v: string) => void
}) {
  return (
    <div className="auto-choice" role="radiogroup" aria-label={label}>
      <span className="auto-choice-label">{label}</span>
      <div className="auto-options">
        {options.map((o) => (
          <label key={o.value}>
            <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  )
}

function AutoDetails({ setAuto }: { setAuto: (patch: Partial<Settings['ai']['auto']>) => void }) {
  const t = useT()
  const { settings } = useApp()
  const auto = settings.ai.auto
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [read, setRead] = useState<({ of: string; available: Available } & AutoAnswer) | null>(null)
  const [failed, setFailed] = useState('') // the settings the last read failed for
  const [tries, setTries] = useState(0)
  const [all, setAll] = useState(false)
  const [changing, setChanging] = useState('')

  useEffect(() => {
    window.akouo.history.list().then(setHistory)
    return window.akouo.history.onAdded((e) => setHistory((prev) => [e, ...prev]))
  }, [])

  // Asked again whenever something that changes the answer does. An older answer is never shown for newer settings.
  // "Translate to English" is among them: it changes which language cleanup goes by.
  const now = JSON.stringify([settings.ai, settings.savedKeys, settings.translateToEnglish])
  useEffect(() => {
    let current = true
    window.akouo.auto
      .available(ALL_CODES)
      .then((r) => {
        if (!current) return
        setRead({ of: now, ...r })
        setFailed('')
      })
      // Never left on "Checking…": say it couldn't be checked and offer to try again.
      .catch(() => current && setFailed(now))
    return () => {
      current = false
    }
  }, [now, tries])
  const fresh = read?.of === now ? read : null
  const couldNotCheck = !fresh && failed === now

  const recent = useMemo(() => recentLanguages(history), [history])
  const rows = autoRows(settings, all ? [...recent, ...ALL_CODES] : recent, fresh?.picks ?? {}, t, {
    available: fresh?.available,
    unreachable: fresh?.unreachable,
    failed: couldNotCheck
  })

  const usual = aiProvider(settings.ai.provider)
  const cloudUsual = auto.scope !== 'any' && usualLeavesComputer(settings)
  // Under "only my computer" these are the services on this computer, so one switched off earlier can come back.
  const switches = switchChoices(settings, read?.available)
  const allow = (id: AiProviderId, on: boolean) =>
    setAuto({ excluded: on ? auto.excluded.filter((e) => e !== id) : [...auto.excluded, id] })
  const setPin = (language: string, pin?: { provider: AiProviderId; model: string }) => {
    const pins = { ...auto.pins }
    if (pin) pins[language] = pin
    else delete pins[language]
    setChanging('')
    setAuto({ pins })
  }

  return (
    <>
      <p className="muted small">{t('auto.dictationOnly')}</p>
      <Choice
        label={t('auto.mayUse')}
        name="auto-scope"
        value={auto.scope === 'any' ? 'any' : 'device'}
        options={[
          { value: 'device', label: t('auto.scopeDevice') },
          { value: 'any', label: t('auto.scopeAny') }
        ]}
        onChange={(v) => setAuto({ scope: v === 'any' ? 'any' : 'device' })}
      />
      {cloudUsual ? (
        <Notice kind="warn">{t('auto.cloudUsual', { name: usual.name })}</Notice>
      ) : (
        <p className="muted small">{t('auto.usualHint')}</p>
      )}

      {settings.translateToEnglish && <p className="muted small">{t('auto.translated')}</p>}

      {(auto.scope === 'any' || switches.length > 0) && (
        <div className="auto-services">
          <div className="provider-group-title">{t('auto.switches')}</div>
          {switches.length ? (
            <>
              <div className="auto-switches">
                {switches.map((p) => (
                  <Toggle key={p.id} label={p.name} checked={p.on} onChange={(on) => allow(p.id, on)} />
                ))}
              </div>
              <p className="muted small">{t('auto.switchesHint')}</p>
            </>
          ) : (
            <p className="muted small">{t('auto.noServices')}</p>
          )}
        </div>
      )}

      <div className="provider-group-title">{t('auto.languages')}</div>
      {fresh?.offline && <Notice kind="warn">{t('offline.panel')}</Notice>}
      {couldNotCheck && (
        <Notice kind="warn">
          {t('auto.checkFailed')}{' '}
          <button
            className="btn ghost small"
            onClick={() => {
              setFailed('')
              setTries(tries + 1)
            }}
          >
            {t('auto.retry')}
          </button>
        </Notice>
      )}
      {rows.length === 0 && <p className="muted small">{t('auto.noLanguages')}</p>}
      <ul className="auto-rows">
        {rows.map((row) => (
          <li key={row.language} data-language={row.language}>
            <LanguageRow row={row} onChange={() => setChanging(changing === row.language ? '' : row.language)} onUnpin={() => setPin(row.language)} />
            {changing === row.language && fresh && (
              <PinPicker
                available={fresh.available}
                pin={auto.pins[row.language]}
                onPin={(pin) => setPin(row.language, pin)}
                onCancel={() => setChanging('')}
              />
            )}
          </li>
        ))}
      </ul>
      <button className="btn ghost small" onClick={() => setAll(!all)} aria-expanded={all}>
        {all ? t('auto.fewerLanguages') : t('auto.allLanguages')}
      </button>
    </>
  )
}

function LanguageRow({ row, onChange, onUnpin }: { row: AutoRow; onChange: () => void; onUnpin: () => void }) {
  const t = useT()
  return (
    <div className="auto-row">
      <span className="auto-language">{languageName(row.language)}</span>
      <span className="auto-model">
        {row.label}
        {row.pinned && !row.pinIgnored && <span className="chip accent">{t('auto.pinned')}</span>}
        {row.pinned && !row.pinIgnored && <span className="auto-pin muted small">{row.pinName}</span>}
        {row.pinIgnored && <span className="auto-ignored small">{t('auto.pinIgnored', { name: row.pinName ?? '' })}</span>}
        {row.note && <span className="auto-ignored small">{row.note}</span>}
      </span>
      <span className="auto-actions">
        <button className="btn ghost small" onClick={onChange} aria-label={t('auto.changeFor', { language: languageName(row.language) })}>
          {t('auto.change')}
        </button>
        {row.pinned && (
          <button className="btn ghost small" onClick={onUnpin}>
            {t('auto.unpin')}
          </button>
        )}
      </span>
    </div>
  )
}

// A service and one of its models, out of what can be used right now.
function PinPicker({
  available,
  pin,
  onPin,
  onCancel
}: {
  available: Available
  pin?: { provider: AiProviderId; model: string }
  onPin: (pin: { provider: AiProviderId; model: string }) => void
  onCancel: () => void
}) {
  const t = useT()
  const { settings } = useApp()
  const choices = pinChoices(settings, available)
  const [provider, setProvider] = useState(pin?.provider)
  const [model, setModel] = useState(pin?.model)
  const service = choices.find((c) => c.provider === provider) ?? choices[0]
  const picked = service && model && service.models.includes(model) ? model : service?.models[0]

  return (
    <div className="auto-picker">
      {service ? (
        <>
          <label>
            <span className="muted small">{t('auto.service')}</span>
            <Select value={service.provider} options={choices.map((c) => ({ value: c.provider, label: c.name }))} onChange={setProvider} />
          </label>
          <label>
            <span className="muted small">{t('conn.model')}</span>
            <Select value={picked!} options={service.models.map((m) => ({ value: m, label: m }))} onChange={setModel} />
          </label>
          <button className="btn small" onClick={() => onPin({ provider: service.provider, model: picked! })}>
            {t('auto.pin')}
          </button>
        </>
      ) : (
        <span className="muted small">{t('auto.noChoices')}</span>
      )}
      <button className="btn ghost small" onClick={onCancel}>
        {t('auto.cancel')}
      </button>
    </div>
  )
}
