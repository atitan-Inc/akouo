// Automatic updates. The official app looks at the releases of akouo's public GitHub repository,
// downloads a newer version in the background and installs it the next time akouo quits.
// It never restarts akouo by itself. The rules and the wording are in src/shared/updates.ts.
import { app, autoUpdater as systemUpdater, powerMonitor } from 'electron'
import * as electronUpdater from 'electron-updater'
import type { Settings } from '@shared/types'
import {
  autoDownloads,
  checksByItself,
  fileWasRefused,
  canInstall,
  downloadedMeans,
  explainUpdateError,
  nextUpdateState,
  parseTestState,
  restartRefusal,
  type RestartAnswer,
  type UpdateAbility,
  type UpdateEvent,
  type UpdateState,
  type UpdateStatus
} from '@shared/updates'

const FIRST_CHECK_MS = 15_000 // after launch, once akouo has settled
const CHECK_EVERY_MS = 6 * 60 * 60_000
const BACK_ONLINE_EVERY_MS = 60_000 // how often to look whether the network is back, after a check skipped offline
const READY_WITHIN_MS = 10 * 60_000 // how long a Mac gets to check a fetched update before akouo stops waiting
const TRIES_PER_VERSION = 2 // a version that fails to download is tried once more, then left until akouo is opened again

export interface UpdateDeps {
  official: boolean // the downloadable app, not a copy built from source
  macSigned: boolean // the Mac build was signed with a Developer ID
  settings: () => Settings
  dictationState: () => string
  modelDownloading: () => boolean // a speech model is being downloaded
  isOnline: () => boolean
  onChange: (status: UpdateStatus) => void // tell the windows and the tray
  // Called just before akouo quits to install, so its windows really close instead of hiding.
  allowQuit: () => void
}

let deps: UpdateDeps | null = null
let can: UpdateAbility = 'never'
let state: UpdateState = { kind: 'idle' }
let active = false // this copy really checks: official, installed (not run from source), not a test
let asked = false // the check or download going on was asked for by the person
let testing = false // the state was forced from the environment, for a screenshot
let lastTry = 0 // when akouo last asked GitHub, or would have had it been online
let waitingForNetwork: NodeJS.Timeout | null = null
let fetched = '' // the version whose file is here and which the system is checking (Mac)
let waitingForSystem: NodeJS.Timeout | null = null
const failures = new Map<string, number>() // downloads that failed, by version, since akouo was opened

// A version that keeps failing (for example one the Mac refuses to accept) is not fetched again
// and again: after the second failure it waits for the person, or for the next launch.
const givenUpOn = (version: string | undefined) => !!version && (failures.get(version) ?? 0) >= TRIES_PER_VERSION

export function updateStatus(): UpdateStatus {
  return { state, can, version: app.getVersion() }
}

// App events only: the version and the kind of problem. Folder names (which hold the person's
// account name) are taken out of the updater's own error text.
function log(...parts: unknown[]) {
  console.log('[updates]', ...parts)
}
function scrub(text: string): string {
  return text.split('\n')[0].replaceAll(app.getPath('home'), '~').slice(0, 300)
}

function apply(event: UpdateEvent) {
  if (!deps) return
  const version = event.type === 'available' ? event.version : state.version
  const autoUpdate = deps.settings().autoUpdate && !givenUpOn(version)
  const next = nextUpdateState(state, event, { can, autoUpdate, asked, now: Date.now() })
  if (next === state) return
  state = next
  deps.onChange(updateStatus())
}

// The library's updater for this system. Only touched in a copy that really checks.
const updater = () => electronUpdater.autoUpdater

function failed(e: unknown) {
  // The library's own name for the problem (such as ERR_UPDATER_CHANNEL_FILE_NOT_FOUND) comes first.
  const code = (e as { code?: unknown } | null)?.code
  const message = `${typeof code === 'string' ? `${code} ` : ''}${e instanceof Error ? e.message : String(e)}`
  const online = deps?.isOnline() ?? true
  const problem = explainUpdateError(message, online)
  log('failed:', problem, scrub(message))
  // Only a file that was refused counts toward giving up on a version; a dropped connection is
  // simply tried again at the next check. Counted once per download: a Mac reports a failure twice.
  if (state.kind === 'downloading' && state.version && fileWasRefused(problem)) failures.set(state.version, (failures.get(state.version) ?? 0) + 1)
  if (state.kind === 'downloading') stopWaitingForSystem()
  apply({ type: 'error', message, online })
}

export function startUpdates(d: UpdateDeps) {
  deps = d
  can = canInstall({ official: d.official, platform: process.platform, macSigned: d.macSigned })

  // For screenshots and tests: start in a given state and never touch the network. Read once from
  // the environment akouo was started with; nothing inside the app or on a web page can set it.
  // The installed official app ignores it.
  const test = !app.isPackaged || !d.official ? parseTestState(process.env.AKOUO_TEST_UPDATE_STATE) : null
  if (test) {
    testing = true
    state = test
    const testCan = process.env.AKOUO_TEST_UPDATE_CAN
    if (testCan === 'install' || testCan === 'notify' || testCan === 'never') can = testCan
    log('test state', state.kind)
    return
  }

  // Copies built from source never check, and neither does akouo run straight from its code.
  if (can === 'never' || !app.isPackaged) return
  active = true

  const u = updater()
  u.logger = null // it would write folder names and an install number into the log
  u.autoDownload = autoDownloads(can, d.settings().autoUpdate)
  u.autoInstallOnAppQuit = can === 'install'
  u.allowDowngrade = false
  // The library adds a number it makes up for each install to every request (for releasing to a
  // share of people at a time, which akouo does not do), and the system adds the computer's
  // language. Send the same fixed values for everyone instead. What GitHub still sees is what any
  // download shows (the computer's internet address) and, in some requests, the akouo version.
  u.requestHeaders = { 'x-user-staging-id': '0', 'accept-language': 'en' }

  u.on('checking-for-update', () => apply({ type: 'checking' }))
  u.on('update-available', (info) => {
    log('found', info.version)
    // The library reads this right after telling us, so it can still be decided per version.
    u.autoDownload = autoDownloads(can, d.settings().autoUpdate) && !givenUpOn(info.version)
    apply({ type: 'available', version: info.version })
  })
  u.on('update-not-available', () => apply({ type: 'not-available' }))
  u.on('download-progress', (p) => apply({ type: 'progress', percent: p.percent }))
  // On a Mac the library says "downloaded" when it has the file, before the system has fetched it
  // from the library and checked its signature. It is ready only when the system says so.
  u.on('update-downloaded', (info) => {
    const means = downloadedMeans(process.platform, 'library')
    log(means === 'ready' ? 'downloaded' : 'fetched, the system is checking it', info.version)
    if (means === 'ready') return apply({ type: 'downloaded', version: info.version })
    apply({ type: 'fetched', version: info.version })
    fetched = info.version
    if (waitingForSystem) clearTimeout(waitingForSystem)
    waitingForSystem = setTimeout(systemStalled, READY_WITHIN_MS)
  })
  systemUpdater.on('update-downloaded', () => {
    if (downloadedMeans(process.platform, 'system') !== 'ready' || !fetched) return
    const version = fetched
    stopWaitingForSystem()
    log('downloaded and checked by the system', version)
    apply({ type: 'downloaded', version })
  })
  // The system's own errors on a Mac arrive here too: the library passes them on.
  u.on('error', failed)
  // Closing the window normally only hides akouo. When it quits to install, let it close.
  systemUpdater.on('before-quit-for-update', () => deps?.allowQuit())

  setTimeout(() => void checkQuietly(), FIRST_CHECK_MS)
  setInterval(() => void checkQuietly(), CHECK_EVERY_MS)
  // The six-hour timer does not count time asleep. On waking, check if the last one is that old,
  // or if one was skipped because the computer was offline.
  powerMonitor.on('resume', () => {
    if (waitingForNetwork || Date.now() - lastTry >= CHECK_EVERY_MS) void checkQuietly()
  })
}

function stopWaitingForSystem() {
  if (waitingForSystem) clearTimeout(waitingForSystem)
  waitingForSystem = null
  fetched = ''
}

// The Mac has had the file for ten minutes and said neither "ready" nor "refused". Stop waiting,
// say so, and leave this version alone until akouo is opened again, so "Check now" works.
function systemStalled() {
  waitingForSystem = null
  if (state.kind !== 'downloading' || !fetched) return
  log('the system did not finish checking', fetched)
  failures.set(fetched, TRIES_PER_VERSION)
  asked = false
  apply({ type: 'stalled' })
}

function stopWaitingForNetwork() {
  if (waitingForNetwork) clearInterval(waitingForNetwork)
  waitingForNetwork = null
}

async function check() {
  try {
    // With "Update automatically" on, the download follows by itself; its failure is reported
    // through the 'error' event, so the promise is only kept from going unhandled.
    const result = await updater().checkForUpdates()
    // No answer at all: the library cannot check from this kind of install (on Linux it only
    // works from an AppImage). Say so when asked, rather than leave "Check now" doing nothing.
    if (!result) failed(new Error('the updater is not available in this install'))
    result?.downloadPromise?.catch(() => {})
  } catch {
    /* already reported through the 'error' event */
  }
}

// The checks akouo makes by itself. With "Update automatically" off it waits for "Check now",
// in a copy that can only tell you about a new version too.
async function checkQuietly() {
  if (!active || !deps || asked) return
  if (!checksByItself(can, deps.settings().autoUpdate)) return stopWaitingForNetwork()
  if (state.kind === 'ready' || state.kind === 'downloading') return
  lastTry = Date.now()
  if (!deps.isOnline()) {
    // Nothing to try now. Look (without sending anything) for the network coming back, and check then.
    waitingForNetwork ??= setInterval(() => deps?.isOnline() && void checkQuietly(), BACK_ONLINE_EVERY_MS)
    return
  }
  stopWaitingForNetwork()
  await check()
}

// "Check now". A failure here is shown, in plain words.
export async function checkNow(): Promise<UpdateStatus> {
  if (!active || !deps || asked || state.kind === 'ready' || state.kind === 'downloading') return updateStatus()
  asked = true
  lastTry = Date.now()
  try {
    if (!deps.isOnline()) {
      apply({ type: 'checking' })
      apply({ type: 'error', message: 'offline', online: false })
    } else await check()
  } finally {
    asked = false
  }
  return updateStatus()
}

// "Download", for when "Update automatically" is off.
export async function downloadNow(): Promise<UpdateStatus> {
  if (!active || can !== 'install' || asked || state.kind !== 'available') return updateStatus()
  asked = true
  apply({ type: 'download-asked' })
  try {
    await updater().downloadUpdate()
  } catch {
    /* already reported through the 'error' event */
  } finally {
    asked = false
  }
  return updateStatus()
}

// When "Update automatically" is switched on or off.
export function applyUpdateSetting(settings: Settings) {
  if (!active) return
  updater().autoDownload = autoDownloads(can, settings.autoUpdate)
  if (settings.autoUpdate) {
    // Switched on with a version already found: fetch it now, quietly.
    if (state.kind === 'available' && can === 'install' && !givenUpOn(state.version)) {
      apply({ type: 'download-asked' })
      updater().downloadUpdate().catch(() => {})
    } else void checkQuietly()
  }
}

// "Restart to update". Refused while a dictation is being recorded or processed, while a speech
// model is downloading, and until the update is downloaded and checked. akouo never restarts
// unless the person asks here, and when it does it quits at once: nothing is left waiting that
// could quit akouo later by itself. Quitting normally installs the update too.
export function restartToUpdate(): RestartAnswer {
  if (!deps) return { ok: false, reason: 'notReady' }
  const reason = restartRefusal({
    ready: state.kind === 'ready' && (testing || (active && can === 'install')),
    dictationState: deps.dictationState(),
    modelDownloading: deps.modelDownloading()
  })
  if (reason) return { ok: false, reason }
  if (testing) return { ok: false, reason: 'test' }
  log('restarting to install', state.version)
  // Install without showing the installer, then open akouo again.
  updater().quitAndInstall(true, true)
  return { ok: true }
}
