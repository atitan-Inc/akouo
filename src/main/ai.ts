import { isLoopback } from '@shared/auto'
import { aiProvider, urlFor, type AiProvider, type AiProviderId } from '@shared/providers'
import type { Settings, TestResult } from '@shared/types'
import { appleRespond, appleStatus } from './apple'
import { networkFailed, unsendable } from './network'
import { getSecret } from './store'

export class AiError extends Error {
  // `unreachable`: the service could not be reached at all, as opposed to answering with an error.
  constructor(message: string, readonly status?: number, readonly unreachable?: boolean) {
    super(message)
  }
}

export function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, '') + '/' + path.replace(/^\/+/, '')
}

export function modelFor(settings: Settings, p: AiProvider): string {
  return settings.ai.models[p.id] || p.defaultModel
}

// Turn a service's error reply into a sentence a person can act on.
export function explainHttpError(service: string, status: number, body: string): string {
  if (status === 401 || status === 403) return `${service} rejected the API key. Check the key in Connections.`
  if (status === 404) return `${service} doesn't know that model. Pick another model in Connections.`
  if (status === 429) return `${service} says you've hit a usage or rate limit. Wait a moment or check your plan.`
  if (status >= 500) return `${service} is having trouble right now (error ${status}). Try again shortly.`
  const detail = body.match(/"message"\s*:\s*"([^"]+)"/)?.[1] ?? body.slice(0, 160)
  return `${service} returned an error (${status}): ${detail}`
}

// A server on this computer is never followed to another address: what was dictated must not be
// forwarded somewhere else. Cloud services keep the normal behaviour.
export function stayHere(url: string): { redirect: 'error' } | Record<string, never> {
  return isLoopback(url) ? { redirect: 'error' } : {}
}

function networkError(service: string, url: string, e: unknown): AiError {
  const local = /localhost|127\.0\.0\.1/.test(url)
  if (isLoopback(url) && /redirect/i.test(`${(e as Error)?.message} ${((e as Error)?.cause as Error)?.message}`))
    return new AiError(`${service} at ${url} tried to pass the request on to another address, so akouo stopped. Nothing was sent there.`)
  const reason = unsendable(e)
  if (reason) return new AiError(`Couldn't send the request to ${service}. Check the address and API key in Connections. (${reason})`)
  return new AiError(
    local
      ? `Couldn't reach ${service} at ${url}. Make sure the app (for example Ollama or LM Studio) is open.`
      : `Couldn't reach ${service}. Check your internet connection. (${(e as Error).message})`,
    undefined,
    networkFailed(e) // a slow answer is not a missing network
  )
}

// Settings some models refuse, remembered per service and model so each is only tried once.
// The newest Claude and ChatGPT models reject `temperature`, and Kimi accepts only its own value, so those
// three never get it; other services do, unless they say they don't support it.
const refused = new Map<string, Set<string>>()

// Picks the parameter a 400 error complains about, if it is one we can simply leave out.
export function rejectedParam(errorBody: string): 'temperature' | 'max_tokens' | null {
  const b = errorBody.toLowerCase()
  if (!/(unsupported|not support|deprecated|unknown|not allowed|invalid|unrecognized|extra)/.test(b)) return null
  if (b.includes('temperature')) return 'temperature'
  if (b.includes('max_tokens')) return 'max_tokens'
  return null
}

// Claude must be told how long its reply may be. Cleaned text is about as long as what was said,
// so the room grows with the dictation; a reply that is cut off counts as a failure.
export function replyRoom(user: string): number {
  return Math.min(16_000, Math.max(2048, Math.ceil(user.length / 2) + 512))
}

function buildBody(api: 'anthropic' | 'openai', providerId: string, model: string, system: string, user: string, skip: Set<string>) {
  const sendTemperature = providerId !== 'anthropic' && providerId !== 'openai' && providerId !== 'moonshot' && !skip.has('temperature')
  if (api === 'anthropic') {
    return {
      model,
      max_tokens: replyRoom(user),
      ...(sendTemperature ? { temperature: 0.1 } : {}),
      system,
      messages: [{ role: 'user', content: user }]
    }
  }
  return {
    model,
    ...(sendTemperature ? { temperature: 0.1 } : {}),
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ]
  }
}

// Gives up on a reply that takes longer than `ms`.
function within(reply: Promise<string>, ms: number, service: string): Promise<string> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AiError(`${service} took too long.`)), ms)
  })
  return Promise.race([reply, late]).finally(() => clearTimeout(timer))
}

// Reads the reply. A connection lost part-way is a network failure like any other; a slow reply is not.
async function readReply<T>(service: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (e) {
    if (e instanceof SyntaxError) throw e // it all arrived, but it isn't what was expected
    const slow = (e as Error)?.name === 'TimeoutError' || (e as Error)?.name === 'AbortError'
    if (slow) throw new AiError(`${service} took too long.`)
    throw new AiError(`The connection to ${service} dropped before the whole reply arrived.`, undefined, true)
  }
}

export interface ChatOptions {
  model?: string // instead of the model chosen in Connections
  timeoutMs?: number // a limit for the whole attempt, instead of a minute per request
}

// One question, one answer. Used for cleanup, translation and the daily summary.
export async function chat(settings: Settings, providerId: AiProviderId, system: string, user: string, opts: ChatOptions = {}): Promise<string> {
  const p = aiProvider(providerId)
  const model = opts.model || modelFor(settings, p)
  if (p.api === 'apple') {
    const reply = appleRespond(system, user)
    return opts.timeoutMs ? within(reply, opts.timeoutMs, p.name) : reply
  }

  const key = getSecret(p.id)
  if (p.needsKey && !key) throw new AiError(`Add your ${p.name} API key in Connections first.`)
  const base = urlFor(settings, p)
  const api = p.api === 'anthropic' ? 'anthropic' : 'openai'
  const url = joinUrl(base, api === 'anthropic' ? 'messages' : 'chat/completions')
  const headers: Record<string, string> =
    api === 'anthropic'
      ? { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }
      : { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }
  const memo = `${p.id}:${model}`
  const skip = refused.get(memo) ?? new Set<string>()

  const limit = opts.timeoutMs ? AbortSignal.timeout(opts.timeoutMs) : null

  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildBody(api, p.id, model, system, user, skip)),
        signal: limit ?? AbortSignal.timeout(60_000),
        ...stayHere(url)
      })
    } catch (e) {
      throw networkError(p.name, url, e)
    }
    if (!res.ok) {
      // The service has answered: an error reply stays one even if its words are lost.
      const text = await res.text().catch(() => '')
      const param = res.status === 400 ? rejectedParam(text) : null
      if (param && param !== 'max_tokens' && !skip.has(param)) {
        // The model doesn't take this setting: leave it out and ask again.
        skip.add(param)
        refused.set(memo, skip)
        continue
      }
      throw new AiError(explainHttpError(p.name, res.status, text), res.status)
    }
    // Half a sentence is worse than none: a cut-off reply counts as a failed attempt.
    const cutOff = () => new AiError(`${p.name}’s reply was cut off.`)
    if (api === 'anthropic') {
      const data = (await readReply(p.name, () => res.json())) as { content?: { type: string; text?: string }[]; stop_reason?: string }
      if (data.stop_reason === 'max_tokens') throw cutOff()
      return (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('')
    }
    const data = (await readReply(p.name, () => res.json())) as {
      choices?: { finish_reason?: string; message?: { content?: string | { type?: string; text?: string }[] } }[]
    }
    if (data.choices?.[0]?.finish_reason === 'length') throw cutOff()
    const content = data.choices?.[0]?.message?.content
    return Array.isArray(content) ? content.map((c) => c.text ?? '').join('') : (content ?? '')
  }
  throw new AiError(`${p.name} kept refusing the request settings.`)
}

// Checks a service is reachable and the key works, and lists the models it offers.
export async function testProvider(settings: Settings, providerId: AiProviderId): Promise<TestResult> {
  const p = aiProvider(providerId)
  if (p.api === 'apple') {
    const s = await appleStatus()
    return { ok: s.available, message: s.available ? 'Apple Intelligence is ready on this Mac.' : s.reason, models: ['system'] }
  }
  const key = getSecret(p.id)
  if (p.needsKey && !key) return { ok: false, message: `Add your ${p.name} API key first.` }
  const base = urlFor(settings, p)
  const url = joinUrl(base, 'models')
  try {
    const headers: Record<string, string> =
      p.api === 'anthropic'
        ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
        : key
          ? { authorization: `Bearer ${key}` }
          : {}
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) })
    if (res.status === 404) {
      // Some services have no model list; a one-word request proves the key and model work.
      await chat(settings, p.id, 'Reply with the word ok.', 'ok')
      return { ok: true, message: `Connected to ${p.name}.`, models: [] }
    }
    if (!res.ok) return { ok: false, message: explainHttpError(p.name, res.status, await res.text()) }
    const data = (await res.json()) as { data?: { id: string }[]; models?: { name?: string; id?: string }[] }
    const models = (data.data ?? []).map((m) => m.id).filter(Boolean).sort()
    const chosen = modelFor(settings, p)
    const note = chosen && models.length && !models.includes(chosen) ? ` Note: "${chosen}" isn't in its list; pick one below.` : ''
    if (p.id === 'local' && models.length === 0)
      return { ok: true, message: 'Connected, but no models are installed yet. In Terminal run: ollama pull qwen3', models }
    // A list only proves the key; a one-word request proves the chosen model really answers.
    try {
      await chat(settings, p.id, 'Reply with the word ok.', 'ok')
    } catch (e) {
      return { ok: false, message: `The key works, but ${chosen || 'the chosen model'} didn't answer: ${(e as Error).message}`, models }
    }
    return { ok: true, message: `Connected to ${p.name}, and ${chosen || 'the model'} answered. ${models.length} model(s) available.${note}`, models }
  } catch (e) {
    if (e instanceof AiError) return { ok: false, message: e.message }
    return { ok: false, message: networkError(p.name, url, e).message }
  }
}
