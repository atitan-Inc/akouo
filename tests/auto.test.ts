import { describe, expect, it } from 'vitest'
import { chooseAttempts, isLoopback, matchInstalled, onDevice, type Available } from '../src/shared/auto'
import { DEFAULT_ROUTE, ROUTES, routeFor } from '../src/shared/routing'
import { DEFAULT_SETTINGS, withDefaults } from '../src/shared/defaults'
import { AI_PROVIDERS, type AiProviderId } from '../src/shared/providers'
import type { Settings } from '../src/shared/types'

const settings = (ai: Partial<Settings['ai']> = {}, auto: Partial<Settings['ai']['auto']> = {}): Settings => {
  const base = withDefaults({})
  return { ...base, ai: { ...base.ai, provider: 'anthropic', ...ai, auto: { ...base.ai.auto, on: true, scope: 'any', ...auto } } }
}
const have = (patch: Partial<Available> = {}): Available => ({ keys: {}, appleReady: false, localModels: [], customModels: [], ...patch })

const usualClaude = { provider: 'anthropic', model: 'claude-haiku-5-5', auto: false }
const mistral = { provider: 'mistral', model: 'mistral-small-latest', auto: true }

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
    expect(chooseAttempts(s, 'fr', have({ keys: { mistral: true } }))).toEqual([{ ...mistral, auto: false }])
  })

  it('treats an installed "latest" model as the usual one', () => {
    const s = settings({ provider: 'local' }, { scope: 'device' })
    expect(chooseAttempts(s, 'en', have({ localModels: ['qwen3:latest'] }))).toEqual([{ provider: 'local', model: 'qwen3', auto: false }])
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
    const s = settings({}, { pins: { xx: { provider: 'openai', model: 'gpt-6-luna' } } })
    for (const language of ['auto', '', 'xx', 'constructor']) {
      expect(chooseAttempts(s, language, everything)).toEqual([usualClaude])
    }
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
        for (const language of [...Object.keys(ROUTES), 'sv', 'auto']) {
          const s = settings({ provider, baseUrls, models }, { scope: 'device', pins: { [language]: { provider: pinned, model: 'x' } } })
          for (const a of chooseAttempts(s, language, have({ keys, appleReady: mask % 2 === 0, localModels: installed, customModels: installed }))) {
            expect(onDevice(s, a.provider)).toBe(true)
            expect(a.model).not.toMatch(/cloud/)
            tried++
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(0)
  })
})
