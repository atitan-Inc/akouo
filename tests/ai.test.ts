import { afterEach, describe, expect, it, vi } from 'vitest'

const keys: Record<string, string> = {}
const apple = vi.hoisted(() => ({ respond: async () => 'from apple', ready: false }))
vi.mock('../src/main/store', () => ({ getSecret: (n: string) => keys[n] ?? '' }))
vi.mock('../src/main/apple', () => ({
  appleRespond: () => apple.respond(),
  appleStatus: async () => ({ available: apple.ready, reason: 'Apple Intelligence is turned off.' })
}))

import { chat, explainHttpError, rejectedParam, replyRoom, testProvider } from '../src/main/ai'
import { currentAvailable, refreshAtLaunch, refreshAvailable, refreshIfStale } from '../src/main/available'
import { normalizeLanguage } from '../src/main/transcribe/openai'
import { SPOKEN_LANGUAGES } from '../src/shared/languages'
import { withDefaults } from '../src/shared/defaults'

const settings = withDefaults({})
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  apple.respond = async () => 'from apple'
  apple.ready = false
  for (const k of Object.keys(keys)) delete keys[k]
})

describe('AI services', () => {
  it('sends Claude requests in the Anthropic format', async () => {
    keys.anthropic = 'sk-ant'
    const fetchMock = vi.fn(async () => ok({ content: [{ type: 'text', text: 'Hello.' }] }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await chat(settings, 'anthropic', 'edit', 'hello')).toBe('Hello.')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-ant')
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'claude-haiku-5-5', system: 'edit' })
  })

  it('sends ChatGPT, Gemini and Grok requests in the OpenAI chat format', async () => {
    const fetchMock = vi.fn(async () => ok({ choices: [{ message: { content: 'Done.' } }] }))
    vi.stubGlobal('fetch', fetchMock)
    for (const [id, url] of [
      ['openai', 'https://api.openai.com/v1/chat/completions'],
      ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'],
      ['xai', 'https://api.grok.com/v1/chat/completions']
    ] as const) {
      keys[id] = 'key-' + id
      expect(await chat(settings, id, 'edit', 'hi')).toBe('Done.')
      expect((fetchMock.mock.calls.at(-1) as unknown as [string])[0]).toBe(url)
    }
  })

  it('uses the local server address and chosen model for open-source models', async () => {
    const fetchMock = vi.fn(async () => ok({ choices: [{ message: { content: 'ok' } }] }))
    vi.stubGlobal('fetch', fetchMock)
    const s = withDefaults({ ai: { provider: 'local', models: { local: 'llama3.2' }, baseUrls: { local: 'http://localhost:1234/v1' }, customPrompt: '', auto: { on: false, scope: 'device', pins: {}, excluded: [] } } })
    await chat(s, 'local', 'edit', 'hi')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://localhost:1234/v1/chat/completions')
    expect(JSON.parse(init.body as string).model).toBe('llama3.2')
  })

  it('routes Apple Intelligence to the on-device helper', async () => {
    expect(await chat(settings, 'apple', 'edit', 'hi')).toBe('from apple')
  })

  it('asks for a key before calling a cloud service', async () => {
    await expect(chat(settings, 'openai', 'edit', 'hi')).rejects.toThrow('Add your ChatGPT API key')
  })

  it('explains errors in plain words', () => {
    expect(explainHttpError('Groq', 401, '{}')).toBe('Groq rejected the API key. Check the key in Connections.')
    expect(explainHttpError('Claude', 429, '')).toContain('limit')
  })

  it('reports why Apple Intelligence is unavailable', async () => {
    expect(await testProvider(settings, 'apple')).toMatchObject({ ok: false, message: 'Apple Intelligence is turned off.' })
  })
})

describe('replies that were cut off', () => {
  it('counts a reply that hit the length limit as a failure', async () => {
    keys.openai = 'o'
    keys.anthropic = 'a'
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('anthropic')
        ? ok({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Half a' }] })
        : ok({ choices: [{ finish_reason: 'length', message: { content: 'Half a' } }] })
    ))
    await expect(chat(settings, 'openai', 's', 'u')).rejects.toThrow('cut off')
    await expect(chat(settings, 'anthropic', 's', 'u')).rejects.toThrow('cut off')
  })

  it('accepts a reply that finished', async () => {
    keys.openai = 'o'
    keys.anthropic = 'a'
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('anthropic')
        ? ok({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Whole.' }] })
        : ok({ choices: [{ finish_reason: 'stop', message: { content: 'Whole.' } }] })
    ))
    expect(await chat(settings, 'openai', 's', 'u')).toBe('Whole.')
    expect(await chat(settings, 'anthropic', 's', 'u')).toBe('Whole.')
  })
})

describe('model settings the newest models refuse', () => {
  it('never sends temperature to Claude or ChatGPT', async () => {
    keys.anthropic = 'a'
    keys.openai = 'o'
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('anthropic') ? ok({ content: [{ type: 'text', text: 'Hi.' }] }) : ok({ choices: [{ message: { content: 'Hi.' } }] })
    )
    vi.stubGlobal('fetch', fetchMock)
    await chat(settings, 'anthropic', 's', 'u')
    await chat(settings, 'openai', 's', 'u')
    for (const call of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect(JSON.parse(call[1].body as string)).not.toHaveProperty('temperature')
    }
  })

  it('never sends temperature to Kimi, which only accepts its own', async () => {
    keys.moonshot = 'm'
    const fetchMock = vi.fn(async () => ok({ choices: [{ message: { content: 'Hi.' } }] }))
    vi.stubGlobal('fetch', fetchMock)
    await chat(settings, 'moonshot', 's', 'u')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.moonshot.ai/v1/chat/completions')
    expect(JSON.parse(init.body as string)).not.toHaveProperty('temperature')
  })

  it('leaves temperature out and asks again when another service refuses it', async () => {
    keys.gemini = 'g'
    const bodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      const b = JSON.parse(init.body as string)
      bodies.push(b)
      return 'temperature' in b
        ? new Response(JSON.stringify({ error: { message: "Unsupported value: 'temperature' does not support 0.1 with this model." } }), { status: 400 })
        : ok({ choices: [{ message: { content: 'Fixed.' } }] })
    }))
    expect(await chat(settings, 'gemini', 's', 'u')).toBe('Fixed.')
    expect(bodies).toHaveLength(2)
    expect(await chat(settings, 'gemini', 's', 'u')).toBe('Fixed.')
    expect(bodies).toHaveLength(3) // remembered: no second refusal
  })

  it('recognises the refusals Claude and ChatGPT send', () => {
    expect(rejectedParam('`temperature` is deprecated for this model.')).toBe('temperature')
    expect(rejectedParam("Unsupported value: 'temperature' does not support 0.1 with this model. Only the default (1) value is supported.")).toBe('temperature')
    expect(rejectedParam('invalid x-api-key')).toBeNull()
  })
})

describe('settings from the first version', () => {
  it('moves the old single AI server into "open-source models"', () => {
    const s = withDefaults({ ai: { baseUrl: 'http://localhost:11434/v1', model: 'llama3.2' } } as never)
    expect(s.ai.provider).toBe('local')
    expect(s.ai.models.local).toBe('llama3.2')
    expect(s.ai.baseUrls.local).toBe('http://localhost:11434/v1')
  })
  it('keeps a Groq speech-to-text setup', () => {
    const s = withDefaults({ engine: 'cloud', openaiTranscription: { baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' } } as never)
    expect(s.transcription.provider).toBe('groq')
    expect(s.engine).toBe('cloud')
  })
})

describe('one attempt at cleanup', () => {
  it('uses the model and time limit it is given', async () => {
    keys.openai = 'o'
    const fetchMock = vi.fn(async () => ok({ choices: [{ message: { content: 'ok' } }] }))
    vi.stubGlobal('fetch', fetchMock)
    const limit = vi.spyOn(AbortSignal, 'timeout')
    await chat(settings, 'openai', 's', 'u', { model: 'gpt-6.2-sol', timeoutMs: 20_000 })
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).model).toBe('gpt-6.2-sol')
    expect(limit.mock.calls).toEqual([[20_000]])
    limit.mockClear()
    await chat(settings, 'openai', 's', 'u')
    expect(limit.mock.calls).toEqual([[60_000]])
    limit.mockRestore()
  })

  it('gives Claude room for a long dictation, within limits', async () => {
    expect(replyRoom('short')).toBe(2048)
    expect(replyRoom('x'.repeat(3072))).toBe(2048)
    expect(replyRoom('x'.repeat(10_001))).toBe(5513)
    expect(replyRoom('x'.repeat(100_000))).toBe(16_000)
    keys.anthropic = 'a'
    const fetchMock = vi.fn(async () => ok({ content: [{ type: 'text', text: 'ok' }] }))
    vi.stubGlobal('fetch', fetchMock)
    const sentRoom = async (user: string) => {
      await chat(settings, 'anthropic', 's', user)
      return JSON.parse((fetchMock.mock.lastCall as unknown as [string, RequestInit])[1].body as string).max_tokens
    }
    expect(await sentRoom('a few words')).toBe(2048)
    expect(await sentRoom('x'.repeat(20_000))).toBe(10_512)
  })

  it('never follows a server on this computer to another address', async () => {
    keys.openai = 'o'
    const fetchMock = vi.fn(async () => ok({ choices: [{ message: { content: 'ok' } }] }))
    vi.stubGlobal('fetch', fetchMock)
    const options = () => (fetchMock.mock.lastCall as unknown as [string, RequestInit])[1]
    await chat(settings, 'local', 's', 'u')
    expect(options().redirect).toBe('error')
    await chat(settings, 'custom', 's', 'u')
    expect(options().redirect).toBe('error')
    // A cloud service, or a server on another machine, keeps the normal behaviour.
    await chat(settings, 'openai', 's', 'u')
    expect('redirect' in options()).toBe(false)
    const elsewhere = { ...settings, ai: { ...settings.ai, baseUrls: { local: 'http://192.168.1.5:11434/v1' } } }
    await chat(elsewhere, 'local', 's', 'u')
    expect('redirect' in options()).toBe(false)
  })

  it('says so plainly when a server on this computer tries to pass the request on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('fetch failed', { cause: new Error('unexpected redirect') })
    }))
    await expect(chat(settings, 'local', 's', 'u')).rejects.toThrow('tried to pass the request on to another address')
  })

  it('stops waiting for Apple Intelligence at the time limit', async () => {
    vi.useFakeTimers()
    apple.respond = () => new Promise<string>(() => {})
    const reply = expect(chat(settings, 'apple', 's', 'u', { timeoutMs: 20_000 })).rejects.toThrow('took too long')
    await vi.advanceTimersByTimeAsync(20_000)
    await reply
  })
})

describe('what Auto can use right now', () => {
  const where = (scope: 'device' | 'any', baseUrls = {}) => {
    const base = withDefaults({})
    return { ...base, ai: { ...base.ai, baseUrls, auto: { ...base.ai.auto, on: true, scope } } }
  }
  const remote = { local: 'http://192.168.1.5:11434/v1', custom: 'https://models.example.com/v1' }
  const list = (url: string) => ok({ data: [{ id: url.includes('11434') ? 'qwen3:8b' : 'aya' }] })

  it('reads saved keys, Apple Intelligence and the installed models', async () => {
    keys.mistral = 'm'
    keys.custom = 'c'
    apple.ready = true
    const fetchMock = vi.fn(async (url: string) => list(url))
    vi.stubGlobal('fetch', fetchMock)
    const found = await refreshAvailable(where('device'))
    expect(found).toEqual({ keys: { mistral: true, custom: true }, appleReady: true, localModels: ['qwen3:8b'], customModels: ['aya'] })
    expect(currentAvailable()).toEqual(found)
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][]
    expect(calls.map((c) => c[0])).toEqual(['http://localhost:11434/v1/models', 'http://localhost:8000/v1/models'])
    expect(calls[1][1].headers).toEqual({ authorization: 'Bearer c' })
  })

  it('gives empty lists when a server cannot be reached or refuses', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('11434')) throw new Error('closed')
      return new Response('no', { status: 500 })
    }))
    expect(await refreshAvailable(where('any'))).toMatchObject({ localModels: [], customModels: [] })
  })

  it('never calls a server on another machine when only the computer is allowed', async () => {
    const fetchMock = vi.fn(async (url: string) => list(url))
    vi.stubGlobal('fetch', fetchMock)
    expect(await refreshAvailable(where('device', remote))).toMatchObject({ localModels: [], customModels: [] })
    expect(fetchMock).not.toHaveBeenCalled()
    await refreshAvailable(where('any', remote))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('never follows a server on this computer to another address when reading its list', async () => {
    const fetchMock = vi.fn(async (url: string) => list(url))
    vi.stubGlobal('fetch', fetchMock)
    await refreshAvailable(where('device'))
    const here = fetchMock.mock.calls as unknown as [string, RequestInit][]
    expect(here.map((c) => c[1].redirect)).toEqual(['error', 'error'])
    fetchMock.mockClear()
    await refreshAvailable(where('any', remote))
    const away = fetchMock.mock.calls as unknown as [string, RequestInit][]
    expect(away).toHaveLength(2)
    for (const c of away) expect('redirect' in c[1]).toBe(false)
  })

  it('knows the saved keys at once and keeps the last lists while the servers are asked again', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => list(url)))
    await refreshAvailable(where('device'))
    keys.mistral = 'm'
    const waiting: ((r: Response) => void)[] = []
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => waiting.push(r))))
    const slow = refreshAvailable(where('device'))
    expect(currentAvailable()).toMatchObject({ keys: { mistral: true }, localModels: ['qwen3:8b'], customModels: ['aya'] })
    // A server the scope no longer allows loses its old list at once.
    const moved = refreshAvailable(where('device', { custom: remote.custom }))
    expect(currentAvailable()).toMatchObject({ keys: { mistral: true }, localModels: ['qwen3:8b'], customModels: [] })
    for (const answer of waiting) answer(ok({ data: [] }))
    vi.stubGlobal('fetch', vi.fn(async (url: string) => list(url)))
    await Promise.all([slow, moved, refreshAvailable(where('device'))])
  })

  it('reads again when a recording starts, only if AI cleanup is on and the last read is over 30 seconds old', async () => {
    const fetchMock = vi.fn(async (url: string) => list(url))
    vi.stubGlobal('fetch', fetchMock)
    const ai = { ...where('device'), cleanupMode: 'ai' as const }
    await refreshAvailable(ai, 1_000_000)
    fetchMock.mockClear()
    expect(refreshIfStale(ai, 1_000_000 + 30_000)).toBe(false)
    expect(refreshIfStale({ ...ai, cleanupMode: 'basic' }, 1_000_000 + 90_000)).toBe(false)
    expect(refreshIfStale({ ...ai, cleanupMode: 'off' }, 1_000_000 + 90_000)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    // It answers at once: the read goes on by itself and the dictation never waits for it.
    expect(refreshIfStale(ai, 1_000_000 + 30_001)).toBe(true)
    expect(refreshIfStale(ai, 1_000_000 + 30_002)).toBe(false) // one read at a time
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('reads when akouo opens only if AI cleanup is on', async () => {
    const fetchMock = vi.fn(async (url: string) => list(url))
    vi.stubGlobal('fetch', fetchMock)
    expect(refreshAtLaunch({ ...where('device'), cleanupMode: 'basic' })).toBe(false)
    expect(refreshAtLaunch({ ...where('device'), cleanupMode: 'off' })).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(refreshAtLaunch({ ...where('device'), cleanupMode: 'ai' })).toBe(true)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('keeps the newest answer when an older read finishes late', async () => {
    let release: (r: Response) => void = () => {}
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => (release = r))))
    const slow = refreshAvailable(where('device', { custom: remote.custom }))
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    const releaseSlow = release
    vi.stubGlobal('fetch', vi.fn(async (url: string) => list(url)))
    await refreshAvailable(where('device'))
    releaseSlow(ok({ data: [{ id: 'old' }] }))
    await slow
    expect(currentAvailable().localModels).toEqual(['qwen3:8b'])
  })
})

describe('languages reported by a speech server', () => {
  it('turns every spoken language name into its code', () => {
    const english: Record<string, string> = { id: 'Indonesian', mi: 'Maori' }
    for (const { code, name } of SPOKEN_LANGUAGES) {
      if (code === 'auto') continue
      const said = english[code] ?? name.match(/\((.+)\)/)?.[1] ?? name
      expect(normalizeLanguage(said.toLowerCase())).toBe(code)
    }
    expect(normalizeLanguage('Swedish')).toBe('sv')
    expect(normalizeLanguage('bengali')).toBe('bn')
    expect(normalizeLanguage('fr')).toBe('fr')
    expect(normalizeLanguage('klingon')).toBeUndefined()
    expect(normalizeLanguage(undefined)).toBeUndefined()
  })
})

describe('what counts as not reaching a service', () => {
  const settings = withDefaults({})
  const failure = async (fetch: () => Promise<Response>) => {
    keys.openai = 'sk-test'
    vi.stubGlobal('fetch', vi.fn(fetch))
    return (await chat(settings, 'openai', 's', 'u').catch((e) => e)) as { message: string; unreachable?: boolean }
  }
  const failed = (code: string) => async () => Promise.reject(new TypeError('fetch failed', { cause: { code } }))

  it('is a network failure', async () => {
    for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']) {
      expect((await failure(failed(code))).unreachable, code).toBe(true)
    }
    expect((await failure(async () => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED')))).unreachable).toBe(true)
  })

  it('is not an address that cannot be used, or a slow answer', async () => {
    const bad = await failure(failed('ERR_INVALID_URL'))
    expect(bad.unreachable).toBeFalsy()
    expect(bad.message).toContain('Check the address')
    expect((await failure(async () => Promise.reject(new DOMException('slow', 'TimeoutError')))).unreachable).toBeFalsy()
  })

  it('is a connection that drops while the reply is read', async () => {
    const dropped = await failure(async () => {
      const body = new ReadableStream({ pull: (c) => c.error(new TypeError('terminated')) })
      return new Response(body, { status: 200 })
    })
    expect(dropped.unreachable).toBe(true)
    expect(dropped.message).toBe('The connection to ChatGPT dropped before the whole reply arrived.')
  })

  it('is not an error reply whose words are lost on the way', async () => {
    const answered = await failure(async () => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError('terminated')) }), { status: 500 }))
    expect(answered.message).toContain('error 500')
    expect(answered.unreachable).toBeFalsy()
  })
})
