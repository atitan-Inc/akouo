// Working offline: cleanup and speech-to-text use what is on the computer, and nothing new leaves it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../src/main/ai', async (original) => ({ ...(await original<typeof import('../src/main/ai')>()), chat: vi.fn() }))
vi.mock('../src/main/available', () => ({ currentAvailable: vi.fn(), refreshAvailable: vi.fn(async () => {}) }))
vi.mock('../src/main/store', () => ({ getSecret: vi.fn(() => 'key'), binDir: () => '/nowhere', modelsDir: () => '/models' }))
vi.mock('../src/main/paths', () => ({ resourcesBin: () => '/nowhere' }))
vi.mock('../src/main/transcribe/engine', () => ({ findEngineBinary: vi.fn(), transcribeLocal: vi.fn() }))
vi.mock('node:fs', async (original) => ({ ...(await original<typeof import('node:fs')>()), existsSync: vi.fn(), readFileSync: vi.fn(() => Buffer.from('wav')) }))
import { existsSync } from 'node:fs'
import { AiError, chat } from '../src/main/ai'
import { currentAvailable } from '../src/main/available'
import { cleanup, recleanup, warmInstructions } from '../src/main/cleanup'
import { failedJustNow, forgetFailures } from '../src/main/failures'
import { transcribe } from '../src/main/transcribe'
import { findEngineBinary, transcribeLocal } from '../src/main/transcribe/engine'
import { lipRead } from '../src/main/lipread'
import { chooseAttempts, type Available } from '../src/shared/auto'
import { withDefaults } from '../src/shared/defaults'
import type { Settings } from '../src/shared/types'

const online = () => true
const offline = () => false
const have = (patch: Partial<Available> = {}): Available => ({ keys: {}, appleReady: false, localModels: [], customModels: [], ...patch })
const settings = (ai: Partial<Settings['ai']> = {}, auto: Partial<Settings['ai']['auto']> = {}, patch: Partial<Settings> = {}): Settings => {
  const base = withDefaults({ cleanupMode: 'ai' })
  return { ...base, ...patch, ai: { ...base.ai, provider: 'anthropic', ...ai, auto: { ...base.ai.auto, ...auto } } }
}
const said = 'we should move the meeting to thursday'
const basic = 'We should move the meeting to thursday'
const done = 'We should move the meeting to Thursday.'
const offlineNone = 'You were offline and no model on this computer could clean this up, so the basic cleanup was used.'
const qwen = { provider: 'local', model: 'qwen3:8b' }
const unreachable = () => new AiError("Couldn't reach Claude. Check your internet connection.", undefined, true)
const refused = () => new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })
const asked = () => vi.mocked(chat).mock.calls.map((c) => c[1])

beforeEach(() => {
  vi.mocked(chat).mockReset()
  forgetFailures()
  vi.mocked(currentAvailable).mockReturnValue(have({ keys: { mistral: true, anthropic: true }, localModels: ['qwen3:8b'] }))
  vi.mocked(existsSync).mockReset().mockReturnValue(true)
  vi.mocked(findEngineBinary).mockReturnValue('/engine')
  vi.mocked(transcribeLocal).mockReset().mockResolvedValue({ text: 'hello', language: 'en' })
  vi.unstubAllGlobals()
})

describe('choosing who cleans a dictation offline', () => {
  const there = have({ keys: { mistral: true, anthropic: true }, localModels: ['qwen3:8b'] })

  it('picks the model on the computer whether Auto is on or off, whatever its scope', () => {
    for (const on of [true, false]) {
      for (const scope of ['any', 'device'] as const) {
        expect(chooseAttempts(settings({}, { on, scope }), 'en', there, { offline: true })).toEqual([{ ...qwen, auto: true }])
      }
    }
  })

  it('leaves a usual service that is on this computer as it was', () => {
    const s = settings({ provider: 'local', models: { local: 'llama3.2' } }, { on: false })
    const installed = have({ localModels: ['qwen3:8b', 'llama3.2'] })
    expect(chooseAttempts(s, 'en', installed, { offline: true })).toEqual(chooseAttempts(s, 'en', installed))
  })

  it('still finds a model when the language is not known', () => {
    expect(chooseAttempts(settings(), 'auto', there, { offline: true })).toEqual([{ ...qwen, auto: true }])
  })

  it('leaves out what has just failed, unless that would leave nothing to try', () => {
    const skip = [{ provider: 'local' as const, model: 'qwen3:8b' }]
    // The only model on the computer: tried again, so a second dictation offline is not left with nothing.
    expect(chooseAttempts(settings(), 'en', there, { offline: true, skip })).toEqual([{ ...qwen, auto: true }])
    // With another model there, the failed one is left out.
    const two = chooseAttempts(settings(), 'en', { ...there, appleReady: true }, { offline: true, skip })
    expect(two.length).toBeGreaterThan(0)
    expect(two.some((a) => a.provider === 'local' && a.model === 'qwen3:8b')).toBe(false)
  })
})

describe('the last resort offline', () => {
  // German has no list entry for Llama or Phi, and Swedish none for Apple Intelligence.
  const all = have({ appleReady: true, localModels: ['phi4:cloud', 'nomic-embed-text', 'llama3.2:1b', 'phi4'], customModels: ['olmo'] })
  const own = (patch: Partial<Available> = {}, ai: Partial<Settings['ai']> = {}, language = 'sv') =>
    chooseAttempts(settings({ models: { local: 'phi4' }, ...ai }), language, { ...all, ...patch }, { offline: true })
  const local = (model: string, provider = 'local') => [{ provider, model, auto: true }]

  it('takes the chosen model, then Apple Intelligence, then any installed one', () => {
    expect(own()).toEqual(local('phi4'))
    expect(own({}, { models: {} })).toEqual([{ provider: 'apple', model: 'system', auto: true }])
    expect(own({ appleReady: false }, { models: {} })).toEqual(local('llama3.2:1b'))
    expect(own({ appleReady: false, localModels: ['phi4:cloud'] })).toEqual(local('olmo', 'custom'))
    expect(own({ appleReady: false, localModels: ['phi4:cloud'], customModels: ['x:cloud'] })).toEqual([])
  })

  it('never uses a server on another machine', () => {
    const away = { local: 'http://192.168.1.5:11434/v1', custom: 'https://models.example.com/v1' }
    expect(own({ appleReady: false }, { baseUrls: away })).toEqual([])
  })

  it('comes after the ranked list', () => {
    expect(own({ localModels: ['phi4', 'qwen3:8b'] }, {}, 'de')).toEqual(local('qwen3:8b'))
  })

  it('is not used online', () => {
    const s = settings({ models: { local: 'phi4' } }, { on: true, scope: 'device' })
    expect(chooseAttempts(s, 'sv', all)).toEqual([])
  })
})

describe('a usual service on the computer that is not there offline', () => {
  const choose = (provider: 'local' | 'apple', patch: Partial<Available>, auto = false) =>
    chooseAttempts(settings({ provider, models: { local: 'qwen3:8b' } }, { on: auto }), 'sv', have(patch), { offline: true })

  it('gives way to Apple Intelligence when Ollama is closed', () => {
    for (const auto of [false, true]) {
      expect(choose('local', { appleReady: true }, auto)).toEqual([{ provider: 'apple', model: 'system', auto: true }])
    }
  })

  it('gives way to an installed model when Apple Intelligence is not ready', () => {
    for (const auto of [false, true]) {
      expect(choose('apple', { localModels: ['phi4'] }, auto)).toEqual([{ provider: 'local', model: 'phi4', auto: true }])
    }
  })

  it('stays when it is there', () => {
    expect(choose('local', { appleReady: true, localModels: ['qwen3:8b'] })).toEqual([{ provider: 'local', model: 'qwen3:8b', auto: false }])
  })

  it('is still tried when there is nothing else', () => {
    expect(choose('local', {})).toEqual([{ provider: 'local', model: 'qwen3:8b', auto: false }])
  })

  it('does not change what Auto off does online', () => {
    const s = settings({ provider: 'local', models: { local: 'qwen3:8b' } })
    expect(chooseAttempts(s, 'sv', have({ appleReady: true }))).toEqual([{ provider: 'local', model: 'qwen3:8b', auto: false }])
  })
})

describe('cleaning up offline', () => {
  it('uses the model on the computer and says so', async () => {
    vi.mocked(chat).mockResolvedValue(done)
    expect(await cleanup(settings(), said, 'en', false, offline)).toEqual({
      text: done,
      by: qwen,
      note: 'You were offline, so Qwen on this computer cleaned this up.'
    })
    expect(asked()).toEqual(['local'])
  })

  it('says it in the interface language', async () => {
    vi.mocked(chat).mockResolvedValue(done)
    const { note } = await cleanup(settings({}, {}, { uiLanguage: 'es' }), said, 'en', false, offline)
    expect(note).toContain('Qwen')
    expect(note).not.toContain('offline,')
  })

  it('says nothing when the usual service was on this computer anyway', async () => {
    vi.mocked(chat).mockResolvedValue(done)
    expect(await cleanup(settings({ provider: 'local', models: { local: 'qwen3:8b' } }), said, 'en', false, offline)).toEqual({ text: done, by: qwen })
  })

  it('falls back to the basic cleanup when nothing is on the computer, and says it was being offline', async () => {
    vi.mocked(currentAvailable).mockReturnValue(have({ keys: { anthropic: true } }))
    expect(await cleanup(settings(), said, 'en', false, offline)).toEqual({ text: basic, note: offlineNone })
    expect(chat).not.toHaveBeenCalled()
    expect((await cleanup(settings({}, {}, { uiLanguage: 'de' }), said, 'en', false, offline)).note).toContain('offline')
  })

  it('still has something to try for the next dictation after the model on the computer failed offline', async () => {
    vi.mocked(chat).mockRejectedValueOnce(new Error('model crashed')).mockResolvedValueOnce(done)
    const first = await cleanup(settings(), said, 'en', false, offline)
    expect(first).toEqual({ text: basic, note: offlineNone })
    expect(failedJustNow()).toHaveLength(1)
    // The failure list would leave nothing; it is set aside, and the model is asked again.
    const second = await cleanup(settings(), said, 'en', false, offline)
    expect(second.text).toBe(done)
    expect(asked()).toEqual(['local', 'local'])
  })

  it('goes to the computer, not a second cloud service, when the network drops', async () => {
    vi.mocked(chat).mockRejectedValueOnce(unreachable()).mockResolvedValueOnce(done)
    const result = await cleanup(settings({}, { on: true, scope: 'any' }), said, 'fr', false, online)
    expect(asked()).toEqual(['mistral', 'local'])
    expect(result).toEqual({ text: done, by: qwen, note: 'akouo couldn’t reach Mistral, so Qwen on this computer cleaned this up.' })
    // Being unreachable is not the service's fault.
    expect(failedJustNow()).toEqual([])
  })

  it('does so with Auto off too', async () => {
    vi.mocked(chat).mockRejectedValueOnce(unreachable()).mockResolvedValueOnce(done)
    await cleanup(settings(), said, 'en', false, online)
    expect(asked()).toEqual(['anthropic', 'local'])
  })

  it('makes no third attempt', async () => {
    vi.mocked(chat).mockRejectedValue(unreachable())
    const result = await cleanup(settings({}, { on: true, scope: 'any' }), said, 'fr', false, online)
    expect(chat).toHaveBeenCalledTimes(2)
    expect(result.text).toBe(basic)
  })

  it('still asks the usual service when nothing on the computer can stand in', async () => {
    vi.mocked(currentAvailable).mockReturnValue(have({ keys: { mistral: true, anthropic: true } }))
    vi.mocked(chat).mockRejectedValueOnce(unreachable()).mockResolvedValueOnce(done)
    await cleanup(settings({}, { on: true, scope: 'any' }), said, 'fr', false, online)
    expect(asked()).toEqual(['mistral', 'anthropic'])
  })

  it('asks no other cloud service once the system says there is no network', async () => {
    vi.mocked(currentAvailable).mockReturnValue(have({ keys: { mistral: true, anthropic: true } }))
    let up = true
    vi.mocked(chat).mockImplementation(async () => {
      up = false
      throw new Error('terminated')
    })
    await cleanup(settings({}, { on: true, scope: 'any' }), said, 'fr', false, () => up)
    expect(asked()).toEqual(['mistral'])
    expect(failedJustNow()).toEqual([])
  })

  it('does not treat an error from the service as being offline', async () => {
    vi.mocked(chat).mockRejectedValueOnce(new AiError('Mistral is having trouble right now (error 500).', 500)).mockResolvedValueOnce(done)
    const result = await cleanup(settings({}, { on: true, scope: 'any' }), said, 'fr', false, online)
    expect(asked()).toEqual(['mistral', 'anthropic'])
    expect(result.note).toBeUndefined()
    expect(failedJustNow()).toHaveLength(1)
  })

  it('keeps the speech-to-text note when a dictation is cleaned again', async () => {
    vi.mocked(chat).mockResolvedValue(done)
    const speechNote = 'You were offline, so speech was turned into text on this computer.'
    const entry = { rawText: said, language: 'en', engine: 'local' as const, speechNote }
    expect((await recleanup(settings({ provider: 'local', models: { local: 'qwen3:8b' } }), entry)).note).toBe(speechNote)
    expect((await recleanup(settings({}, {}, { cleanupMode: 'off' }), entry)).note).toBe(speechNote)
    vi.mocked(chat).mockRejectedValue(new Error('Down.'))
    expect((await recleanup(settings(), entry)).note).toBe(`${speechNote} Claude cleanup didn't run: Down. Basic cleanup was used instead.`)
  })

  it('warms Apple Intelligence when it is what will be asked offline', () => {
    vi.mocked(currentAvailable).mockReturnValue(have({ appleReady: true }))
    expect(warmInstructions(settings(), 'en', online)).toBeNull()
    expect(warmInstructions(settings(), 'en', offline)).toContain('English:')
  })
})

describe('speech-to-text offline', () => {
  const cloud = (patch: Partial<Settings> = {}) => settings({}, {}, { engine: 'cloud', ...patch })

  it('turns speech into text on the computer and says so', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const result = await transcribe(cloud(), '/a.wav', offline)
    expect(result).toMatchObject({ text: 'hello', language: 'en', note: 'You were offline, so speech was turned into text on this computer.' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does so when the service cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(refused())))
    const result = await transcribe(cloud(), '/a.wav', online)
    expect(result.text).toBe('hello')
    expect(result.note).toContain('couldn’t reach')
  })

  it('does not when the service answers with an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    await expect(transcribe(cloud(), '/a.wav', online)).rejects.toThrow('error 500')
    expect(transcribeLocal).not.toHaveBeenCalled()
  })

  it('gives the existing error without an engine or a model', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(refused())))
    vi.mocked(findEngineBinary).mockReturnValue(null)
    await expect(transcribe(cloud(), '/a.wav', offline)).rejects.toThrow('for transcription')
    vi.mocked(findEngineBinary).mockReturnValue('/engine')
    vi.mocked(existsSync).mockReturnValue(false)
    await expect(transcribe(cloud(), '/a.wav', offline)).rejects.toThrow('for transcription')
  })

  it('uses another downloaded model, but not an English-only one for other speech', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(refused())))
    vi.mocked(existsSync).mockImplementation((p) => String(p).includes('speech-small.bin'))
    await transcribe(cloud(), '/a.wav', offline)
    expect(vi.mocked(transcribeLocal).mock.lastCall?.[1]).toContain('speech-small.bin')
    vi.mocked(existsSync).mockImplementation((p) => String(p).includes('base.en'))
    await expect(transcribe(cloud(), '/a.wav', offline)).rejects.toThrow('for transcription')
    await transcribe(cloud({ spokenLanguage: 'en' }), '/a.wav', offline)
    expect(vi.mocked(transcribeLocal).mock.lastCall?.[1]).toContain('base.en')
  })

  it('takes the most accurate downloaded model when the chosen one is missing', async () => {
    const downloaded = ['tiny', 'small', 'large-v3-turbo', 'large-v3'].map((id) => `akouo-speech-${id}.bin`)
    vi.mocked(existsSync).mockImplementation((p) => downloaded.some((f) => String(p).endsWith(f)))
    await transcribe(cloud(), '/a.wav', offline)
    expect(vi.mocked(transcribeLocal).mock.lastCall?.[1]).toContain('speech-large-v3-turbo.bin')
  })

  it('shows the real error for an address that cannot be used', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to parse URL from x', { cause: { code: 'ERR_INVALID_URL' } }))))
    const s = cloud({ transcription: { provider: 'custom', model: 'x', baseUrl: 'not an address' } })
    await expect(transcribe(s, '/a.wav', online)).rejects.toThrow('parse URL')
    expect(transcribeLocal).not.toHaveBeenCalled()
  })

  it('does not show a key that cannot be sent', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Headers.append: "Bearer sk-1" is an invalid header value.'))))
    const error = await transcribe(cloud(), '/a.wav', online).catch((e: Error) => e)
    expect((error as Error).message).toContain('API key')
    expect((error as Error).message).not.toContain('sk-1')
    expect(transcribeLocal).not.toHaveBeenCalled()
  })

  it('leaves a speech server on this computer alone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ text: 'from server' }))))
    const s = cloud({ transcription: { provider: 'custom', model: 'x', baseUrl: 'http://localhost:8000/v1' } })
    expect(await transcribe(s, '/a.wav', offline)).toEqual({ text: 'from server', language: 'auto' })
  })
})

describe('silent dictation offline', () => {
  it('says plainly that it needs the internet', async () => {
    await expect(lipRead(settings(), '/a.webm', 'video/webm', {}, offline)).rejects.toThrow('Silent dictation needs the internet')
  })
})
