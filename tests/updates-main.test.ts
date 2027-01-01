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
    return { isUpdateAvailable: true, downloadPromise: this.autoDownload ? this.downloadUpdate() : null }
  }
  async downloadUpdate() {
    this.downloads++
    this.emit('download-progress', { percent: 50 })
    this.emit('update-downloaded', { version: this.newer })
    return []
  }
  quitAndInstall(...args: unknown[]) {
    this.restarts.push(args)
  }
}

const made: FakeUpdater[] = []
const electronApp = { isPackaged: true, getVersion: () => '0.2.3', getPath: () => '/home/someone' }
const systemUpdater = new EventEmitter()

vi.mock('electron', () => ({ app: electronApp, autoUpdater: systemUpdater }))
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
    online: { value: true },
    changes: [],
    allowedQuit: { count: 0 }
  }
  updates.startUpdates({
    official: o.official ?? true,
    macSigned: o.macSigned ?? false,
    settings: () => world.settings,
    dictationState: () => world.dictation.state,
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

  it('skips its own check while offline, without showing anything', async () => {
    const w = await start()
    w.online.value = false
    await vi.advanceTimersByTimeAsync(15_000)
    expect(made[0].checks).toBe(0)
    expect(w.changes).toEqual([])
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
    expect(w.changes).toEqual([])
    expect(w.updates.updateStatus().state).toEqual({ kind: 'idle' })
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
  it('starts in that state and never makes the updater', async () => {
    process.env.AKOUO_TEST_UPDATE_STATE = '{"kind":"ready","version":"0.3.0"}'
    process.env.AKOUO_TEST_UPDATE_CAN = 'install'
    const w = await start({ official: false })
    expect(w.updates.updateStatus()).toEqual({ state: { kind: 'ready', version: '0.3.0' }, can: 'install', version: '0.2.3' })
    await vi.advanceTimersByTimeAsync(SIX_HOURS * 2)
    await w.updates.checkNow()
    await w.updates.downloadNow()
    expect(w.updates.restartToUpdate()).toEqual({ ok: false, reason: 'notReady' })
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
