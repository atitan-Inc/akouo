// Automatic updates. The official app looks at the releases of akouo's public GitHub repository,
// downloads a newer version in the background and installs it the next time akouo quits.
// It never restarts akouo by itself. The rules and the wording are in src/shared/updates.ts.
import { app, autoUpdater as systemUpdater } from 'electron'
import * as electronUpdater from 'electron-updater'
import type { Settings } from '@shared/types'
import {
  autoDownloads,
  canInstall,
  canRestartNow,
  explainUpdateError,
  nextUpdateState,
  parseTestState,
  type RestartAnswer,
  type UpdateAbility,
  type UpdateEvent,
  type UpdateState,
  type UpdateStatus
} from '@shared/updates'

const FIRST_CHECK_MS = 15_000 // after launch, once akouo has settled
const CHECK_EVERY_MS = 6 * 60 * 60_000

export interface UpdateDeps {
  official: boolean // the downloadable app, not a copy built from source
  macSigned: boolean // the Mac build was signed with a Developer ID
  settings: () => Settings
  dictationState: () => string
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
  const next = nextUpdateState(state, event, { can, autoUpdate: deps.settings().autoUpdate, asked, now: Date.now() })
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
  log('failed:', explainUpdateError(message, online), scrub(message))
  apply({ type: 'error', message, online })
}

export function startUpdates(d: UpdateDeps) {
  deps = d
  can = canInstall({ official: d.official, platform: process.platform, macSigned: d.macSigned })

  // For screenshots and tests: start in a given state and never touch the network. Read once from
  // the environment akouo was started with; nothing inside the app or on a web page can set it.
  const test = parseTestState(process.env.AKOUO_TEST_UPDATE_STATE)
  if (test) {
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
  // language. Send the same fixed values for everyone instead, so the request carries nothing
  // about the person or the computer.
  u.requestHeaders = { 'x-user-staging-id': '0', 'accept-language': 'en' }

  u.on('checking-for-update', () => apply({ type: 'checking' }))
  u.on('update-available', (info) => {
    log('found', info.version)
    apply({ type: 'available', version: info.version })
  })
  u.on('update-not-available', () => apply({ type: 'not-available' }))
  u.on('download-progress', (p) => apply({ type: 'progress', percent: p.percent }))
  u.on('update-downloaded', (info) => {
    log('downloaded', info.version)
    apply({ type: 'downloaded', version: info.version })
  })
  u.on('error', failed)
  // Closing the window normally only hides akouo. When it quits to install, let it close.
  systemUpdater.on('before-quit-for-update', () => deps?.allowQuit())

  setTimeout(() => void checkQuietly(), FIRST_CHECK_MS)
  setInterval(() => void checkQuietly(), CHECK_EVERY_MS)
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

// The checks akouo makes by itself. With "Update automatically" off it waits for "Check now".
async function checkQuietly() {
  if (!active || !deps || asked) return
  if (can === 'install' && !deps.settings().autoUpdate) return
  if (state.kind === 'ready' || state.kind === 'downloading') return
  if (!deps.isOnline()) return // nothing to try; the next check is in six hours
  await check()
}

// "Check now". A failure here is shown, in plain words.
export async function checkNow(): Promise<UpdateStatus> {
  if (!active || !deps || asked || state.kind === 'ready' || state.kind === 'downloading') return updateStatus()
  asked = true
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
    if (state.kind === 'available') {
      apply({ type: 'download-asked' })
      updater().downloadUpdate().catch(() => {})
    } else void checkQuietly()
  }
}

// "Restart to update". Refused while a dictation is being recorded or processed; akouo never
// restarts unless the person asks here. Quitting normally installs the update too.
export function restartToUpdate(): RestartAnswer {
  if (!deps || !canRestartNow(deps.dictationState())) return { ok: false, reason: 'busy' }
  if (!active || can !== 'install' || state.kind !== 'ready') return { ok: false, reason: 'notReady' }
  log('restarting to install', state.version)
  // Install without showing the installer, then open akouo again.
  updater().quitAndInstall(true, true)
  return { ok: true }
}
