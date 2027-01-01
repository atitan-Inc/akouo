import { describe, expect, it } from 'vitest'
import { autoAnswer, chooseAttempts, cleanupLanguage, isLoopback, matchInstalled, onDevice, type Attempt, type Available } from '../src/shared/auto'
import { DEFAULT_ROUTE, ROUTES, routeFor } from '../src/shared/routing'
import { DEFAULT_SETTINGS, withDefaults } from '../src/shared/defaults'
import { AI_PROVIDERS, type AiProviderId } from '../src/shared/providers'
import type { Settings } from '../src/shared/types'

const settings = (ai: Partial<Settings['ai']> = {}, auto: Partial<Settings['ai']['auto']> = {}): Settings => {
  const base = withDefaults({})
  return { ...base, ai: { ...base.ai, provider: 'anthropic', ...ai, auto: { ...base.ai.auto, on: true, scope: 'any', ...auto } } }
}
const have = (patch: Partial<Available> = {}): Available => ({ keys: {}, appleReady: false, localModels: [], customModels: [], ...patch })

const usualClaude: Attempt = { provider: 'anthropic', model: 'claude-haiku-5-5', auto: false }
const mistral: Attempt = { provider: 'mistral', model: 'mistral-small-latest', auto: true }

describe('choosing who cleans a dictation', () => {
  it('uses only the usual service and its model when Auto is off', () => {
    const s = settings({ models: { anthropic: 'claude-opus-5-5' } }, { on: false })
    expect(chooseAttempts(s, 'fr', have({ keys: { mistral: true, anthropic: true } }))).toEqual([
      { provider: 'anthropic', model: 'claude-opus-5-5', auto: false }
    ])
  })

  it('is off until turned on, so nothing is restricted', () => {
    const s = { ...withDefaults({}), ai: { ...withDefaults({}).ai, provider: 'openai' as const } }
    expect(chooseAttempts(s, 'fr', have({ localModels: ['qwen3'] }))).toEqual([{ provider: 'openai', model: 'gpt-6-luna', auto: false }])
  })

  it('tries the ranked pick first, then the usual service', () => {
    expect(chooseAttempts(settings(), 'fr', have({ keys: { mistral: true, anthropic: true } }))).toEqual([mistral, usualClaude])
  })

  it('tries once when the pick is the usual service, with the usual time limit', () => {
    const s = settings({ provider: 'mistral' })
    expect(chooseAttempts(s, 'fr', have({ keys: { mistral: true } }))).toEqual([{ ...mistral, auto: false, top: true }])
  })

  it('treats an installed "latest" model as the usual one', () => {
    const s = settings({ provider: 'local' }, { scope: 'device' })
    expect(chooseAttempts(s, 'en', have({ localModels: ['qwen3:latest'] }))).toEqual([{ provider: 'local', model: 'qwen3', auto: false, top: true }])
  })

  it('reads a language with a region as the language', () => {
    expect(chooseAttempts(settings(), 'fr-CA', have({ keys: { mistral: true } }))[0]).toEqual(mistral)
  })

  it('uses the default list for a language without its own', () => {
    expect(ROUTES.sv).toBeUndefined()
    expect(routeFor('sv')).toEqual(DEFAULT_ROUTE)
    expect(chooseAttempts(settings(), 'sv', have({ localModels: ['qwen3:8b'] }))[0]).toEqual({ provider: 'local', model: 'qwen3:8b', auto: true })
  })

  it('uses only the usual service when the language is unknown', () => {
    const everything = have({ keys: { mistral: true, gemini: true, openai: true }, appleReady: true, localModels: ['qwen3:8b'] })
    const s = settings({ provider: 'groq' }, { pins: { auto: { provider: 'openai', model: 'gpt-6-luna' } } })
    for (const language of ['auto', '']) {
      expect(chooseAttempts(s, language, everything)).toEqual([{ provider: 'groq', model: 'openai/gpt-oss-120b', auto: false }])
    }
  })

  it('uses the default list for any other code, even one it has never heard of', () => {
    const here = have({ localModels: ['qwen3:8b'] })
    for (const language of ['xx', 'yue', 'constructor', 'toString']) {
      expect(routeFor(language)).toEqual(DEFAULT_ROUTE)
      expect(chooseAttempts(settings(), language, here)).toEqual([{ provider: 'local', model: 'qwen3:8b', auto: true }, usualClaude])
    }
    expect(routeFor('')).toEqual([])
    expect(routeFor('auto')).toEqual([])
  })

  it('prefers the strongest connected service when any service is allowed, and a model on the computer otherwise', () => {
    const both = have({ keys: { openai: true }, appleReady: true, localModels: ['qwen3:8b', 'mistral:7b'] })
    const s = settings({ provider: 'groq' })
    expect(chooseAttempts(s, 'en', both)[0]).toEqual({ provider: 'openai', model: 'gpt-6-luna', auto: true })
    expect(chooseAttempts(s, 'de', both)[0]).toEqual({ provider: 'openai', model: 'gpt-6-luna', auto: true })
    const device = settings({ provider: 'groq' }, { scope: 'device' })
    expect(chooseAttempts(device, 'en', both)).toEqual([{ provider: 'local', model: 'qwen3:8b', auto: true }])
    expect(chooseAttempts(device, 'de', both)).toEqual([{ provider: 'local', model: 'mistral:7b', auto: true }])
  })

  it('asks a cloud service for the model the person chose for it', () => {
    const keys = have({ keys: { mistral: true, anthropic: true, openai: true } })
    const own = settings({ provider: 'openai', models: { mistral: 'mistral-large-latest', anthropic: 'claude-opus-5-5' } })
    expect(chooseAttempts(own, 'fr', keys)[0]).toEqual({ provider: 'mistral', model: 'mistral-large-latest', auto: true })
    expect(chooseAttempts(own, 'en', keys)[0]).toEqual({ provider: 'anthropic', model: 'claude-opus-5-5', auto: true })
    // Without a choice, the service's own default; a pin keeps the model it names.
    expect(chooseAttempts(settings({ provider: 'openai' }), 'fr', keys)[0]).toEqual(mistral)
    const pinned = settings({ provider: 'openai', models: { mistral: 'mistral-large-latest' } }, { pins: { fr: { provider: 'mistral', model: 'mistral-small-latest' } } })
    expect(chooseAttempts(pinned, 'fr', keys)[0]).toEqual(mistral)
  })

  it('leaves out what has just failed, but never the usual service', () => {
    const keys = have({ keys: { mistral: true, cohere: true, anthropic: true }, localModels: ['qwen3:8b', 'qwen3:14b'] })
    const cohere: Attempt = { provider: 'cohere', model: 'command-a-plus-05-2026', auto: true }
    expect(chooseAttempts(settings(), 'fr', keys, [mistral])).toEqual([cohere, usualClaude])
    // Another model of the same service is a different thing.
    expect(chooseAttempts(settings(), 'fr', keys, [{ provider: 'mistral', model: 'mistral-large-latest' }])).toEqual([mistral, usualClaude])
    // The usual service is still asked, even when it is what failed as Auto's pick elsewhere.
    expect(chooseAttempts(settings(), 'fr', keys, [mistral, cohere, usualClaude])).toEqual([{ provider: 'local', model: 'qwen3:8b', auto: true }, usualClaude])
    expect(chooseAttempts(settings(), 'fr', have({ keys: { anthropic: true } }), [usualClaude])).toEqual([usualClaude])
    // An installed model that failed gives way to another of its family; a failed pin is not used either.
    const device = settings({ provider: 'local', models: { local: 'llama3.2' } }, { scope: 'device' })
    expect(chooseAttempts(device, 'en', keys, [{ provider: 'local', model: 'qwen3:8b' }])[0]).toEqual({ provider: 'local', model: 'qwen3:14b', auto: true })
    const pinned = settings({}, { pins: { fr: { provider: 'cohere', model: 'command-a-plus-05-2026' } } })
    expect(chooseAttempts(pinned, 'fr', keys, [cohere])).toEqual([mistral, usualClaude])
  })

  it('never leaves the computer because something failed', () => {
    const keys = have({ keys: { mistral: true, anthropic: true }, localModels: ['qwen3:8b'] })
    const device = settings({}, { scope: 'device' })
    // The one model on the computer is tried again rather than nothing; no cloud service is.
    expect(chooseAttempts(device, 'fr', keys, [{ provider: 'local', model: 'qwen3:8b' }])).toEqual([{ provider: 'local', model: 'qwen3:8b', auto: true }])
    // With a second model there, the one that failed is still left out.
    const two = have({ keys: { mistral: true, anthropic: true }, localModels: ['qwen3:8b'], appleReady: true })
    const left = chooseAttempts(device, 'fr', two, [{ provider: 'local', model: 'qwen3:8b' }])
    expect(left).toHaveLength(1)
    expect(left[0].provider).toBe('apple')
  })

  it('ignores the failure list only when it would leave nothing to try', () => {
    const keys = have({ keys: { mistral: true, anthropic: true } })
    // Online, with a usual service: the failed pick is left out and the usual service remains.
    const left = chooseAttempts(settings(), 'fr', keys, [mistral])
    expect(left).toHaveLength(1)
    expect(left[0]).toMatchObject({ provider: 'anthropic', auto: false })
  })

  it('does basic cleanup rather than call a cloud service when only the computer is allowed', () => {
    const s = settings({}, { scope: 'device' })
    expect(chooseAttempts(s, 'fr', have({ keys: { mistral: true, anthropic: true } }))).toEqual([])
    expect(chooseAttempts(s, 'auto', have({ keys: { anthropic: true } }))).toEqual([])
  })

  it('does not count a server on another machine as this computer', () => {
    const s = settings({ provider: 'local', baseUrls: { local: 'http://192.168.1.5:11434/v1' } }, { scope: 'device' })
    expect(chooseAttempts(s, 'en', have({ localModels: ['qwen3:8b'] }))).toEqual([])
  })

  it('never picks a model that runs remotely when only the computer is allowed', () => {
    const s = settings({}, { scope: 'device' })
    expect(chooseAttempts(s, 'en', have({ localModels: ['qwen3:cloud', 'qwen3:8b'] }))).toEqual([{ provider: 'local', model: 'qwen3:8b', auto: true }])
    expect(chooseAttempts(s, 'en', have({ localModels: ['qwen3:cloud', 'qwen3:235b-cloud'] }))).toEqual([])
    const usualCloudModel = settings({ provider: 'local', models: { local: 'qwen3:cloud' } }, { scope: 'device' })
    expect(chooseAttempts(usualCloudModel, 'auto', have())).toEqual([])
  })

  it('uses Apple Intelligence once it is ready', () => {
    const s = settings({}, { scope: 'device' })
    expect(chooseAttempts(s, 'en', have({ appleReady: true }))).toEqual([{ provider: 'apple', model: 'system', auto: true }])
  })

  it('uses a custom server on this computer when a list names it', () => {
    const s = settings({}, { pins: { fr: { provider: 'custom', model: 'aya:8b' } } })
    expect(chooseAttempts(s, 'fr', have({ customModels: ['aya:8b'] }))[0]).toEqual({ provider: 'custom', model: 'aya:8b', auto: true })
  })

  it('uses the pinned model for a language', () => {
    const s = settings({}, { pins: { fr: { provider: 'openai', model: 'gpt-6.2-sol' } } })
    expect(chooseAttempts(s, 'fr', have({ keys: { mistral: true, openai: true } }))).toEqual([{ provider: 'openai', model: 'gpt-6.2-sol', auto: true }, usualClaude])
  })

  it('pins an installed model by its exact name', () => {
    const s = settings({}, { pins: { fr: { provider: 'local', model: 'qwen3:14b' } } })
    expect(chooseAttempts(s, 'fr', have({ localModels: ['qwen3:14b-q8', 'qwen3:14b'] }))[0]).toEqual({ provider: 'local', model: 'qwen3:14b', auto: true })
  })

  it('skips a pinned open-source model that is gone, without using a sibling', () => {
    const s = settings({ models: { anthropic: 'claude-haiku-5-5', local: 'qwen3:8b' } }, { pins: { fr: { provider: 'local', model: 'qwen3:14b' } } })
    expect(chooseAttempts(s, 'fr', have({ keys: { mistral: true }, localModels: ['qwen3:8b', 'qwen3:14b-q8'] }))).toEqual([mistral, usualClaude])
    const family = settings({}, { pins: { fr: { provider: 'local', model: 'qwen3' } } })
    expect(chooseAttempts(family, 'fr', have({ keys: { mistral: true }, localModels: ['qwen3:8b'] }))).toEqual([mistral, usualClaude])
    expect(chooseAttempts(family, 'fr', have({ localModels: ['qwen3:latest'] }))[0]).toEqual({ provider: 'local', model: 'qwen3:latest', auto: true })
  })

  it('stays on this computer when the saved scope is unreadable', () => {
    for (const scope of [null, undefined, '', 'Any', 'cloud'] as never[]) {
      const s = settings({}, { scope })
      expect(chooseAttempts(s, 'fr', have({ keys: { mistral: true, anthropic: true }, localModels: ['qwen3:cloud'] }))).toEqual([])
    }
  })

  it('carries on down the list when the pinned key is gone', () => {
    const s = settings({}, { pins: { fr: { provider: 'openai', model: 'gpt-6.2-sol' } } })
    expect(chooseAttempts(s, 'fr', have({ keys: { mistral: true } }))).toEqual([mistral, usualClaude])
  })

  it('ignores a pinned cloud model when only the computer is allowed', () => {
    const s = settings({}, { scope: 'device', pins: { fr: { provider: 'openai', model: 'gpt-6.2-sol' } } })
    expect(chooseAttempts(s, 'fr', have({ keys: { openai: true }, localModels: ['qwen3'] }))).toEqual([{ provider: 'local', model: 'qwen3', auto: true }])
  })

  it('never lets Auto choose an excluded service, though it can still be the usual one', () => {
    const s = settings({}, { excluded: ['mistral', 'anthropic'], pins: { fr: { provider: 'mistral', model: 'mistral-large-latest' } } })
    const attempts = chooseAttempts(s, 'fr', have({ keys: { mistral: true, anthropic: true } }))
    expect(attempts).toEqual([usualClaude])
  })
})

describe('what the Auto panel is told', () => {
  const keys = have({ keys: { mistral: true, anthropic: true } })

  it('answers with the language cleanup would really use', () => {
    const plain = settings()
    expect(cleanupLanguage(plain, 'fr')).toEqual({ language: 'fr', translated: false })
    expect(autoAnswer(plain, ['fr', 'en'], keys).picks.fr).toEqual([mistral, usualClaude])
    const translating = { ...plain, translateToEnglish: true }
    expect(cleanupLanguage(translating, 'fr')).toEqual({ language: 'en', translated: true })
    expect(cleanupLanguage(translating, 'fr', true)).toEqual({ language: 'fr', translated: false })
    const answer = autoAnswer(translating, ['fr', 'hi', 'en'], keys)
    expect(answer.picks.fr).toEqual(answer.picks.en)
    expect(answer.picks.hi).toEqual(answer.picks.en)
    expect(answer.picks.fr).toEqual([{ ...usualClaude, top: true }])
  })

  it('marks a first choice that has just failed and gives what is used meanwhile', () => {
    const answer = autoAnswer(settings(), ['fr', 'en'], keys, [mistral])
    expect(answer.picks.fr).toEqual([{ ...usualClaude, top: true }])
    expect(answer.unreachable).toEqual({ fr: { provider: 'mistral', model: 'mistral-small-latest' } })
    expect(autoAnswer(settings(), ['fr', 'en'], keys).unreachable).toEqual({})
  })

  it('keeps to this computer under "only my computer", whatever has failed', () => {
    const device = settings({}, { scope: 'device' })
    const answer = autoAnswer({ ...device, translateToEnglish: true }, ['fr', 'en'], have({ keys: { mistral: true, anthropic: true }, localModels: ['qwen3:8b'] }), [
      { provider: 'local', model: 'qwen3:8b' }
    ])
    const qwen = [{ provider: 'local', model: 'qwen3:8b', auto: true }]
    expect(answer.picks).toEqual({ fr: qwen, en: qwen })
  })

  it('answers offline with what is on the computer, and says it is offline', () => {
    const there = have({ keys: { mistral: true, anthropic: true }, localModels: ['qwen3:8b'] })
    const online = autoAnswer(settings(), ['fr', 'en'], there)
    expect(online.offline).toBeUndefined()
    expect(online.picks.fr[0].provider).toBe('mistral')
    const offline = autoAnswer(settings(), ['fr', 'en'], there, [], true)
    expect(offline.offline).toBe(true)
    for (const language of ['fr', 'en']) expect(offline.picks[language]).toEqual(chooseAttempts(settings(), language, there, { offline: true }))
    expect(offline.picks.fr).toEqual([{ provider: 'local', model: 'qwen3:8b', auto: true }])
  })
})

describe('what counts as on this computer', () => {
  it('knows the addresses of this computer', () => {
    for (const url of ['http://localhost:11434/v1', 'http://127.0.0.1:1234/v1', 'http://[::1]:8000/v1']) expect(isLoopback(url)).toBe(true)
    for (const url of ['http://192.168.1.5:11434/v1', 'https://localhost.example.com/v1', 'http://localhost@example.com/v1', 'localhost:11434', '']) {
      expect(isLoopback(url)).toBe(false)
    }
  })

  it('counts Apple Intelligence and local addresses only', () => {
    const s = settings()
    expect(onDevice(s, 'apple')).toBe(true)
    expect(onDevice(s, 'local')).toBe(true)
    expect(onDevice(s, 'custom')).toBe(true)
    expect(onDevice(settings({ baseUrls: { custom: 'https://models.example.com/v1' } }), 'custom')).toBe(false)
    for (const p of AI_PROVIDERS) if (!['apple', 'local', 'custom'].includes(p.id)) expect(onDevice(s, p.id)).toBe(false)
  })
})

describe('matching installed models', () => {
  it('matches the family by the last part of the name', () => {
    expect(matchInstalled('qwen3', ['qwen/qwen3-8b-mlx'])).toBe('qwen/qwen3-8b-mlx')
    expect(matchInstalled('qwen3', ['Qwen3:8B'])).toBe('Qwen3:8B')
    expect(matchInstalled('qwen3', ['qwen30'])).toBeNull()
    expect(matchInstalled('qwen3', [])).toBeNull()
  })

  it('prefers the person’s own model when it is in the family', () => {
    expect(matchInstalled('qwen3', ['qwen3:8b', 'qwen3:14b'], 'qwen3:14b')).toBe('qwen3:14b')
    expect(matchInstalled('qwen3', ['qwen3:8b', 'qwen3:latest'], 'qwen3')).toBe('qwen3:latest')
    expect(matchInstalled('qwen3', ['qwen3:8b', 'qwen3:14b'], 'llama3.2')).toBe('qwen3:8b')
  })
})

describe('Auto settings', () => {
  it('drops model names the services have retired, so the new default is used', () => {
    for (const [provider, model] of [['deepseek', 'deepseek-chat'], ['deepseek', 'deepseek-reasoner'], ['groq', 'llama-3.3-70b-versatile']]) {
      expect(withDefaults({ ai: { models: { [provider]: model, openai: 'gpt-6.2-sol' } } } as never).ai.models).toEqual({ openai: 'gpt-6.2-sol' })
    }
    expect(withDefaults({ ai: { models: { deepseek: 'deepseek-v4-pro', groq: 'openai/gpt-oss-20b' } } } as never).ai.models).toEqual({
      deepseek: 'deepseek-v4-pro',
      groq: 'openai/gpt-oss-20b'
    })
  })

  it('fills in defaults for settings saved by an older version', () => {
    const old = withDefaults({ ai: { provider: 'local', models: {}, baseUrls: {}, customPrompt: '' } } as never)
    expect(old.ai.auto).toEqual({ on: false, scope: 'device', pins: {}, excluded: [] })
  })

  it('keeps what was saved without sharing the defaults', () => {
    const merged = withDefaults({ ai: { auto: { on: true } } } as never)
    expect(merged.ai.auto).toEqual({ on: true, scope: 'device', pins: {}, excluded: [] })
    expect(merged.ai.auto.pins).not.toBe(DEFAULT_SETTINGS.ai.auto.pins)
    expect(merged.ai.auto.excluded).not.toBe(DEFAULT_SETTINGS.ai.auto.excluded)
  })
})

describe('the routing table', () => {
  it('never leaves the computer when only the computer is allowed', () => {
    const cloud = AI_PROVIDERS.map((p) => p.id).filter((id) => !['apple', 'local', 'custom'].includes(id))
    const installed = ['qwen3:cloud', 'qwen3:8b', 'mistral:latest-cloud']
    const addresses = [{}, { local: 'http://192.168.1.5:11434/v1', custom: 'https://models.example.com/v1' }]
    const usuals: AiProviderId[] = ['apple', 'local', 'custom', 'anthropic', 'mistral']
    let tried = 0
    // No keys, every key, each key alone and every key but one (every mix would be millions of runs).
    const keySets = [[] as AiProviderId[], cloud, ...cloud.map((id) => [id]), ...cloud.map((id) => cloud.filter((c) => c !== id))]
    // The person's own model for the usual service is sometimes one that runs remotely.
    const ownModels = [{}, { local: 'qwen3:cloud', custom: 'mistral:latest-cloud' }]
    for (const [mask, held] of keySets.entries()) {
      const keys = Object.fromEntries(held.map((id) => [id, true]))
      for (const [baseUrls, models] of addresses.flatMap((a) => ownModels.map((m) => [a, m] as const))) {
        const provider = usuals[mask % usuals.length]
        const pinned = cloud[mask % cloud.length]
        for (const language of [...Object.keys(ROUTES), 'sv', 'xx', 'auto']) {
          const s = settings({ provider, baseUrls, models }, { scope: 'device', pins: { [language]: { provider: pinned, model: 'x' } } })
          const there = have({ keys, appleReady: mask % 2 === 0, localModels: installed, customModels: installed })
          // Also with the first choice marked as having just failed: the next one must stay on the computer too.
          const first = chooseAttempts(s, language, there)
          for (const skip of [[], first.slice(0, 1), first]) {
            for (const a of chooseAttempts(s, language, there, skip)) {
              expect(onDevice(s, a.provider)).toBe(true)
              expect(a.model).not.toMatch(/cloud/)
              tried++
            }
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(0)
  })
})

describe('the routing table offline', () => {
  it('never leaves the computer, with Auto on or off and under either scope', () => {
    const cloud = AI_PROVIDERS.map((p) => p.id).filter((id) => !['apple', 'local', 'custom'].includes(id))
    // With a ranked model, and with only one no list names (the last resort).
    const lists = [['qwen3:cloud', 'qwen3:8b', 'mistral:latest-cloud'], ['gpt-oss:120b-cloud', 'phi4']]
    const addresses = [{}, { local: 'http://192.168.1.5:11434/v1', custom: 'https://models.example.com/v1' }]
    const ownModels = [{}, { local: 'qwen3:cloud', custom: 'mistral:latest-cloud' }]
    const usuals: AiProviderId[] = ['apple', 'local', 'custom', 'anthropic', 'mistral']
    const keys = Object.fromEntries(cloud.map((id) => [id, true]))
    let tried = 0
    for (const [installed, baseUrls, models] of lists.flatMap((l) => addresses.flatMap((a) => ownModels.map((m) => [l, a, m] as const)))) {
      for (const provider of usuals) {
        for (const on of [true, false]) {
          for (const scope of ['any', 'device'] as const) {
            for (const language of [...Object.keys(ROUTES), 'sv', 'xx', 'auto']) {
              const s = settings({ provider, baseUrls, models }, { on, scope, pins: { [language]: { provider: 'openai', model: 'x' } } })
              const there = have({ keys, appleReady: language !== 'sv', localModels: installed, customModels: installed })
              const first = chooseAttempts(s, language, there, { offline: true })
              for (const skip of [[], first.slice(0, 1), first]) {
                const attempts = chooseAttempts(s, language, there, { offline: true, skip })
                expect(attempts.length).toBeLessThanOrEqual(2)
                for (const a of attempts) {
                  expect(onDevice(s, a.provider)).toBe(true)
                  expect(a.model).not.toMatch(/cloud/)
                  tried++
                }
              }
            }
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(0)
  })
})
