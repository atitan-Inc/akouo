import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isLoopback } from '@shared/auto'
import { MODEL_CATALOG, findModel, localFile } from '@shared/models'
import { sttProvider } from '@shared/providers'
import type { Settings } from '@shared/types'
import type { AiError } from '../ai'
import { systemOnline, type IsOnline } from '../online'
import { say } from '../say'
import { binDir, getSecret, modelsDir } from '../store'
import { resourcesBin } from '../paths'
import { transcribeOpenAICompatible } from './openai'
import { findEngineBinary, transcribeLocal } from './engine'

export interface TranscribeOptions {
  language: string
  translate: boolean
  prompt?: string
  threads: number
  timeoutMs?: number
}

export interface TranscribeResult {
  text: string
  language: string
  note?: string // shown in History
  localModel?: string // set when the computer stood in for a cloud service
}

export function engineBinary(settings: Settings): string | null {
  return findEngineBinary(settings.engineBinaryPath, [resourcesBin(), binDir()])
}

export function modelPath(id: string): string | null {
  const m = findModel(id)
  return m ? join(modelsDir(), localFile(m)) : null
}

// The engine accepts a short hint that nudges spelling; vocabulary words go there.
function vocabularyPrompt(settings: Settings): string | undefined {
  if (!settings.vocabulary.length) return undefined
  return settings.vocabulary.slice(0, 60).join(', ')
}

// The downloaded speech model that stands in for a cloud service: the chosen one, else the most
// accurate other one, and of two as accurate, the faster and then the larger.
// An English-only model is no use for other speech.
function standInModel(settings: Settings): { id: string; path: string } | null {
  const best = [...MODEL_CATALOG].sort((a, b) => b.accuracy - a.accuracy || b.speed - a.speed || b.sizeMB - a.sizeMB)
  for (const id of [settings.speechModel, ...best.map((m) => m.id)]) {
    if (id.endsWith('.en') && settings.spokenLanguage !== 'en') continue
    const path = modelPath(id)
    if (path && existsSync(path)) return { id, path }
  }
  return null
}

function onComputer(bin: string, model: { id: string; path: string }, wavPath: string, opts: TranscribeOptions): Promise<TranscribeResult> {
  // English-only models can't transcribe or translate other languages.
  const language = model.id.endsWith('.en') ? 'en' : opts.language
  return transcribeLocal(bin, model.path, wavPath, { ...opts, language })
}

export async function transcribe(settings: Settings, wavPath: string, isOnline: IsOnline = systemOnline): Promise<TranscribeResult> {
  const opts: TranscribeOptions = {
    language: settings.spokenLanguage,
    translate: settings.translateToEnglish,
    prompt: vocabularyPrompt(settings),
    threads: settings.engineThreads
  }

  if (settings.engine === 'cloud') {
    const p = sttProvider(settings.transcription.provider)
    const baseUrl = (p.editableUrl && settings.transcription.baseUrl) || p.baseUrl
    // The computer stands in for a service that can't be reached, never for a server on this computer.
    const bin = isLoopback(baseUrl) ? null : engineBinary(settings)
    const model = bin ? standInModel(settings) : null
    const standIn = async (note: string): Promise<TranscribeResult> => ({
      ...(await onComputer(bin!, model!, wavPath, opts)),
      note,
      localModel: model!.id
    })
    if (model && !isOnline()) return standIn(say(settings.uiLanguage, 'offline.transcribed'))

    const key = getSecret(p.id === 'custom' ? 'stt-custom' : p.id)
    if (p.needsKey && !key) throw new Error(`Add your ${p.name} API key in Connections, or switch speech-to-text back to "On this computer".`)
    try {
      return await transcribeOpenAICompatible(p.name, baseUrl, settings.transcription.model || p.defaultModel, key, wavPath, opts)
    } catch (e) {
      if (!model || !(e as AiError).unreachable) throw e
      return standIn(say(settings.uiLanguage, 'offline.transcribedUnreached', { name: p.name }))
    }
  }

  const bin = engineBinary(settings)
  if (!bin) throw new Error('ENGINE_MISSING')
  const model = modelPath(settings.speechModel)
  if (!model || !existsSync(model)) throw new Error('MODEL_MISSING')
  return onComputer(bin, { id: settings.speechModel, path: model }, wavPath, opts)
}
