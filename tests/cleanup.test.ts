import { describe, expect, it, vi } from 'vitest'
vi.mock('../src/main/ai', () => ({ chat: vi.fn() }))
import { chat } from '../src/main/ai'
import { cleanup, needsAi, recleanup } from '../src/main/cleanup'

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
  const settings = (patch = {}) => s({ cleanupMode: 'basic', replacements: [], vocabulary: [], ai: { provider: 'openai', customPrompt: '' }, ...patch })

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
    expect(await cleanup(settings({ cleanupMode: 'ai' }), 'I am meeting Ben tomorrow', 'auto', true)).toEqual({ text: 'I am meeting Ben tomorrow.' })
    expect(vi.mocked(chat).mock.lastCall?.[3]).toContain('I am meeting Ben tomorrow')
  })

  it('keeps every word when it is cleaned again from History, unlike spoken text', async () => {
    const entry = { rawText: 'hello Ben', language: 'auto' }
    expect(await recleanup(settings(), { ...entry, engine: 'sign' })).toEqual({ text: 'Hello Ben' })
    expect(await recleanup(settings(), { ...entry, engine: 'local' })).toEqual({ text: 'Hello' })
  })
})
