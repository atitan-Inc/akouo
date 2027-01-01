import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../src/main/ai', () => ({ chat: vi.fn() }))
vi.mock('../src/main/available', () => ({ currentAvailable: vi.fn(), refreshAvailable: vi.fn(async () => {}) }))
import { chat } from '../src/main/ai'
import { currentAvailable, refreshAvailable } from '../src/main/available'
import { cleanup, instructionsFor, likelyLanguage, needsAi, recleanup, warmInstructions } from '../src/main/cleanup'
import { SKIP_MS, failedJustNow, forgetFailures, noteFailure } from '../src/main/failures'
import { withDefaults } from '../src/shared/defaults'
import type { Available } from '../src/shared/auto'
import type { Settings } from '../src/shared/types'

const have = (patch: Partial<Available> = {}): Available => ({ keys: {}, appleReady: false, localModels: [], customModels: [], ...patch })

beforeEach(() => {
  vi.mocked(chat).mockReset()
  forgetFailures()
  vi.mocked(refreshAvailable).mockClear()
  vi.mocked(currentAvailable).mockReturnValue(have())
})

const s = (patch: Record<string, unknown> = {}) => ({ cleanupMode: 'ai', outputLanguage: 'same', ...patch }) as any

describe('when AI cleanup runs', () => {
  it('skips it for a few words', () => {
    expect(needsAi(s(), 'Sounds good.')).toBe(false)
    expect(needsAi(s(), 'Thanks so much!')).toBe(false)
    expect(needsAi(s(), 'Let’s move the meeting to Thursday.')).toBe(true)
  })
  it('still translates short phrases and respects other modes', () => {
    expect(needsAi(s({ outputLanguage: 'fr' }), 'Thanks!')).toBe(true)
    expect(needsAi(s({ cleanupMode: 'basic' }), 'A much longer sentence than three words')).toBe(false)
    expect(needsAi(s(), '')).toBe(false)
  })
})

describe('signed text', () => {
  const settings = (patch = {}) => s({ cleanupMode: 'basic', replacements: [], vocabulary: [], ai: { ...withDefaults({}).ai, provider: 'openai' }, ...patch })

  it('keeps names that are spelled like fillers', async () => {
    expect(await cleanup(settings(), 'Ben', 'auto', true)).toEqual({ text: 'Ben' })
    expect(await cleanup(settings(), 'thank you Em', 'auto', true)).toEqual({ text: 'Thank you Em' })
    expect(await cleanup(settings(), 'I am meeting Ben tomorrow', 'auto', true)).toEqual({ text: 'I am meeting Ben tomorrow' })
    expect(await cleanup(settings(), 'Ben', 'fr', true)).toEqual({ text: 'Ben' })
  })

  it('still gets replacements, spacing and capitals', async () => {
    const replacements = [{ from: 'akuo', to: 'akouo' }]
    expect(await cleanup(settings({ replacements }), 'try  akuo , ben . it works', 'auto', true)).toEqual({ text: 'Try akouo, ben. It works' })
  })

  it('reaches the AI with every word', async () => {
    vi.mocked(chat).mockResolvedValue('I am meeting Ben tomorrow.')
    expect(await cleanup(settings({ cleanupMode: 'ai' }), 'I am meeting Ben tomorrow', 'auto', true)).toEqual({ text: 'I am meeting Ben tomorrow.', by: { provider: 'openai', model: 'gpt-6-luna' } })
    expect(vi.mocked(chat).mock.lastCall?.[3]).toContain('I am meeting Ben tomorrow')
  })

  it('keeps every word when it is cleaned again from History, unlike spoken text', async () => {
    const entry = { rawText: 'hello Ben', language: 'auto' }
    expect(await recleanup(settings(), { ...entry, engine: 'sign' })).toEqual({ text: 'Hello Ben' })
    expect(await recleanup(settings(), { ...entry, engine: 'local' })).toEqual({ text: 'Hello' })
  })
})

describe('who cleans a dictation', () => {
  const said = 'we should move the meeting to thursday'
  const basic = 'We should move the meeting to thursday'
  const done = 'We should move the meeting to Thursday.'
  const settings = (ai: Partial<Settings['ai']> = {}, auto: Partial<Settings['ai']['auto']> = {}, patch: Partial<Settings> = {}): Settings => {
    const base = withDefaults({ cleanupMode: 'ai' })
    return { ...base, ...patch, ai: { ...base.ai, provider: 'anthropic', ...ai, auto: { ...base.ai.auto, on: true, scope: 'any', ...auto } } }
  }
  const usualBy = { provider: 'anthropic', model: 'claude-haiku-5-5' }
  const withMistral = () => vi.mocked(currentAvailable).mockReturnValue(have({ keys: { mistral: true, anthropic: true } }))

  it('asks only the usual service when Auto is off', async () => {
    withMistral()
    vi.mocked(chat).mockResolvedValue(done)
    expect(await cleanup(settings({}, { on: false }), said, 'fr')).toEqual({ text: done, by: usualBy })
    expect(chat).toHaveBeenCalledTimes(1)
    expect(vi.mocked(chat).mock.calls[0][1]).toBe('anthropic')
    expect(vi.mocked(chat).mock.calls[0][4]).toEqual({ model: 'claude-haiku-5-5' })
  })

  it('gives the Auto pick 20 seconds and the usual service its normal limit', async () => {
    withMistral()
    vi.mocked(chat).mockRejectedValueOnce(new Error('Too slow.')).mockResolvedValueOnce(done)
    expect(await cleanup(settings(), said, 'fr')).toEqual({ text: done, by: usualBy })
    expect(vi.mocked(chat).mock.calls.map((c) => [c[1], c[4]])).toEqual([
      ['mistral', { model: 'mistral-small-latest', timeoutMs: 20_000 }],
      ['anthropic', { model: 'claude-haiku-5-5' }]
    ])
    expect(refreshAvailable).not.toHaveBeenCalled()
  })

  it('gives an Auto pick with nothing behind it the normal limit', async () => {
    vi.mocked(currentAvailable).mockReturnValue(have({ localModels: ['qwen3:8b'] }))
    vi.mocked(chat).mockResolvedValue(done)
    // The usual service is a cloud one, which "only my computer" rules out: Auto's pick is the only attempt.
    expect(await cleanup(settings({}, { scope: 'device' }), said, 'en')).toEqual({ text: done, by: { provider: 'local', model: 'qwen3:8b' } })
    expect(vi.mocked(chat).mock.calls.map((c) => [c[1], c[4]])).toEqual([['local', { model: 'qwen3:8b' }]])
  })

  it('leaves a failed Auto pick alone for ten minutes, then tries it again', async () => {
    withMistral()
    vi.mocked(chat).mockRejectedValueOnce(new Error('Down.')).mockResolvedValue(done)
    await cleanup(settings(), said, 'fr')
    expect(failedJustNow()).toEqual([{ provider: 'mistral', model: 'mistral-small-latest' }])
    vi.mocked(chat).mockClear()
    // The next dictation goes straight to the usual service, with its normal limit.
    expect(await cleanup(settings(), said, 'fr')).toEqual({ text: done, by: usualBy })
    expect(vi.mocked(chat).mock.calls.map((c) => [c[1], c[4]])).toEqual([['anthropic', { model: 'claude-haiku-5-5' }]])

    const start = Date.now()
    expect(failedJustNow(start + SKIP_MS - 1000)).toHaveLength(1)
    expect(failedJustNow(start + SKIP_MS + 1000)).toEqual([])
    vi.mocked(chat).mockClear()
    await cleanup(settings(), said, 'fr')
    expect(vi.mocked(chat).mock.calls[0][1]).toBe('mistral')
  })

  it('remembers a cut-off or odd reply as a failure too, but never the usual service', async () => {
    withMistral()
    vi.mocked(chat).mockResolvedValueOnce('blah '.repeat(200)).mockRejectedValueOnce(new Error('Claude’s reply was cut off.'))
    await cleanup(settings(), said, 'fr')
    expect(failedJustNow()).toEqual([{ provider: 'mistral', model: 'mistral-small-latest' }])
    // With Auto off nothing is remembered.
    forgetFailures()
    vi.mocked(chat).mockRejectedValue(new Error('Down.'))
    await cleanup(settings({}, { on: false }), said, 'fr')
    expect(failedJustNow()).toEqual([])
  })

  it('stays on this computer when the model there has just failed', async () => {
    vi.mocked(currentAvailable).mockReturnValue(have({ keys: { mistral: true, anthropic: true }, localModels: ['qwen3:8b'] }))
    noteFailure({ provider: 'local', model: 'qwen3:8b' })
    // It is the only thing that may be asked, so it is asked again rather than nothing. No cloud service is.
    vi.mocked(chat).mockResolvedValue(done)
    const result = await cleanup(settings({}, { scope: 'device' }), said, 'fr')
    expect(vi.mocked(chat).mock.calls.map((c) => c[1])).toEqual(['local'])
    expect(result).toEqual({ text: done, by: { provider: 'local', model: 'qwen3:8b' } })
  })

  it('names the Auto pick when it did the work', async () => {
    withMistral()
    vi.mocked(chat).mockResolvedValue(done)
    expect(await cleanup(settings(), said, 'fr')).toEqual({ text: done, by: { provider: 'mistral', model: 'mistral-small-latest' } })
  })

  it('counts a far too long reply as that attempt failing', async () => {
    withMistral()
    vi.mocked(chat).mockResolvedValueOnce('blah '.repeat(200)).mockResolvedValueOnce(done)
    expect(await cleanup(settings(), said, 'fr')).toEqual({ text: done, by: usualBy })
    vi.mocked(chat).mockResolvedValue('blah '.repeat(200))
    expect(await cleanup(settings(), said, 'fr')).toEqual({ text: basic, note: 'The AI reply looked off, so the basic cleanup was used.' })
  })

  it('falls back to the basic cleanup when both attempts fail', async () => {
    withMistral()
    vi.mocked(chat).mockRejectedValue(new Error('No luck.'))
    const result = await cleanup(settings(), said, 'fr')
    expect(chat).toHaveBeenCalledTimes(2)
    expect(result).toEqual({ text: basic, note: 'Claude cleanup didn\'t run: No luck. Basic cleanup was used instead.' })
  })

  it('calls nothing when no model is allowed', async () => {
    withMistral()
    const result = await cleanup(settings({}, { scope: 'device' }), said, 'fr')
    expect(chat).not.toHaveBeenCalled()
    expect(result).toEqual({ text: basic, note: 'No model on this computer was available, so the basic cleanup was used.' })
  })

  it('reads the installed models again once after a local attempt fails', async () => {
    vi.mocked(currentAvailable).mockReturnValue(have({ localModels: ['qwen3:8b', 'qwen3:14b'] }))
    vi.mocked(chat).mockRejectedValue(new Error('Gone.'))
    const s = settings({ provider: 'local', models: { local: 'llama3.2' } }, { scope: 'device' })
    await cleanup(s, said, 'en')
    expect(chat).toHaveBeenCalledTimes(2)
    expect(refreshAvailable).toHaveBeenCalledTimes(1)
    expect(refreshAvailable).toHaveBeenCalledWith(s)
  })

  it('does not look for installed models when Auto is off', async () => {
    vi.mocked(chat).mockRejectedValue(new Error('Gone.'))
    await cleanup(settings({ provider: 'local' }, { on: false }), said, 'en')
    expect(refreshAvailable).not.toHaveBeenCalled()
  })

  it('adds the rules of the language spoken', async () => {
    vi.mocked(chat).mockResolvedValue(done)
    await cleanup(settings(), said, 'fr')
    expect(vi.mocked(chat).mock.lastCall?.[2]).toContain('French:')
  })

  it('treats speech the engine already translated as English', async () => {
    withMistral()
    vi.mocked(chat).mockResolvedValue(done)
    await cleanup(settings({}, {}, { translateToEnglish: true }), said, 'fr')
    expect(vi.mocked(chat).mock.lastCall?.[1]).toBe('anthropic')
    expect(vi.mocked(chat).mock.lastCall?.[2]).toContain('English:')
    expect(vi.mocked(chat).mock.lastCall?.[2]).not.toContain('Pidgin')
    expect(vi.mocked(chat).mock.lastCall?.[2]).not.toContain('French:')
  })

  it('keeps the language of signed text, which the speech engine never translated', async () => {
    withMistral()
    vi.mocked(chat).mockResolvedValue(done)
    await cleanup(settings({}, {}, { translateToEnglish: true }), said, 'fr', true)
    expect(vi.mocked(chat).mock.lastCall?.[1]).toBe('mistral')
    expect(vi.mocked(chat).mock.lastCall?.[2]).toContain('French:')
  })

  it('picks by the language spoken and writes by the rules of the output language', async () => {
    withMistral()
    vi.mocked(chat).mockResolvedValue(done)
    await cleanup(settings({}, {}, { outputLanguage: 'de' }), said, 'fr')
    expect(vi.mocked(chat).mock.lastCall?.[1]).toBe('mistral')
    expect(vi.mocked(chat).mock.lastCall?.[2]).toContain('German:')
    expect(vi.mocked(chat).mock.lastCall?.[2]).not.toContain('French:')
  })
})

describe('warming up Apple Intelligence', () => {
  const said = 'we should move the meeting to thursday'
  const apple = (patch: Partial<Settings> = {}, auto: Partial<Settings['ai']['auto']> = {}, provider: Settings['ai']['provider'] = 'apple'): Settings => {
    const base = withDefaults({ cleanupMode: 'ai' })
    return { ...base, ...patch, ai: { ...base.ai, provider, auto: { ...base.ai.auto, ...auto } } }
  }
  const sent = async (settings: Settings, language: string) => {
    vi.mocked(chat).mockResolvedValue('We should move the meeting to Thursday.')
    await cleanup(settings, said, language)
    return vi.mocked(chat).mock.lastCall?.[2]
  }

  it('warms with the very instructions cleanup then sends, for each language', async () => {
    vi.mocked(currentAvailable).mockReturnValue(have({ appleReady: true }))
    for (const language of ['fr', 'en', 'ja', 'sv']) {
      const s = apple({ spokenLanguage: language })
      expect(warmInstructions(s, 'de')).toBe(await sent(s, language))
    }
  })

  it('uses the language of the last dictation when the setting is "Auto-detect"', async () => {
    const s = apple({ spokenLanguage: 'auto' })
    expect(likelyLanguage(s, 'fr')).toBe('fr')
    expect(likelyLanguage(apple({ spokenLanguage: 'de' }), 'fr')).toBe('de')
    expect(warmInstructions(s, 'fr')).toBe(await sent(s, 'fr'))
    expect(warmInstructions(s, 'fr')).toContain('French:')
    // What the setting alone would have warmed is not what cleanup sends for French.
    expect(instructionsFor(s, s.spokenLanguage)).not.toBe(await sent(s, 'fr'))
    // Nothing dictated yet: the instructions for an unknown language, which is what cleanup sends too.
    expect(warmInstructions(s, '')).toBe(await sent(s, 'auto'))
  })

  it('warms for English when speech is translated to English', async () => {
    const s = apple({ spokenLanguage: 'fr', translateToEnglish: true })
    expect(warmInstructions(s, 'fr')).toBe(await sent(s, 'fr'))
    expect(warmInstructions(s, 'fr')).not.toContain('French:')
  })

  it('warms only when Apple Intelligence would be asked first', () => {
    vi.mocked(currentAvailable).mockReturnValue(have({ appleReady: true, localModels: ['qwen3:8b'] }))
    expect(warmInstructions(apple({ cleanupMode: 'basic' }), 'en')).toBeNull()
    expect(warmInstructions(apple({}, {}, 'openai'), 'en')).toBeNull()
    // With Auto on, it is what Auto would pick for the language that counts.
    const auto = apple({ spokenLanguage: 'en' }, { on: true, scope: 'device' }, 'openai')
    expect(warmInstructions(auto, 'en')).toBeNull() // Qwen comes first for English
    vi.mocked(currentAvailable).mockReturnValue(have({ appleReady: true }))
    expect(warmInstructions(auto, 'en')).toBe(instructionsFor(auto, 'en'))
  })
})
