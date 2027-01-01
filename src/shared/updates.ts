// Automatic updates: the rules and the wording, with nothing from Electron in them, so they can be
// tested. The part that talks to GitHub and installs is src/main/updates.ts.

// Where akouo is with its updates.
//   idle        nothing to show: no check yet, or (message 'failed') the last one failed quietly
//   checking    the person pressed "Check now" and the answer is not in yet
//   none        the last check found nothing newer
//   available   a newer version exists and waits for the person to ask for the download
//   downloading it is being downloaded; at 100 the system is still checking it (on a Mac)
//   ready       it is downloaded, and is installed when akouo quits or restarts
//   notify-only a newer version exists, and this copy cannot install it by itself
//   error       "Check now" (or a download the person asked for) failed; `message` says why
export type UpdateKind = 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'notify-only' | 'error'
export type UpdateState = {
  kind: UpdateKind
  version?: string // the newer version
  percent?: number // how far the download is, 0 to 100
  message?: string // for 'error': an UpdateProblem. For 'idle': 'failed' after a check that failed quietly
  checkedAt?: number // when GitHub last answered a check
}

// What this copy of akouo may do about a newer version.
export type UpdateAbility = 'install' | 'notify' | 'never'
// Why a check or a download failed. The words for each are in the interface strings (updates.error.*).
// notFinished: the file came, but the system never said it was ready to install (Mac).
export type UpdateProblem = 'offline' | 'unreachable' | 'notPublished' | 'signature' | 'notFinished' | 'unknown'
// What the windows are told: the state, what this copy may do, and the version that is running.
export type UpdateStatus = { state: UpdateState; can: UpdateAbility; version: string }
// Why Restart was refused. busy: a dictation is being recorded or processed. modelDownload: a
// speech model is being downloaded. notReady: the update is not downloaded and checked yet.
// test: the state was forced for a screenshot, so there is nothing to install.
export type RestartRefusal = 'busy' | 'modelDownload' | 'notReady' | 'test'
export type RestartAnswer = { ok: true } | { ok: false; reason: RestartRefusal }

const KINDS: UpdateKind[] = ['idle', 'checking', 'none', 'available', 'downloading', 'ready', 'notify-only', 'error']

const RELEASES = 'https://github.com/caydencolasse/akouo/releases'
// Where a copy that cannot install updates sends you for the new version.
export const DOWNLOAD_URL = 'https://www.akouo.ai/'

// "What's new": the page of that release.
export function releaseUrl(version: string | undefined): string {
  return version && /^\d+\.\d+\.\d+[\w.-]*$/.test(version) ? `${RELEASES}/tag/v${version}` : `${RELEASES}/latest`
}

// Copies built from source never check. A Mac only installs an update when the running app is
// signed with a Developer ID (macOS refuses otherwise), so other Mac builds only tell you.
// Linux has no installer from akouo that can replace itself, so it only tells you too.
export function canInstall(build: { official: boolean; platform: string; macSigned: boolean }): UpdateAbility {
  if (!build.official) return 'never'
  if (build.platform === 'darwin') return build.macSigned ? 'install' : 'notify'
  if (build.platform === 'win32') return 'install'
  return 'notify'
}

// Whether akouo looks for a newer version by itself. "Update automatically" (or, in a copy that
// can only tell you, "Check for new versions automatically") switches this off; "Check now" still works.
export function checksByItself(can: UpdateAbility, autoUpdate: boolean): boolean {
  return can !== 'never' && autoUpdate
}

// Whether a failed download means the file itself was refused (so fetching the same version again
// would fail the same way), as opposed to a connection that dropped.
export function fileWasRefused(problem: UpdateProblem): boolean {
  return problem === 'signature'
}

// Whether a newer version is downloaded without asking.
export function autoDownloads(can: UpdateAbility, autoUpdate: boolean): boolean {
  return can === 'install' && autoUpdate
}

// Restarting would lose what you are saying, or what is being turned into text.
export function canRestartNow(dictationState: string): boolean {
  return dictationState !== 'recording' && dictationState !== 'transcribing' && dictationState !== 'cleaning'
}

// Whether akouo may quit to install right now, and if not, why. Asked at the moment of quitting.
export function restartRefusal(now: { ready: boolean; dictationState: string; modelDownloading: boolean }): RestartRefusal | null {
  if (!now.ready) return 'notReady'
  if (!canRestartNow(now.dictationState)) return 'busy'
  if (now.modelDownloading) return 'modelDownload'
  return null
}

// What "downloaded" means, by who says it. On a Mac the updater library says so when it has the
// file, but the system (Squirrel) then fetches it from the library and checks its signature; only
// the system's own "downloaded" means it can be installed. Elsewhere the library's word is final.
export function downloadedMeans(platform: string, from: 'library' | 'system'): 'ready' | 'fetched' | 'nothing' {
  if (platform === 'darwin') return from === 'system' ? 'ready' : 'fetched'
  return from === 'library' ? 'ready' : 'nothing'
}

// Turns the updater's own error text into one of a few reasons akouo can put in plain words.
export function explainUpdateError(raw: string, online: boolean): UpdateProblem {
  if (!online || /ERR_INTERNET_DISCONNECTED/.test(raw)) return 'offline'
  if (/not signed by the application owner|code signature|ERR_UPDATER_INVALID_SIGNATURE|checksum mismatch|ERR_CHECKSUM_MISMATCH/i.test(raw)) return 'signature'
  // The release exists, but the files the updater reads are not attached to it (yet).
  if (/ERR_UPDATER_(CHANNEL_FILE|LATEST_VERSION|RELEASE|ASSET|ZIP_FILE)_NOT_FOUND|ERR_UPDATER_NO_PUBLISHED_VERSIONS|ERR_UPDATER_NO_FILES_PROVIDED|\b404\b/.test(raw)) return 'notPublished'
  if (/net::ERR_|ETIMEDOUT|ECONNRE|ENOTFOUND|EAI_AGAIN|HttpError|timed? ?out|\b(429|5\d\d)\b/i.test(raw)) return 'unreachable'
  return 'unknown'
}

// What the updater reports, in akouo's own terms.
export type UpdateEvent =
  | { type: 'checking' }
  | { type: 'available'; version: string }
  | { type: 'not-available' }
  | { type: 'download-asked' } // the person pressed Download
  | { type: 'progress'; percent: number }
  | { type: 'fetched'; version: string } // the file is here; the system is still checking it (Mac)
  | { type: 'downloaded'; version: string } // downloaded and checked: it can be installed
  | { type: 'stalled' } // fetched, but the system never reported it ready
  | { type: 'error'; message: string; online: boolean }

export interface UpdateContext {
  can: UpdateAbility
  autoUpdate: boolean // the "Update automatically" setting
  asked: boolean // the person pressed "Check now" or "Download"; otherwise akouo is checking by itself
  now: number
}

// The next state after something the updater reports.
export function nextUpdateState(state: UpdateState, event: UpdateEvent, ctx: UpdateContext): UpdateState {
  // A downloaded update stays ready until akouo restarts, whatever a later check says.
  if (state.kind === 'ready') return state
  switch (event.type) {
    case 'checking':
      // Checks akouo makes by itself don't show, so a notice doesn't flicker every six hours.
      if (!ctx.asked || state.kind === 'downloading') return state
      return { kind: 'checking', ...(state.checkedAt ? { checkedAt: state.checkedAt } : {}) }
    case 'available':
      if (ctx.can !== 'install') return { kind: 'notify-only', version: event.version, checkedAt: ctx.now }
      if (state.kind === 'downloading' && state.version === event.version) return state
      return autoDownloads(ctx.can, ctx.autoUpdate)
        ? { kind: 'downloading', version: event.version, percent: 0, checkedAt: ctx.now }
        : { kind: 'available', version: event.version, checkedAt: ctx.now }
    case 'not-available':
      return { kind: 'none', checkedAt: ctx.now }
    case 'download-asked':
      if (ctx.can !== 'install' || state.kind !== 'available') return state
      return { ...state, kind: 'downloading', percent: 0 }
    case 'progress':
      if (state.kind !== 'downloading') return state
      return { ...state, percent: Math.max(0, Math.min(100, Math.round(event.percent))) }
    case 'fetched':
      return { kind: 'downloading', version: event.version, percent: 100, ...(state.checkedAt ? { checkedAt: state.checkedAt } : {}) }
    case 'downloaded':
      return { kind: 'ready', version: event.version, ...(state.checkedAt ? { checkedAt: state.checkedAt } : {}) }
    case 'stalled':
      // Shown whoever asked: otherwise Settings would say "getting ready" for ever.
      if (state.kind !== 'downloading') return state
      return { kind: 'error', message: 'notFinished', ...(state.checkedAt ? { checkedAt: state.checkedAt } : {}) }
    case 'error': {
      const kept = state.checkedAt ? { checkedAt: state.checkedAt } : {}
      if (ctx.asked) return { kind: 'error', message: explainUpdateError(event.message, event.online), ...kept }
      // Quiet: it is logged and tried again at the next check. A download that stopped is offered again.
      if (state.kind === 'downloading') return { kind: 'available', version: state.version, ...kept }
      // What was found before still stands. "You have the newest version" no longer does.
      if (state.kind === 'available' || state.kind === 'notify-only') return state
      return { kind: 'idle', message: 'failed', ...kept }
    }
  }
}

const PROBLEMS: UpdateProblem[] = ['offline', 'unreachable', 'notPublished', 'signature', 'notFinished', 'unknown']

// The line in the interface strings that says where the updates are, and what to fill in.
// ("{when}" in updates.state.upToDate and updates.state.lastWorked is filled in by the window, which knows how to write a time.)
export function updateWording(state: UpdateState): { key: string; vars?: Record<string, string | number> } {
  const version = state.version ?? ''
  switch (state.kind) {
    case 'idle':
      if (state.message === 'failed') return { key: state.checkedAt ? 'updates.state.lastWorked' : 'updates.state.couldNot' }
      return { key: state.checkedAt ? 'updates.state.upToDate' : 'updates.state.notChecked' }
    case 'checking':
      return { key: 'updates.state.checking' }
    case 'none':
      return { key: 'updates.state.upToDate' }
    case 'available':
      return { key: 'updates.state.available', vars: { version } }
    case 'downloading':
      if ((state.percent ?? 0) >= 100) return { key: 'updates.state.finishing', vars: { version } }
      return { key: 'updates.state.downloading', vars: { version, percent: state.percent ?? 0 } }
    case 'ready':
      return { key: 'updates.state.ready', vars: { version } }
    case 'notify-only':
      return { key: 'updates.state.notify', vars: { version } }
    case 'error':
      return { key: `updates.error.${PROBLEMS.includes(state.message as UpdateProblem) ? state.message : 'unknown'}` }
  }
}

// For screenshots and tests: the state written as JSON in the AKOUO_TEST_UPDATE_STATE environment
// variable when akouo is started. Anything that is not a state is ignored.
export function parseTestState(raw: string | undefined): UpdateState | null {
  if (!raw) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (!KINDS.includes(v.kind as UpdateKind)) return null
  const state: UpdateState = { kind: v.kind as UpdateKind }
  if (typeof v.version === 'string') state.version = v.version
  if (typeof v.percent === 'number') state.percent = v.percent
  if (typeof v.message === 'string') state.message = v.message
  if (typeof v.checkedAt === 'number') state.checkedAt = v.checkedAt
  return state
}
