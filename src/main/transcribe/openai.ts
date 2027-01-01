import { readFileSync } from 'node:fs'
import { SPOKEN_LANGUAGES } from '@shared/languages'
import { AiError, explainHttpError, joinUrl } from '../ai'
import { networkFailed, unsendable } from '../network'
import type { TranscribeOptions, TranscribeResult } from './index'

// Works with any OpenAI-style speech-to-text service: a cloud one with your own key (OpenAI, Groq)
// or a server on your own network.
export async function transcribeOpenAICompatible(
  service: string,
  baseUrl: string,
  model: string,
  apiKey: string,
  wavPath: string,
  opts: TranscribeOptions
): Promise<TranscribeResult> {
  const form = new FormData()
  form.append('file', new Blob([readFileSync(wavPath)], { type: 'audio/wav' }), 'audio.wav')
  form.append('model', model)
  // OpenAI's newer speech models only answer in plain JSON; the others also report the language.
  form.append('response_format', /api\.openai\.com/.test(baseUrl) ? 'json' : 'verbose_json')
  if (!opts.translate && opts.language && opts.language !== 'auto') form.append('language', opts.language)
  if (opts.prompt) form.append('prompt', opts.prompt)

  const endpoint = opts.translate ? 'audio/translations' : 'audio/transcriptions'
  let res: Response
  try {
    res = await fetch(joinUrl(baseUrl, endpoint), {
      method: 'POST',
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      body: form,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000)
    })
  } catch (e) {
    const reason = unsendable(e)
    if (reason) throw new Error(`Couldn't send the recording to ${service}. Check the address and API key in Connections. (${reason})`)
    throw new AiError(`Couldn't reach ${service} for transcription. Check your connection. (${(e as Error).message})`, undefined, networkFailed(e))
  }
  if (!res.ok) throw new Error(explainHttpError(service, res.status, await res.text()))
  const data = (await res.json()) as { text?: string; language?: string }
  return { text: (data.text ?? '').trim(), language: normalizeLanguage(data.language) ?? opts.language }
}

// Some servers return "english" instead of "en". The English name is the part in brackets, as in
// "Svenska (Swedish)", or the whole name; two are listed only in their own language.
const NAMES: Record<string, string> = {
  ...Object.fromEntries(
    SPOKEN_LANGUAGES.filter((l) => l.code !== 'auto').map((l) => [(l.name.match(/\((.+)\)/)?.[1] ?? l.name).toLowerCase(), l.code])
  ),
  indonesian: 'id',
  maori: 'mi'
}
export function normalizeLanguage(l?: string): string | undefined {
  if (!l) return undefined
  const k = l.toLowerCase()
  return NAMES[k] ?? (k.length <= 3 ? k : undefined)
}
