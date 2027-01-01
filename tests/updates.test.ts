import { describe, expect, it } from 'vitest'
import {
  autoDownloads,
  canInstall,
  canRestartNow,
  checksByItself,
  fileWasRefused,
  downloadedMeans,
  explainUpdateError,
  nextUpdateState,
  parseTestState,
  releaseUrl,
  restartRefusal,
  updateWording,
  type UpdateContext,
  type UpdateState
} from '../src/shared/updates'
import { DEFAULT_SETTINGS } from '../src/shared/defaults'
import { en, type StringKey } from '../src/renderer/src/i18n/en'
import { de, es, fr, ja, pt, zh } from '../src/renderer/src/i18n/others'

const NOW = 1_800_000_000_000
// The usual case: the official app on Windows or a signed Mac, "Update automatically" on, a check
// that akouo started by itself.
const quiet: UpdateContext = { can: 'install', autoUpdate: true, asked: false, now: NOW }
const asked: UpdateContext = { ...quiet, asked: true }
const idle: UpdateState = { kind: 'idle' }

describe('who may install updates', () => {
  it('never checks in a copy built from source', () => {
    for (const platform of ['darwin', 'win32', 'linux']) {
      expect(canInstall({ official: false, platform, macSigned: true })).toBe('never')
    }
  })
  it('only tells you about a new version on a Mac build that is not signed with a Developer ID', () => {
    expect(canInstall({ official: true, platform: 'darwin', macSigned: false })).toBe('notify')
  })
  it('installs on a signed Mac and on Windows', () => {
    expect(canInstall({ official: true, platform: 'darwin', macSigned: true })).toBe('install')
    expect(canInstall({ official: true, platform: 'win32', macSigned: false })).toBe('install')
  })
  it('only tells you on Linux', () => {
    expect(canInstall({ official: true, platform: 'linux', macSigned: false })).toBe('notify')
  })
  it('downloads by itself only where it can install and "Update automatically" is on', () => {
    expect(autoDownloads('install', true)).toBe(true)
    expect(autoDownloads('install', false)).toBe(false)
    expect(autoDownloads('notify', true)).toBe(false)
    expect(autoDownloads('never', true)).toBe(false)
  })
  it('checks by itself only with the switch on, in a copy that can only tell you too', () => {
    expect(checksByItself('install', true)).toBe(true)
    expect(checksByItself('notify', true)).toBe(true)
    expect(checksByItself('install', false)).toBe(false)
    expect(checksByItself('notify', false)).toBe(false)
    expect(checksByItself('never', true)).toBe(false)
  })
  it('gives up on a version only when its file was refused, not for a dropped connection', () => {
    expect(fileWasRefused(explainUpdateError('Code signature at URL file:///x did not pass validation', true))).toBe(true)
    expect(fileWasRefused(explainUpdateError('sha512 checksum mismatch', true))).toBe(true)
    expect(fileWasRefused(explainUpdateError('net::ERR_CONNECTION_RESET', true))).toBe(false)
    expect(fileWasRefused(explainUpdateError('anything', false))).toBe(false)
  })
  it('has "Update automatically" on by default', () => {
    expect(DEFAULT_SETTINGS.autoUpdate).toBe(true)
  })
})

describe('restarting to update', () => {
  it('is refused while recording or while a dictation is being processed', () => {
    expect(canRestartNow('recording')).toBe(false)
    expect(canRestartNow('transcribing')).toBe(false)
    expect(canRestartNow('cleaning')).toBe(false)
  })
  it('is allowed when nothing is going on', () => {
    expect(canRestartNow('idle')).toBe(true)
    expect(canRestartNow('done')).toBe(true)
    expect(canRestartNow('error')).toBe(true)
  })
})

describe('what each updater event does to the state', () => {
  it('shows "checking" only when the person pressed Check now', () => {
    expect(nextUpdateState(idle, { type: 'checking' }, asked)).toEqual({ kind: 'checking' })
    expect(nextUpdateState(idle, { type: 'checking' }, quiet)).toEqual(idle)
  })

  it('starts downloading a new version when "Update automatically" is on', () => {
    expect(nextUpdateState(idle, { type: 'available', version: '0.3.0' }, quiet)).toEqual({ kind: 'downloading', version: '0.3.0', percent: 0, checkedAt: NOW })
  })

  it('does not download with "Update automatically" off until asked', () => {
    const off = { ...asked, autoUpdate: false }
    const found = nextUpdateState({ kind: 'checking' }, { type: 'available', version: '0.3.0' }, off)
    expect(found).toEqual({ kind: 'available', version: '0.3.0', checkedAt: NOW })
    // Further events that are not a download change nothing.
    expect(nextUpdateState(found, { type: 'available', version: '0.3.0' }, off).kind).toBe('available')
    // The person presses Download.
    expect(nextUpdateState(found, { type: 'download-asked' }, off)).toEqual({ kind: 'downloading', version: '0.3.0', percent: 0, checkedAt: NOW })
  })

  it('only tells you where it cannot install', () => {
    const notify: UpdateContext = { ...quiet, can: 'notify' }
    const state = nextUpdateState(idle, { type: 'available', version: '0.3.0' }, notify)
    expect(state).toEqual({ kind: 'notify-only', version: '0.3.0', checkedAt: NOW })
    // Nothing can turn that into a download.
    expect(nextUpdateState(state, { type: 'download-asked' }, notify)).toEqual(state)
    expect(nextUpdateState(state, { type: 'progress', percent: 40 }, notify)).toEqual(state)
  })

  it('remembers when it last found nothing new', () => {
    expect(nextUpdateState({ kind: 'checking' }, { type: 'not-available' }, asked)).toEqual({ kind: 'none', checkedAt: NOW })
  })

  it('follows the download', () => {
    const downloading: UpdateState = { kind: 'downloading', version: '0.3.0', percent: 0, checkedAt: NOW }
    expect(nextUpdateState(downloading, { type: 'progress', percent: 41.6 }, quiet)).toEqual({ ...downloading, percent: 42 })
    expect(nextUpdateState(downloading, { type: 'progress', percent: 250 }, quiet).percent).toBe(100)
    // Progress for nothing (no download going on) is ignored.
    expect(nextUpdateState(idle, { type: 'progress', percent: 10 }, quiet)).toEqual(idle)
  })

  it('is ready once downloaded, and stays ready', () => {
    const ready = nextUpdateState({ kind: 'downloading', version: '0.3.0', percent: 99, checkedAt: NOW }, { type: 'downloaded', version: '0.3.0' }, quiet)
    expect(ready).toEqual({ kind: 'ready', version: '0.3.0', checkedAt: NOW })
    expect(nextUpdateState(ready, { type: 'checking' }, asked)).toEqual(ready)
    expect(nextUpdateState(ready, { type: 'not-available' }, asked)).toEqual(ready)
    expect(nextUpdateState(ready, { type: 'error', message: 'net::ERR_FAILED', online: true }, asked)).toEqual(ready)
    expect(nextUpdateState(ready, { type: 'available', version: '0.3.0' }, quiet)).toEqual(ready)
  })

  it('keeps a failure quiet unless the person asked', () => {
    const before: UpdateState = { kind: 'none', checkedAt: NOW - 1000 }
    const error = { type: 'error', message: 'net::ERR_CONNECTION_RESET', online: true } as const
    // Quiet means no error is shown. But "You have the newest version" is no longer known to be true.
    expect(nextUpdateState(before, error, quiet)).toEqual({ kind: 'idle', message: 'failed', checkedAt: NOW - 1000 })
    expect(nextUpdateState(idle, error, quiet)).toEqual({ kind: 'idle', message: 'failed' })
    // A version already found still stands.
    const found: UpdateState = { kind: 'notify-only', version: '0.3.0', checkedAt: NOW }
    expect(nextUpdateState(found, error, quiet)).toEqual(found)
    expect(nextUpdateState({ kind: 'checking', checkedAt: NOW - 1000 }, error, asked)).toEqual({ kind: 'error', message: 'unreachable', checkedAt: NOW - 1000 })
  })

  it('offers the download again after one that failed quietly', () => {
    const downloading: UpdateState = { kind: 'downloading', version: '0.3.0', percent: 30, checkedAt: NOW }
    expect(nextUpdateState(downloading, { type: 'error', message: 'net::ERR_CONNECTION_RESET', online: true }, quiet)).toEqual({ kind: 'available', version: '0.3.0', checkedAt: NOW })
  })
})

describe('a Mac: the file being here is not the update being ready', () => {
  it('takes the library saying "downloaded" as ready everywhere but on a Mac', () => {
    expect(downloadedMeans('win32', 'library')).toBe('ready')
    expect(downloadedMeans('darwin', 'library')).toBe('fetched')
    expect(downloadedMeans('darwin', 'system')).toBe('ready')
    expect(downloadedMeans('win32', 'system')).toBe('nothing')
  })

  it('shows it as still downloading until the system has checked it', () => {
    const downloading: UpdateState = { kind: 'downloading', version: '0.3.0', percent: 80, checkedAt: NOW }
    const fetched = nextUpdateState(downloading, { type: 'fetched', version: '0.3.0' }, quiet)
    expect(fetched).toEqual({ kind: 'downloading', version: '0.3.0', percent: 100, checkedAt: NOW })
    expect(updateWording(fetched)).toEqual({ key: 'updates.state.finishing', vars: { version: '0.3.0' } })
    expect(nextUpdateState(fetched, { type: 'downloaded', version: '0.3.0' }, quiet).kind).toBe('ready')
  })

  it('stops waiting when the system never says it is ready, and says so whoever asked', () => {
    const fetched: UpdateState = { kind: 'downloading', version: '0.3.0', percent: 100, checkedAt: NOW }
    const stalled = nextUpdateState(fetched, { type: 'stalled' }, quiet)
    expect(stalled).toEqual({ kind: 'error', message: 'notFinished', checkedAt: NOW })
    expect(updateWording(stalled).key).toBe('updates.error.notFinished')
    expect(nextUpdateState(idle, { type: 'stalled' }, quiet)).toEqual(idle)
  })

  it('clears it when the system refuses the update', () => {
    const fetched: UpdateState = { kind: 'downloading', version: '0.3.0', percent: 100, checkedAt: NOW }
    const refused = { type: 'error', message: 'Code signature at URL file:///x did not pass validation', online: true } as const
    expect(nextUpdateState(fetched, refused, quiet)).toEqual({ kind: 'available', version: '0.3.0', checkedAt: NOW })
    expect(nextUpdateState(fetched, refused, asked)).toEqual({ kind: 'error', message: 'signature', checkedAt: NOW })
  })
})

describe('whether akouo may quit to install right now', () => {
  const fine = { ready: true, dictationState: 'idle', modelDownloading: false }
  it('may when the update is ready and nothing is going on', () => {
    expect(restartRefusal(fine)).toBeNull()
  })
  it('may not before the update is downloaded and checked', () => {
    expect(restartRefusal({ ...fine, ready: false })).toBe('notReady')
    expect(restartRefusal({ ...fine, ready: false, dictationState: 'recording' })).toBe('notReady')
  })
  it('may not while recording or processing', () => {
    for (const dictationState of ['recording', 'transcribing', 'cleaning']) expect(restartRefusal({ ...fine, dictationState })).toBe('busy')
  })
  it('may not while a speech model is downloading', () => {
    expect(restartRefusal({ ...fine, modelDownloading: true })).toBe('modelDownload')
  })
})

describe('why a check failed, in plain words', () => {
  it('knows the computer is offline', () => {
    expect(explainUpdateError('anything', false)).toBe('offline')
    expect(explainUpdateError('net::ERR_INTERNET_DISCONNECTED', true)).toBe('offline')
  })
  it('knows a release whose update files are not there yet', () => {
    expect(explainUpdateError('Cannot find latest-mac.yml in the latest release artifacts: HttpError: 404 (ERR_UPDATER_CHANNEL_FILE_NOT_FOUND)', true)).toBe('notPublished')
    expect(explainUpdateError('ERR_UPDATER_LATEST_VERSION_NOT_FOUND', true)).toBe('notPublished')
  })
  it('knows an update that is not signed like the running app', () => {
    expect(explainUpdateError('New version 0.3.0 is not signed by the application owner: ...', true)).toBe('signature')
    expect(explainUpdateError('Code signature at URL file:///x did not pass validation', true)).toBe('signature')
    expect(explainUpdateError('sha512 checksum mismatch, expected a, got b (ERR_CHECKSUM_MISMATCH)', true)).toBe('signature')
  })
  it('knows GitHub could not be reached', () => {
    expect(explainUpdateError('net::ERR_NAME_NOT_RESOLVED', true)).toBe('unreachable')
    expect(explainUpdateError('HttpError: 503 Service Unavailable', true)).toBe('unreachable')
  })
  it('says so when it does not know', () => {
    expect(explainUpdateError('', true)).toBe('unknown')
    expect(explainUpdateError('something odd', true)).toBe('unknown')
  })
})

describe('the words shown for each state', () => {
  const all: UpdateState[] = [
    { kind: 'idle' },
    { kind: 'idle', checkedAt: NOW },
    { kind: 'idle', message: 'failed' },
    { kind: 'idle', message: 'failed', checkedAt: NOW },
    { kind: 'downloading', version: '0.3.0', percent: 100 },
    { kind: 'checking' },
    { kind: 'none', checkedAt: NOW },
    { kind: 'available', version: '0.3.0' },
    { kind: 'downloading', version: '0.3.0', percent: 42 },
    { kind: 'ready', version: '0.3.0' },
    { kind: 'notify-only', version: '0.3.0' },
    { kind: 'error', message: 'offline' },
    { kind: 'error', message: 'unreachable' },
    { kind: 'error', message: 'notPublished' },
    { kind: 'error', message: 'signature' },
    { kind: 'error', message: 'notFinished' },
    { kind: 'error', message: 'unknown' },
    { kind: 'error', message: 'not one of ours' }
  ]

  it('has a line in the interface strings for every state', () => {
    for (const state of all) {
      const { key } = updateWording(state)
      expect(en[key as StringKey], `${state.kind} ${state.message ?? ''} → ${key}`).toBeTruthy()
    }
  })

  it('says the version and how far the download is', () => {
    expect(updateWording({ kind: 'downloading', version: '0.3.0', percent: 42 })).toEqual({ key: 'updates.state.downloading', vars: { version: '0.3.0', percent: 42 } })
    expect(updateWording({ kind: 'ready', version: '0.3.0' })).toEqual({ key: 'updates.state.ready', vars: { version: '0.3.0' } })
    expect(updateWording({ kind: 'idle' }).key).toBe('updates.state.notChecked')
    expect(updateWording({ kind: 'idle', checkedAt: NOW }).key).toBe('updates.state.upToDate')
    expect(updateWording({ kind: 'error', message: 'offline' }).key).toBe('updates.error.offline')
    // After a check that failed quietly it does not claim to be up to date.
    expect(updateWording({ kind: 'idle', message: 'failed', checkedAt: NOW }).key).toBe('updates.state.lastWorked')
    expect(updateWording({ kind: 'idle', message: 'failed' }).key).toBe('updates.state.couldNot')
    expect(en['updates.state.lastWorked']).not.toMatch(/newest/i)
    expect(updateWording({ kind: 'error', message: 'not one of ours' }).key).toBe('updates.error.unknown')
  })

  it('has every update string in all seven languages', () => {
    const added = (Object.keys(en) as StringKey[]).filter((k) => k.startsWith('updates.'))
    expect(added.length).toBeGreaterThan(20)
    const others: Record<string, Partial<Record<StringKey, string>>> = { es, fr, de, pt, ja, zh }
    for (const [lang, table] of Object.entries(others)) {
      for (const key of added) expect(table[key], `${lang} is missing ${key}`).toBeTruthy()
    }
  })
})

describe('the state forced for screenshots (AKOUO_TEST_UPDATE_STATE)', () => {
  it('reads a state written as JSON', () => {
    expect(parseTestState('{"kind":"ready","version":"0.3.0"}')).toEqual({ kind: 'ready', version: '0.3.0' })
    expect(parseTestState('{"kind":"downloading","version":"0.3.0","percent":40,"checkedAt":5}')).toEqual({ kind: 'downloading', version: '0.3.0', percent: 40, checkedAt: 5 })
  })
  it('is off when the variable is not set or makes no sense', () => {
    expect(parseTestState(undefined)).toBeNull()
    expect(parseTestState('')).toBeNull()
    expect(parseTestState('not json')).toBeNull()
    expect(parseTestState('{"kind":"install-now"}')).toBeNull()
    expect(parseTestState('"ready"')).toBeNull()
  })
  it('keeps only what a state holds', () => {
    expect(parseTestState('{"kind":"ready","version":7,"run":"rm -rf"}')).toEqual({ kind: 'ready' })
  })
})

describe('the release page', () => {
  it('is the page of that version on GitHub', () => {
    expect(releaseUrl('0.3.0')).toBe('https://github.com/caydencolasse/akouo/releases/tag/v0.3.0')
  })
  it('is the newest release when the version is not known', () => {
    expect(releaseUrl(undefined)).toBe('https://github.com/caydencolasse/akouo/releases/latest')
    expect(releaseUrl('../../evil')).toBe('https://github.com/caydencolasse/akouo/releases/latest')
  })
})
