import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/shared/defaults'
import type { Settings } from '../src/shared/types'
import type { UpdateStatus } from '../src/shared/updates'

// The main-process side of updates, with Electron and the updater library replaced by stand-ins
// that record what they are asked to do. Nothing here touches the network.
class FakeUpdater extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = false
  allowDowngrade = true
  logger: unknown = console
  requestHeaders: Record<string, string> | null = null
  checks = 0
  downloads = 0
  restarts: unknown[][] = []
  newer: string | null = null // the version GitHub would offer
  failWith: Error | null = null
  mac = false // like the Mac updater: "downloaded" comes before the system has checked the file
  async checkForUpdates() {
    this.checks++
    this.emit('checking-for-update')
    if (this.failWith) {
      this.emit('error', this.failWith)
      throw this.failWith
    }
    if (!this.newer) {
      this.emit('update-not-available', { version: '0.2.3' })
      return { isUpdateAvailable: false }
    }
    this.emit('update-available', { version: this.newer })
    // As in the library: whether to download is read after the event.
    return { isUpdateAvailable: true, downloadPromise: this.autoDownload ? this.downloadUpdate() : null }
  }
  systemDone: (() => void) | null = null
  systemFail: ((e: Error) => void) | null = null
  async downloadUpdate() {
    this.downloads++
    this.emit('download-progress', { percent: 50 })
    this.emit('update-downloaded', { version: this.newer })
    if (!this.mac) return []
    // The system (Squirrel) now fetches the file and checks it. The test decides how that ends.
    return new Promise<string[]>((resolve, reject) => {
      this.systemDone = () => {
        systemUpdater.emit('update-downloaded')
        resolve([])
      }
      this.systemFail = (e) => {
        this.emit('error', e) // the library passes the system's error on…
        this.emit('error', e) // …and reports the failed download itself
        reject(e)
      }
    })
  }
  quitAndInstall(...args: unknown[]) {
    this.restarts.push(args)
  }
}

const made: FakeUpdater[] = []
const electronApp = { isPackaged: true, getVersion: () => '0.2.3', getPath: () => '/home/someone' }
const systemUpdater = new EventEmitter()
const powerMonitor = new EventEmitter()

vi.mock('electron', () => ({ app: electronApp, autoUpdater: systemUpdater, powerMonitor }))
vi.mock('electron-updater', () => ({
  // Like the library, the updater is only made when first asked for.
  get autoUpdater() {
    if (!made.length) made.push(new FakeUpdater())
    return made[0]
  }
}))

const realPlatform = process.platform
const setPlatform = (value: string) => Object.defineProperty(process, 'platform', { value })

interface World {
  updates: typeof import('../src/main/updates')
  settings: Settings
  dictation: { state: string }
  models: { downloading: boolean }
  online: { value: boolean }
  changes: UpdateStatus[]
  allowedQuit: { count: number }
}

async function start(o: { platform?: string; official?: boolean; macSigned?: boolean; autoUpdate?: boolean } = {}): Promise<World> {
  setPlatform(o.platform ?? 'win32')
  const updates = await import('../src/main/updates')
  const world: World = {
    updates,
    settings: { ...DEFAULT_SETTINGS, autoUpdate: o.autoUpdate ?? true },
    dictation: { state: 'idle' },
    models: { downloading: false },
    online: { value: true },
    changes: [],
    allowedQuit: { count: 0 }
  }
  updates.startUpdates({
    official: o.official ?? true,
    macSigned: o.macSigned ?? false,
    settings: () => world.settings,
    dictationState: () => world.dictation.state,
    modelDownloading: () => world.models.downloading,
    isOnline: () => world.online.value,
    onChange: (s) => world.changes.push(s),
    allowQuit: () => world.allowedQuit.count++
  })
  return world
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  made.length = 0
  electronApp.isPackaged = true
  systemUpdater.removeAllListeners()
  powerMonitor.removeAllListeners()
  delete process.env.AKOUO_TEST_UPDATE_STATE
  delete process.env.AKOUO_TEST_UPDATE_CAN
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  setPlatform(realPlatform)
})

const SIX_HOURS = 6 * 60 * 60_000

describe('who checks', () => {
  it('never checks, or even makes the updater, in a copy built from source', async () => {
    const w = await start({ official: false })
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 3)
    await w.updates.checkNow()
    expect(made).toHaveLength(0)
    expect(w.updates.updateStatus()).toEqual({ state: { kind: 'idle' }, can: 'never', version: '0.2.3' })
  })

  it('never checks when akouo is run straight from its code', async () => {
    electronApp.isPackaged = false
    const w = await start()
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 3)
    await w.updates.checkNow()
    expect(made).toHaveLength(0)
  })

  it('checks 15 seconds after launch and then every six hours', async () => {
    await start()
    const u = made[0]
    await vi.advanceTimersByTimeAsync(14_000)
    expect(u.checks).toBe(0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(u.checks).toBe(1)
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(u.checks).toBe(2)
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(u.checks).toBe(3)
  })

  it('sets the library up to download quietly, install on quit, and say nothing about the person', async () => {
    await start()
    const u = made[0]
    expect(u.autoDownload).toBe(true)
    expect(u.autoInstallOnAppQuit).toBe(true)
    expect(u.allowDowngrade).toBe(false)
    expect(u.logger).toBeNull()
    expect(u.requestHeaders).toEqual({ 'x-user-staging-id': '0', 'accept-language': 'en' })
  })

  it('skips its own check while offline, and checks as soon as the network is back', async () => {
    const w = await start()
    w.online.value = false
    await vi.advanceTimersByTimeAsync(15_000)
    expect(made[0].checks).toBe(0)
    expect(w.changes).toEqual([])
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(made[0].checks).toBe(0)
    w.online.value = true
    await vi.advanceTimersByTimeAsync(60_000)
    expect(made[0].checks).toBe(1)
    // Once, not every minute from then on.
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(made[0].checks).toBe(1)
  })

  it('checks on waking from sleep when a check was skipped offline', async () => {
    const w = await start()
    w.online.value = false
    await vi.advanceTimersByTimeAsync(15_000)
    w.online.value = true
    powerMonitor.emit('resume')
    await vi.advanceTimersByTimeAsync(0)
    expect(made[0].checks).toBe(1)
  })

  it('checks on waking from sleep only when the last check is six hours old', async () => {
    await start()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(made[0].checks).toBe(1)
    powerMonitor.emit('resume')
    await vi.advanceTimersByTimeAsync(0)
    expect(made[0].checks).toBe(1)
    // Asleep for seven hours: the clock moved, the timers did not.
    vi.setSystemTime(Date.now() + 7 * 60 * 60_000)
    powerMonitor.emit('resume')
    await vi.advanceTimersByTimeAsync(0)
    expect(made[0].checks).toBe(2)
  })
})

describe('a newer version, where akouo can install it', () => {
  it('downloads it in the background and waits: it never restarts by itself', async () => {
    const w = await start()
    const u = made[0]
    u.newer = '0.3.0'
    await vi.advanceTimersByTimeAsync(15_000)
    expect(u.downloads).toBe(1)
    expect(w.updates.updateStatus().state).toMatchObject({ kind: 'ready', version: '0.3.0' })
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 4)
    expect(u.restarts).toEqual([])
    // Once ready it has no reason to ask GitHub again.
    expect(u.checks).toBe(1)
  })

  it('refuses to restart while recording or processing, and restarts when asked otherwise', async () => {
    const w = await start()
    const u = made[0]
    u.newer = '0.3.0'
    await vi.advanceTimersByTimeAsync(15_000)
    for (const state of ['recording', 'transcribing', 'cleaning']) {
      w.dictation.state = state
      expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'busy' })
    }
    expect(u.restarts).toEqual([])
    w.dictation.state = 'idle'
    expect(w.updates.restartToUpdate()).toEqual({ ok: true })
    expect(u.restarts).toEqual([[true, true]])
  })

  it('refuses to restart while a speech model is downloading', async () => {
    const w = await start()
    made[0].newer = '0.3.0'
    await vi.advanceTimersByTimeAsync(15_000)
    w.models.downloading = true
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'modelDownload' })
    expect(made[0].restarts).toEqual([])
    w.models.downloading = false
    expect(w.updates.restartToUpdate()).toEqual({ ok: true })
  })

  it('does not restart when nothing is downloaded', async () => {
    const w = await start()
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'notReady' })
    expect(made[0].restarts).toEqual([])
  })

  it('lets the windows close when akouo quits to install', async () => {
    const w = await start()
    systemUpdater.emit('before-quit-for-update')
    expect(w.allowedQuit.count).toBe(1)
  })
})

describe('a signed Mac: the system checks the update after the library has the file', () => {
  async function fetched() {
    const w = await start({ platform: 'darwin', macSigned: true })
    const u = made[0]
    u.mac = true
    u.newer = '0.3.0'
    await vi.advanceTimersByTimeAsync(15_000)
    return { w, u }
  }

  it('is not ready when the library says downloaded, and Restart is refused', async () => {
    const { w, u } = await fetched()
    expect(w.updates.updateStatus().state).toMatchObject({ kind: 'downloading', version: '0.3.0', percent: 100 })
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'notReady' })
    // Nothing was left waiting that could quit akouo later, for example in the middle of a recording.
    expect(u.restarts).toEqual([])
    w.dictation.state = 'recording'
    u.systemDone!()
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(u.restarts).toEqual([])
  })

  it('is ready when the system says downloaded, and then restarts at once when asked', async () => {
    const { w, u } = await fetched()
    u.systemDone!()
    await vi.advanceTimersByTimeAsync(0)
    expect(w.updates.updateStatus().state).toMatchObject({ kind: 'ready', version: '0.3.0' })
    w.dictation.state = 'cleaning'
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'busy' })
    w.dictation.state = 'idle'
    expect(w.updates.restartToUpdate()).toEqual({ ok: true })
    expect(u.restarts).toHaveLength(1)
  })

  it('clears the update when the system refuses it, tries that version once more, then leaves it', async () => {
    const { w, u } = await fetched()
    u.systemFail!(new Error('Code signature at URL file:///x did not pass validation'))
    await vi.advanceTimersByTimeAsync(0)
    // Quiet: no error shown, no "ready", the version is offered again.
    expect(w.updates.updateStatus().state).toMatchObject({ kind: 'available', version: '0.3.0' })
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'notReady' })

    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(u.downloads).toBe(2)
    u.systemFail!(new Error('Code signature at URL file:///x did not pass validation'))
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 5)
    expect(u.downloads).toBe(2)
    expect(w.updates.updateStatus().state).toMatchObject({ kind: 'available', version: '0.3.0' })

    // A later version is a fresh start.
    u.newer = '0.3.1'
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(u.downloads).toBe(3)
  })

  it('tries again at every check after a dropped connection: that is not the file being refused', async () => {
    const { w, u } = await fetched()
    for (let n = 2; n <= 4; n++) {
      u.systemFail!(new Error('net::ERR_CONNECTION_RESET'))
      await vi.advanceTimersByTimeAsync(SIX_HOURS)
      expect(u.downloads).toBe(n)
    }
    expect(w.updates.updateStatus().state.kind).toBe('downloading')
  })

  it('stops waiting after ten minutes without an answer from the system, and does not loop', async () => {
    const { w, u } = await fetched()
    await vi.advanceTimersByTimeAsync(9 * 60_000)
    expect(w.updates.updateStatus().state.kind).toBe('downloading')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(w.updates.updateStatus().state).toMatchObject({ kind: 'error', message: 'notFinished' })
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'notReady' })
    // "Check now" works again, and the same version is not fetched again in this launch.
    expect((await w.updates.checkNow()).state).toMatchObject({ kind: 'available', version: '0.3.0' })
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 3)
    expect(u.downloads).toBe(1)
    // If the system does answer after all, the update is ready.
    u.systemDone!()
    await vi.advanceTimersByTimeAsync(0)
    expect(w.updates.updateStatus().state).toMatchObject({ kind: 'ready', version: '0.3.0' })
  })

  it('does not time out an update the system finished checking', async () => {
    const { w, u } = await fetched()
    u.systemDone!()
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(w.updates.updateStatus().state.kind).toBe('ready')
  })

  it('shows why when the person asked for the download', async () => {
    const w = await start({ platform: 'darwin', macSigned: true, autoUpdate: false })
    const u = made[0]
    u.mac = true
    u.newer = '0.3.0'
    await w.updates.checkNow()
    const asked = w.updates.downloadNow()
    await vi.advanceTimersByTimeAsync(0)
    u.systemFail!(new Error('Code signature at URL file:///x did not pass validation'))
    expect((await asked).state).toMatchObject({ kind: 'error', message: 'signature' })
  })
})

describe('"Update automatically" switched off', () => {
  it('does not check by itself, and downloads only when asked', async () => {
    const w = await start({ autoUpdate: false })
    const u = made[0]
    u.newer = '0.3.0'
    expect(u.autoDownload).toBe(false)
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 2)
    expect(u.checks).toBe(0)

    expect((await w.updates.checkNow()).state).toMatchObject({ kind: 'available', version: '0.3.0' })
    expect(u.checks).toBe(1)
    expect(u.downloads).toBe(0)

    expect((await w.updates.downloadNow()).state).toMatchObject({ kind: 'ready', version: '0.3.0' })
    expect(u.downloads).toBe(1)
    expect(u.restarts).toEqual([])
  })

  it('fetches a version already found when it is switched back on', async () => {
    const w = await start({ autoUpdate: false })
    const u = made[0]
    u.newer = '0.3.0'
    await w.updates.checkNow()
    w.settings = { ...w.settings, autoUpdate: true }
    w.updates.applyUpdateSetting(w.settings)
    await vi.advanceTimersByTimeAsync(0)
    expect(u.autoDownload).toBe(true)
    expect(u.downloads).toBe(1)
    expect(w.updates.updateStatus().state.kind).toBe('ready')
  })
})

describe('a Mac build that is not signed with a Developer ID', () => {
  it('only says a new version is out: nothing is downloaded or installed', async () => {
    const w = await start({ platform: 'darwin', macSigned: false })
    const u = made[0]
    u.newer = '0.3.0'
    expect(u.autoDownload).toBe(false)
    expect(u.autoInstallOnAppQuit).toBe(false)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(w.updates.updateStatus()).toMatchObject({ can: 'notify', state: { kind: 'notify-only', version: '0.3.0' } })
    await w.updates.downloadNow()
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'notReady' })
    w.updates.applyUpdateSetting({ ...w.settings, autoUpdate: true })
    expect(u.autoDownload).toBe(false)
    expect(u.downloads).toBe(0)
    expect(u.restarts).toEqual([])
  })

  it('stops checking by itself when the switch is off; "Check now" still works', async () => {
    const w = await start({ platform: 'darwin', macSigned: false, autoUpdate: false })
    const u = made[0]
    u.newer = '0.3.0'
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 3)
    powerMonitor.emit('resume')
    await vi.advanceTimersByTimeAsync(0)
    expect(u.checks).toBe(0)
    expect((await w.updates.checkNow()).state).toMatchObject({ kind: 'notify-only', version: '0.3.0' })
    expect(u.checks).toBe(1)
    expect(u.downloads).toBe(0)
  })

  it('checks again when the switch is turned back on', async () => {
    const w = await start({ platform: 'darwin', macSigned: false, autoUpdate: false })
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    w.settings = { ...w.settings, autoUpdate: true }
    w.updates.applyUpdateSetting(w.settings)
    await vi.advanceTimersByTimeAsync(0)
    expect(made[0].checks).toBe(1)
  })

  it('installs when the build is signed', async () => {
    const w = await start({ platform: 'darwin', macSigned: true })
    expect(w.updates.updateStatus().can).toBe('install')
    expect(made[0].autoDownload).toBe(true)
  })
})

describe('failures', () => {
  it('are quiet when akouo checked by itself: logged, nothing shown', async () => {
    const w = await start()
    const u = made[0]
    u.failWith = Object.assign(new Error('net::ERR_CONNECTION_RESET at /home/someone/Library/Caches/akouo-updater'), { code: 'ERR_X' })
    await vi.advanceTimersByTimeAsync(15_000)
    // No error and no notice; Settings says it could not check rather than "up to date".
    expect(w.updates.updateStatus().state).toEqual({ kind: 'idle', message: 'failed' })
    const logged = vi.mocked(console.log).mock.calls.map((c) => c.join(' ')).join('\n')
    expect(logged).toContain('[updates] failed: unreachable')
    // The folder that holds the person's account name is not written to the log.
    expect(logged).not.toContain('/home/someone')
    // Tried again at the next check.
    u.failWith = null
    await vi.advanceTimersByTimeAsync(SIX_HOURS)
    expect(w.updates.updateStatus().state.kind).toBe('none')
  })

  it('are shown, in plain words, after "Check now"', async () => {
    const w = await start()
    made[0].failWith = new Error('net::ERR_CONNECTION_RESET')
    expect((await w.updates.checkNow()).state).toEqual({ kind: 'error', message: 'unreachable' })
    w.online.value = false
    expect((await w.updates.checkNow()).state).toEqual({ kind: 'error', message: 'offline' })
    // Offline, GitHub is not even tried.
    expect(made[0].checks).toBe(1)
  })
})

describe('the state forced from the environment, for screenshots', () => {
  it('is ignored by the installed official app', async () => {
    process.env.AKOUO_TEST_UPDATE_STATE = '{"kind":"ready","version":"6.6.6"}'
    process.env.AKOUO_TEST_UPDATE_CAN = 'never'
    const w = await start({ official: true })
    expect(w.updates.updateStatus()).toEqual({ state: { kind: 'idle' }, can: 'install', version: '0.2.3' })
    expect(made).toHaveLength(1)
  })

  it('works in the official build run straight from its code', async () => {
    electronApp.isPackaged = false
    process.env.AKOUO_TEST_UPDATE_STATE = '{"kind":"ready","version":"0.3.0"}'
    const w = await start({ official: true })
    expect(w.updates.updateStatus().state).toEqual({ kind: 'ready', version: '0.3.0' })
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'test' })
    expect(made).toHaveLength(0)
  })

  it('starts in that state and never makes the updater', async () => {
    process.env.AKOUO_TEST_UPDATE_STATE = '{"kind":"ready","version":"0.3.0"}'
    process.env.AKOUO_TEST_UPDATE_CAN = 'install'
    const w = await start({ official: false })
    expect(w.updates.updateStatus()).toEqual({ state: { kind: 'ready', version: '0.3.0' }, can: 'install', version: '0.2.3' })
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 2)
    await w.updates.checkNow()
    await w.updates.downloadNow()
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'test' })
    w.dictation.state = 'recording'
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'busy' })
    expect(made).toHaveLength(0)
  })

  it('is read only when akouo starts: setting it later changes nothing', async () => {
    const w = await start()
    process.env.AKOUO_TEST_UPDATE_STATE = '{"kind":"ready","version":"6.6.6"}'
    await w.updates.checkNow()
    expect(w.updates.updateStatus().state).toEqual({ kind: 'none', checkedAt: expect.any(Number) })
  })
})
