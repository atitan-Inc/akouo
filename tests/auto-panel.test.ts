import { describe, expect, it } from 'vitest'
import { autoAnswer, chooseAttempts, type Available, type Skip } from '../src/shared/auto'
import { autoRows, cleanedByParts, pinChoices, recentLanguages, switchChoices, usualLeavesComputer } from '../src/shared/autoRows'
import { withDefaults } from '../src/shared/defaults'
import type { Settings } from '../src/shared/types'
import { makeT } from '../src/renderer/src/i18n'

const t = makeT('en')
const nothing: Available = { keys: {}, appleReady: false, localModels: [], customModels: [] }

// Auto on, with the parts each test changes.
function make(ai: Partial<Settings['ai']> = {}, auto: Partial<Settings['ai']['auto']> = {}, rest: Partial<Settings> = {}): Settings {
  const s = withDefaults(undefined)
  return { ...s, ...rest, ai: { ...s.ai, provider: 'local', ...ai, auto: { ...s.ai.auto, on: true, ...auto } } }
}

// The rows as the panel gets them: the picks are what the app would really try.
function rows(settings: Settings, languages: string[], available: Available, skip: Skip[] = []) {
  const { picks, unreachable } = autoAnswer(settings, [settings.spokenLanguage, ...languages], available, skip)
  return autoRows(settings, languages, picks, t, { available, unreachable })
}

describe('the rows while the computer is offline', () => {
  const there: Available = { ...nothing, keys: { mistral: true, anthropic: true }, localModels: ['qwen3:8b'] }
  const any = make({ provider: 'anthropic' }, { scope: 'any' })
  const offlineRows = (settings: Settings, available: Available) => {
    const { picks, unreachable, offline } = autoAnswer(settings, [settings.spokenLanguage, 'fr'], available, [], true)
    expect(offline).toBe(true)
    return autoRows(settings, ['fr'], picks, t, { available, unreachable })
  }

  it('shows the model on this computer, not the cloud service that cannot be reached', () => {
    expect(rows(any, ['fr'], there).find((r) => r.language === 'fr')!.label).toBe('Mistral (your Mistral account)')
    for (const row of offlineRows(any, there)) expect(row.label).toBe('Qwen (qwen3:8b) on this computer')
  })

  it('shows the basic cleanup when nothing is on the computer', () => {
    for (const row of offlineRows(any, { ...nothing, keys: { mistral: true, anthropic: true } })) expect(row.label).toBe(t('auto.rowBasic'))
  })
})

describe('recentLanguages', () => {
  const at = (createdAt: number, language: string) => ({ createdAt, language })

  it('lists the languages of History, most recent first, without duplicates', () => {
    expect(recentLanguages([at(1, 'fr'), at(3, 'en'), at(2, 'fr'), at(4, 'auto'), at(5, '')])).toEqual(['en', 'fr'])
  })

  it('stops at six', () => {
    const many = ['en', 'fr', 'de', 'es', 'it', 'pt', 'nl', 'sv'].map((l, i) => at(100 - i, l))
    expect(recentLanguages(many)).toEqual(['en', 'fr', 'de', 'es', 'it', 'pt'])
  })
})

describe('autoRows', () => {
  it('shows the spoken language and the recent ones, each once', () => {
    const s = make({}, {}, { spokenLanguage: 'fr' })
    expect(rows(s, ['en', 'fr', 'en', 'auto', 'xx'], nothing).map((r) => r.language)).toEqual(['fr', 'en'])
  })

  it('has no row for "Auto-detect"', () => {
    expect(rows(make(), [], nothing)).toEqual([])
  })

  it('names the model Auto would use', () => {
    const [row] = rows(make(), ['en'], { ...nothing, localModels: ['qwen3:8b'] })
    expect(row).toMatchObject({ label: 'Qwen (qwen3:8b) on this computer', pinned: false, pinIgnored: false })
  })

  it('names the account for a cloud model', () => {
    const s = make({ provider: 'anthropic' }, { scope: 'any' }, { savedKeys: { mistral: true } })
    const [row] = rows(s, ['fr'], { ...nothing, keys: { mistral: true } })
    expect(row.label).toBe('Mistral (your Mistral account)')
  })

  it('does not say a model marked as running elsewhere is on this computer', () => {
    const s = make({}, { scope: 'any' })
    const [row] = rows(s, ['en'], { ...nothing, localModels: ['qwen3:cloud'] })
    expect(row.label).toBe('Qwen (qwen3:cloud) on your Open-source models server')
  })

  it('says the usual service is used when nothing better is connected', () => {
    const s = make({ provider: 'groq' }, { scope: 'any' }, { savedKeys: { groq: true } })
    const [row] = rows(s, ['en'], { ...nothing, keys: { groq: true } })
    expect(row.label).toBe('nothing better connected: uses Groq (your Groq account)')
  })

  it('simply names the usual service when it is Auto’s own first choice', () => {
    const s = make({ provider: 'anthropic' }, { scope: 'any' }, { savedKeys: { anthropic: true, mistral: true } })
    const keys = { ...nothing, keys: { anthropic: true, mistral: true } }
    const [fr, hi, en] = rows(s, ['fr', 'hi', 'en'], keys)
    expect(fr.label).toBe('Mistral (your Mistral account)')
    expect(hi.label).toBe('Claude (your Claude account)')
    expect(en.label).toBe('Claude (your Claude account)')
    const here = rows(make({ models: { local: 'qwen3:8b' } }), ['en'], { ...nothing, localModels: ['qwen3:8b'] })
    expect(here[0].label).toBe('Qwen (qwen3:8b) on this computer')
  })

  it('does not name a usual model that is not installed as used', () => {
    const s = make({ models: { local: 'llama3.2' } }, {}, { spokenLanguage: 'hi' })
    // Nothing on Hindi's list is installed either, so the usual model is all there is: and it is missing.
    const [row] = rows(s, [], { ...nothing, localModels: ['phi4:latest'] })
    expect(row.label).toBe('llama3.2 is not installed: the basic cleanup is used')
    const [there] = rows(s, [], { ...nothing, localModels: ['phi4:latest', 'llama3.2:latest'] })
    expect(there.label).toBe('nothing better connected: uses Llama (llama3.2) on this computer')
  })

  it('follows English for every language while speech is translated to English', () => {
    const s = make({ provider: 'anthropic' }, { scope: 'any' }, { savedKeys: { anthropic: true, mistral: true }, translateToEnglish: true })
    const keys = { ...nothing, keys: { anthropic: true, mistral: true } }
    const labels = rows(s, ['fr', 'hi', 'en'], keys).map((r) => r.label)
    expect(labels).toEqual(['Claude (your Claude account)', 'Claude (your Claude account)', 'Claude (your Claude account)'])
    expect(t('auto.translated')).toMatch(/English/)
  })

  it('says when the first choice could not be reached, and what is used meanwhile', () => {
    const s = make({ provider: 'anthropic' }, { scope: 'any' }, { savedKeys: { anthropic: true, mistral: true } })
    const keys = { ...nothing, keys: { anthropic: true, mistral: true } }
    const [fr, en] = rows(s, ['fr', 'en'], keys, [{ provider: 'mistral', model: 'mistral-small-latest' }])
    expect(fr).toMatchObject({
      label: 'Claude (your Claude account)',
      note: 'Mistral could not be reached just now, so this is used for a few minutes'
    })
    expect(en.note).toBeUndefined()
  })

  it('says it could not check, rather than checking for ever', () => {
    const [row] = autoRows(make(), ['en'], {}, t, { failed: true })
    expect(row.label).toBe('couldn’t check right now')
    expect(t('auto.checkFailed')).not.toBe('auto.checkFailed')
    expect(t('auto.retry')).toBe('Try again')
  })

  it('is exact about what "only my computer" keeps back', () => {
    expect(t('auto.cloudUsual', { name: 'Claude' })).toContain('your dictation is not sent to any cleanup service')
    expect(t('auto.cloudUsual', { name: 'Claude' })).not.toMatch(/nothing is sent/i)
  })

  it('says basic cleanup is used when only this computer is allowed and the usual service is a cloud one', () => {
    const s = make({ provider: 'anthropic' }, {}, { savedKeys: { anthropic: true } })
    const [row] = rows(s, ['en'], { ...nothing, keys: { anthropic: true } })
    expect(row.label).toBe('no model on this computer can do it: the basic cleanup is used')
  })

  it('says basic cleanup is used when the usual service has no key', () => {
    const s = make({ provider: 'anthropic' }, { scope: 'any' })
    expect(rows(s, ['en'], nothing)[0].label).toBe('nothing connected can do it: the basic cleanup is used')
  })

  it('does not claim a usual service that is not there on this computer', () => {
    const basic = 'nothing connected can do it: the basic cleanup is used'
    expect(rows(make(), ['en'], nothing)[0].label).toBe(basic)
    expect(rows(make({ provider: 'apple' }), ['en'], nothing)[0].label).toBe(basic)
  })

  it('marks a pin that the scope leaves out', () => {
    const s = make({}, { pins: { en: { provider: 'anthropic', model: 'claude-haiku-5-5' } } }, { savedKeys: { anthropic: true } })
    const [row] = rows(s, ['en'], { ...nothing, keys: { anthropic: true }, localModels: ['qwen3:8b'] })
    expect(row).toMatchObject({ pinned: true, pinIgnored: true, pinName: 'Claude · claude-haiku-5-5', label: 'Qwen (qwen3:8b) on this computer' })
  })

  it('shows a pin in use once the scope allows it', () => {
    const s = make({}, { scope: 'any', pins: { en: { provider: 'anthropic', model: 'claude-haiku-5-5' } } }, { savedKeys: { anthropic: true } })
    const [row] = rows(s, ['en'], { ...nothing, keys: { anthropic: true } })
    expect(row).toMatchObject({ pinned: true, pinIgnored: false, label: 'Claude (your Claude account)' })
  })

  it('counts a pin on the usual model as in use', () => {
    const s = make({ models: { local: 'qwen3' } }, { pins: { en: { provider: 'local', model: 'qwen3:latest' } } })
    const [row] = rows(s, ['en'], { ...nothing, localModels: ['qwen3:latest'] })
    expect(row).toMatchObject({ pinIgnored: false, label: 'Qwen (qwen3) on this computer' })
  })

  it('marks a pin whose key or model is gone, even when it was the usual one', () => {
    const cloud = make({ provider: 'anthropic' }, { scope: 'any', pins: { en: { provider: 'anthropic', model: 'claude-haiku-5-5' } } })
    expect(rows(cloud, ['en'], nothing)[0].pinIgnored).toBe(true)
    const here = make({ models: { local: 'qwen3:8b' } }, { pins: { en: { provider: 'local', model: 'qwen3:8b' } } })
    expect(rows(here, ['en'], nothing)[0].pinIgnored).toBe(true)
  })

  it('waits for the picks before naming anything', () => {
    const [row] = autoRows(make({}, { pins: { en: { provider: 'local', model: 'x' } } }), ['en'], {}, t)
    expect(row).toMatchObject({ label: 'Checking…', pinIgnored: false })
  })
})

describe('pinChoices', () => {
  const everything: Available = {
    keys: { anthropic: true, mistral: true },
    appleReady: true,
    localModels: ['qwen3:8b', 'gpt-oss:120b-cloud'],
    customModels: ['my-model']
  }

  it('offers only models on this computer under "only my computer"', () => {
    const s = make({ baseUrls: { custom: 'http://192.168.1.5:8000/v1' } })
    expect(pinChoices(s, everything).map((c) => [c.provider, c.models])).toEqual([
      ['apple', ['system']],
      ['local', ['qwen3:8b']]
    ])
  })

  it('offers connected services under "any", leaving out the ones switched off', () => {
    const s = make({}, { scope: 'any', excluded: ['mistral'] })
    expect(pinChoices(s, everything).map((c) => c.provider)).toEqual(['apple', 'local', 'anthropic', 'custom'])
  })

  it('offers only choices that Auto then really uses', () => {
    for (const scope of ['device', 'any'] as const) {
      const s = make({}, { scope })
      for (const c of pinChoices(s, everything)) {
        for (const model of c.models) {
          const pinned = make({}, { scope, pins: { en: { provider: c.provider, model } } })
          expect(chooseAttempts(pinned, 'en', everything)[0]).toMatchObject({ provider: c.provider, model })
        }
      }
    }
  })
})

describe('switchChoices', () => {
  const lists: Available = { ...nothing, customModels: ['my-model'] }

  it('lists every connected service under "any"', () => {
    const s = make({}, { scope: 'any', excluded: ['mistral'] }, { savedKeys: { anthropic: true, mistral: true } })
    expect(switchChoices(s, lists)).toEqual([
      { id: 'anthropic', name: 'Claude', on: true },
      { id: 'mistral', name: 'Mistral', on: false },
      { id: 'custom', name: 'Custom server', on: true }
    ])
  })

  it('lets a server on this computer be switched back on under "only my computer"', () => {
    const s = make({}, { excluded: ['custom', 'mistral'] }, { savedKeys: { anthropic: true, mistral: true } })
    expect(switchChoices(s, lists)).toEqual([{ id: 'custom', name: 'Custom server', on: false }])
    // Even while that server lists nothing.
    expect(switchChoices(s, nothing)).toEqual([{ id: 'custom', name: 'Custom server', on: false }])
    expect(switchChoices(s)).toEqual([{ id: 'custom', name: 'Custom server', on: false }])
  })

  it('never lists a service that is not on this computer under "only my computer"', () => {
    const s = make({ baseUrls: { custom: 'https://models.example.com/v1' } }, { excluded: ['custom'] }, { savedKeys: { anthropic: true } })
    expect(switchChoices(s, lists)).toEqual([])
  })
})

describe('usualLeavesComputer', () => {
  it('is true for a cloud service and for a model that runs elsewhere', () => {
    expect(usualLeavesComputer(make({ provider: 'anthropic' }))).toBe(true)
    expect(usualLeavesComputer(make({ models: { local: 'qwen3:cloud' } }))).toBe(true)
    expect(usualLeavesComputer(make())).toBe(false)
  })
})

describe('cleanedByParts', () => {
  it('gives the service name and the model, or only the name', () => {
    expect(cleanedByParts({ provider: 'mistral', model: 'mistral-small-latest' })).toEqual({ name: 'Mistral', model: 'mistral-small-latest' })
    expect(cleanedByParts({ provider: 'custom', model: '' })).toEqual({ name: 'Custom server', model: '' })
    expect(cleanedByParts({ provider: 'apple', model: 'system' })).toEqual({ name: 'Apple Intelligence', model: '' })
  })
})
