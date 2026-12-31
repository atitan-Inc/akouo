// The signing flow in the main process: start, stop, paste and History, with the rest of the app
// stood in for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import { signedEntry } from '@shared/signs/compose'
import type { Library } from '@shared/signs/types'
import type { Settings, StatusEvent } from '@shared/types'

vi.mock('electron', () => ({}))
vi.mock('../src/main/store', () => ({ getSettings: vi.fn(), addHistory: vi.fn(), getHistory: () => [], audioDir: () => '/tmp' }))
vi.mock('../src/main/paste', () => ({ pasteText: vi.fn(async () => true) }))
vi.mock('../src/main/signs', () => ({ loadSigns: vi.fn(), saveSigns: vi.fn() }))
vi.mock('../src/main/billing', () => ({ canDictate: vi.fn(() => ({ ok: true })), canSilent: vi.fn(() => ({ ok: true })), recordUsage: vi.fn() }))
vi.mock('../src/main/hotkeys', () => ({ setCancelKey: vi.fn() }))
vi.mock('../src/main/transcribe', () => ({ transcribe: vi.fn() }))
vi.mock('../src/main/lipread', () => ({ lipRead: vi.fn() }))
vi.mock('../src/main/learn', () => ({ saveSample: vi.fn() }))
vi.mock('../src/main/apple', () => ({ appleWarm: vi.fn() }))
vi.mock('../src/main/ai', () => ({ chat: vi.fn() }))

import { canDictate, canSilent, recordUsage } from '../src/main/billing'
import { Dictation, type DictationHooks } from '../src/main/dictation'
import { setCancelKey } from '../src/main/hotkeys'
import { pasteText } from '../src/main/paste'
import { loadSigns, saveSigns } from '../src/main/signs'
import { addHistory, getSettings } from '../src/main/store'

const library: Library = { version: 1, signs: [{ id: 's1', text: 'thank you', kind: 'sign', examples: [], createdAt: 1 }] }

let settings: Settings
let statuses: StatusEvent[]
let hooks: DictationHooks
const lastStatus = () => statuses[statuses.length - 1]

function makeDictation(): Dictation {
  hooks = {
    broadcast: (e) => statuses.push(e),
    showOverlay: vi.fn(),
    hideOverlay: vi.fn(),
    sendToRecorder: vi.fn(),
    prepareCamera: vi.fn(async () => true),
    isAppFocused: vi.fn(() => false),
    onEntry: vi.fn()
  }
  return new Dictation(hooks)
}

/** A Dictation that is already signing. */
async function signing(): Promise<Dictation> {
  const d = makeDictation()
  d.toggleSigning()
  await vi.advanceTimersByTimeAsync(0)
  return d
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  settings = { ...DEFAULT_SETTINGS, signing: { enabled: true, hotkey: 'Control+Alt+S' } }
  vi.mocked(getSettings).mockImplementation(() => settings)
  vi.mocked(loadSigns).mockReturnValue(library)
  statuses = []
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a signed entry', () => {
  it('is marked as signed', () => {
    const e = signedEntry('see you at Kate', 'See you at Kate.', { id: '1', createdAt: 5, durationMs: 4000, processingMs: 20, language: 'en', cleanup: 'basic', pasted: true })
    expect(e).toMatchObject({ engine: 'sign', model: 'my-signs', rawText: 'see you at Kate', text: 'See you at Kate.', pasted: true })
  })
})

describe('starting and stopping signing', () => {
  it('asks for the camera, shows the pill and sends the library to the recorder', async () => {
    const d = await signing()
    expect(hooks.prepareCamera).toHaveBeenCalledOnce()
    expect(hooks.showOverlay).toHaveBeenCalledOnce()
    expect(hooks.sendToRecorder).toHaveBeenCalledWith('recorder:startSigning', { cameraId: settings.silent.cameraId, library })
    expect(setCancelKey).toHaveBeenLastCalledWith(true, expect.any(Function))
    expect(lastStatus()).toMatchObject({ state: 'recording', signing: true, silent: false })
    expect(d.isSigning).toBe(true)
  })
  it('does nothing while signing is off', async () => {
    settings.signing = { ...settings.signing, enabled: false }
    await signing()
    expect(hooks.sendToRecorder).not.toHaveBeenCalled()
    expect(statuses).toEqual([])
  })
  it('a second press stops it', async () => {
    const d = await signing()
    d.toggleSigning()
    expect(hooks.sendToRecorder).toHaveBeenLastCalledWith('recorder:stopSigning')
    expect(lastStatus()).toMatchObject({ state: 'transcribing', signing: true })
    expect(d.isSigning).toBe(false)
  })
  it('the voice and silent shortcuts do nothing while signing', async () => {
    const d = await signing()
    d.toggle()
    d.toggleSilent()
    d.start()
    await d.startSilent()
    expect(d.isSigning).toBe(true)
    expect(hooks.sendToRecorder).toHaveBeenCalledOnce() // only the start of signing
    expect(canDictate).not.toHaveBeenCalled()
    expect(canSilent).not.toHaveBeenCalled()
  })
  it('the signing shortcut does nothing during a voice recording', async () => {
    const d = makeDictation()
    d.start()
    d.toggleSigning()
    await vi.advanceTimersByTimeAsync(0)
    expect(d.current).toBe('recording')
    expect(d.isSigning).toBe(false)
    expect(hooks.sendToRecorder).toHaveBeenCalledOnce()
  })
  it('gives way to a recording started while the system was asking about the camera', async () => {
    const d = makeDictation()
    d.toggleSigning()
    d.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(d.isSigning).toBe(false)
    expect(lastStatus()).toMatchObject({ state: 'recording', signing: false })
    expect(hooks.sendToRecorder).not.toHaveBeenCalledWith('recorder:startSigning', expect.anything())
  })
  it('says so if the camera is refused', async () => {
    const d = makeDictation()
    vi.mocked(hooks.prepareCamera).mockResolvedValue(false)
    d.toggleSigning()
    await vi.advanceTimersByTimeAsync(0)
    expect(lastStatus()).toMatchObject({ state: 'error', signing: true, message: expect.stringContaining('camera') })
    expect(hooks.sendToRecorder).not.toHaveBeenCalled()
  })
  it('Esc cancels', async () => {
    const d = await signing()
    vi.mocked(setCancelKey).mock.calls[0][1]()
    expect(hooks.sendToRecorder).toHaveBeenLastCalledWith('recorder:cancel')
    expect(lastStatus()).toMatchObject({ state: 'idle', message: 'Cancelled' })
    expect(d.isSigning).toBe(false)
  })
  it('stops by itself after 5 minutes', async () => {
    const d = await signing()
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1)
    expect(d.isSigning).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(hooks.sendToRecorder).toHaveBeenLastCalledWith('recorder:stopSigning')
  })
  it('a camera failure is reported as one, and voice dictation is unmarked after it', async () => {
    const d = await signing()
    d.recorderFailed('in use')
    expect(lastStatus()).toMatchObject({ state: 'error', message: 'Camera error: in use' })
    d.start()
    expect(lastStatus()).toMatchObject({ state: 'recording', signing: false })
  })
})

describe('what was signed', () => {
  it('nothing recognised leaves no trace', async () => {
    const d = makeDictation()
    expect(await d.handleSigned('   ', 3000, [])).toBeNull()
    expect(pasteText).not.toHaveBeenCalled()
    expect(addHistory).not.toHaveBeenCalled()
    expect(saveSigns).not.toHaveBeenCalled()
    expect(hooks.hideOverlay).toHaveBeenCalled()
    expect(lastStatus()).toMatchObject({ state: 'idle', message: 'Nothing recognised' })
  })
  it('is pasted and saved without touching plan limits', async () => {
    const d = makeDictation()
    const e = await d.handleSigned('thank you', 2000, ['s1'])
    expect(e).toMatchObject({ engine: 'sign', rawText: 'thank you', text: 'Thank you', durationMs: 2000, pasted: true })
    expect(pasteText).toHaveBeenCalledOnce()
    expect(addHistory).toHaveBeenCalledWith(e)
    expect(hooks.onEntry).toHaveBeenCalledWith(e)
    expect(lastStatus()).toMatchObject({ state: 'done', text: 'Thank you' })
    expect(recordUsage).not.toHaveBeenCalled()
    expect(canDictate).not.toHaveBeenCalled()
    expect(canSilent).not.toHaveBeenCalled()
  })
  it('notes when the used signs were last used', async () => {
    vi.setSystemTime(12345)
    await makeDictation().handleSigned('thank you', 2000, ['s1'])
    expect(vi.mocked(saveSigns).mock.calls[0][0].signs[0].lastUsedAt).toBe(12345)
  })
  it('still finishes when the signs file cannot be written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(saveSigns).mockImplementationOnce(() => {
      throw new Error('blocked')
    })
    const e = await makeDictation().handleSigned('thank you', 2000, ['s1'])
    expect(e?.error).toBeUndefined()
    expect(addHistory).toHaveBeenCalledOnce()
    expect(lastStatus()).toMatchObject({ state: 'done' })
    expect(warn).toHaveBeenCalled()
  })
  it('is not pasted into akouo itself', async () => {
    const d = makeDictation()
    vi.mocked(hooks.isAppFocused).mockReturnValue(true)
    const e = await d.handleSigned('thank you', 2000, ['s1'])
    expect(pasteText).not.toHaveBeenCalled()
    expect(e?.pasted).toBe(false)
  })
  it('keeps the text in History if pasting fails', async () => {
    vi.mocked(pasteText).mockRejectedValueOnce(new Error('no keyboard'))
    const e = await makeDictation().handleSigned('thank you', 2000, [])
    expect(e).toMatchObject({ engine: 'sign', rawText: 'thank you', error: 'no keyboard' })
    expect(addHistory).toHaveBeenCalledWith(e)
    expect(lastStatus()).toMatchObject({ state: 'error', message: 'no keyboard' })
  })
})
