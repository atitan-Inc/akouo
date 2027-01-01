import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DictationState, HistoryEntry, StatusEvent } from '@shared/types'
import { refreshIfStale } from './available'
import { cleanup, warmInstructions } from './cleanup'
import { setCancelKey } from './hotkeys'
import { pasteText } from './paste'
import { addHistory, audioDir, getHistory, getSettings } from './store'
import { transcribe } from './transcribe'
import { lipRead } from './lipread'
import { systemOnline } from './online'
import { say } from './say'
import { saveSample } from './learn'
import { basicCleanup } from '@shared/text'
import { isSilentCommand } from '@shared/keys'
import { canDictate, canSilent, recordUsage } from './billing'
import { countWords } from '@shared/plans'
import { appleWarm } from './apple'
import { loadSigns, saveSigns, signsBlocked } from './signs'
import { signedEntry } from '@shared/signs/compose'
import { touch } from '@shared/signs/library'

export interface DictationHooks {
  broadcast: (event: StatusEvent) => void
  showOverlay: () => void
  hideOverlay: (delayMs: number) => void
  sendToRecorder: (
    channel:
      | 'recorder:start'
      | 'recorder:stop'
      | 'recorder:cancel'
      | 'recorder:startVideo'
      | 'recorder:stopVideo'
      | 'recorder:startSigning'
      | 'recorder:stopSigning',
    payload?: unknown
  ) => void
  prepareCamera: () => Promise<boolean> // asks for camera permission; false if refused
  isAppFocused: () => boolean
  onEntry: (entry: HistoryEntry) => void
}

const MIN_DURATION_MS = 350
const MIN_LEVEL = 0.003 // below this the recording is silence
const SIGNING_ERROR_MS = 6000 // long enough to read the message without hearing it
const MAX_RECORDING_MS = 10 * 60_000 // voice and signing stop by themselves after this

const FRIENDLY_ERRORS: Record<string, string> = {
  ENGINE_MISSING: 'The akouo speech engine isn’t set up yet. Open akouo → Models to set it up.',
  MODEL_MISSING: 'The selected speech model is not downloaded. Open akouo → Models to download it.'
}

// The language of the last dictation that worked: the best guess at the next one when the
// spoken-language setting is "Auto-detect". Kept in memory; first read from the newest History entry.
let lastLanguage: string | null = null

function lastSpoken(): string {
  lastLanguage ??= getHistory().find((h) => !h.error && h.language && h.language !== 'auto')?.language ?? ''
  return lastLanguage
}

export class Dictation {
  private state: DictationState = 'idle'
  private startedAt = 0
  private safetyTimer: NodeJS.Timeout | null = null
  private silent = false // the current recording is a silent (camera) one
  private signing = false // the current recording is a signing one

  constructor(private hooks: DictationHooks) {}

  get current(): DictationState {
    return this.state
  }

  private set(state: DictationState, extra: Omit<StatusEvent, 'state'> = {}) {
    console.log('[dictation]', state, this.silent ? '(silent)' : this.signing ? '(signing)' : '', extra.message ?? '')
    this.state = state
    this.hooks.broadcast({ state, silent: this.silent, signing: this.signing, ...extra })
  }

  get isSilent(): boolean {
    return this.silent && this.state === 'recording'
  }

  get isSigning(): boolean {
    return this.signing && this.state === 'recording'
  }

  // While signing, only the signing shortcut stops it: the voice and silent ones do nothing.
  toggle(): void {
    if (this.isSigning) return
    if (this.state === 'recording') this.stop()
    else if (this.state === 'idle' || this.state === 'done' || this.state === 'error') this.start()
  }

  // The Start/Stop buttons in akouo and the tray: they stop whatever is recording, signing too.
  toggleFromButton(): void {
    if (this.isSigning) this.toggleSigning()
    else this.toggle()
  }

  // Silent dictation: the camera watches your lips instead of the microphone listening.
  toggleSilent(): void {
    if (this.isSigning) return
    if (this.state === 'recording') this.stop()
    else if (this.state === 'idle' || this.state === 'done' || this.state === 'error') void this.startSilent()
  }

  async startSilent(): Promise<void> {
    if (this.state === 'recording' || this.state === 'transcribing' || this.state === 'cleaning') return
    const s = getSettings()
    if (!s.silent.enabled) return
    const allowed = canSilent()
    if (!allowed.ok) return this.refuse(allowed.message)
    // Said before anything is mouthed: no model on the computer reads lips.
    if (!systemOnline()) return this.refuse(say(s.uiLanguage, 'offline.silent'))
    this.silent = true
    this.signing = false
    this.hooks.showOverlay()
    const cameraAllowed = await this.hooks.prepareCamera()
    if (this.isSigning) return // signing started while the system was asking about the camera
    if (!cameraAllowed) {
      this.set('error', { message: 'akouo needs camera access for silent dictation. Allow it in System Settings → Privacy & Security → Camera.' })
      this.silent = false
      this.hooks.hideOverlay(4000)
      return
    }
    this.startedAt = Date.now()
    this.hooks.sendToRecorder('recorder:startVideo', { cameraId: s.silent.cameraId, playSounds: s.playSounds })
    setCancelKey(true, () => this.cancel())
    this.set('recording')
    // Astra reads short clips best, and long ones cost more: stop after two minutes.
    this.safetyTimer = setTimeout(() => this.state === 'recording' && this.stop(), 2 * 60_000)
  }

  start(): void {
    if (this.state === 'recording' || this.state === 'transcribing' || this.state === 'cleaning') return
    const allowed = canDictate()
    if (!allowed.ok) return this.refuse(allowed.message)
    this.silent = false
    this.signing = false
    const s = getSettings()
    this.startedAt = Date.now()
    if (s.showOverlay) this.hooks.showOverlay()
    this.hooks.sendToRecorder('recorder:start', { microphoneId: s.microphoneId, playSounds: s.playSounds })
    setCancelKey(true, () => this.cancel())
    this.set('recording')
    // A model server opened after akouo is noticed now, for the dictations that follow. Nothing waits for it.
    refreshIfStale(s)
    // While you talk, load Apple's model so the cleanup is ready the moment you stop.
    const warm = warmInstructions(s, lastSpoken())
    if (warm) appleWarm(warm)
    // Never record forever if a key-up is missed.
    this.safetyTimer = setTimeout(() => this.state === 'recording' && this.stop(), MAX_RECORDING_MS)
  }

  // Signing to type: the camera watches your hands. Signing has no plan limits.
  toggleSigning(): void {
    if (this.isSigning) this.stop()
    else if (this.state === 'idle' || this.state === 'done' || this.state === 'error') void this.startSigning()
  }

  private async startSigning(): Promise<void> {
    const s = getSettings()
    if (!s.signing.enabled) return
    this.hooks.showOverlay()
    const library = loadSigns()
    if (signsBlocked()) return this.signingFailed(signsBlocked())
    const cameraAllowed = await this.hooks.prepareCamera()
    // Another recording may have started while the system was asking about the camera.
    if (this.state === 'recording' || this.state === 'transcribing' || this.state === 'cleaning') return
    this.silent = false
    this.signing = true
    if (!cameraAllowed) {
      return this.signingFailed('akouo needs camera access for signing. Allow it in System Settings → Privacy & Security → Camera.')
    }
    this.startedAt = Date.now()
    this.hooks.sendToRecorder('recorder:startSigning', { cameraId: s.silent.cameraId, library })
    setCancelKey(true, () => this.cancel())
    this.set('recording')
    refreshIfStale(s)
    this.safetyTimer = setTimeout(() => this.state === 'recording' && this.stop(), MAX_RECORDING_MS)
  }

  // Signing can't go on: the pill says why.
  private signingFailed(message: string): void {
    this.signing = true // so the pill knows what the message is about
    this.set('error', { message })
    this.signing = false
    this.hooks.hideOverlay(SIGNING_ERROR_MS)
  }

  // A plan limit was reached: say so on the overlay instead of recording.
  private refuse(message: string): void {
    this.silent = false
    this.signing = false
    this.hooks.showOverlay()
    this.set('error', { message })
    this.hooks.hideOverlay(5000)
  }

  stop(): void {
    if (this.state !== 'recording') return
    this.clearTimers()
    setCancelKey(false, () => {})
    this.set('transcribing')
    this.hooks.sendToRecorder(this.signing ? 'recorder:stopSigning' : this.silent ? 'recorder:stopVideo' : 'recorder:stop')
  }

  cancel(): void {
    if (this.state !== 'recording') return
    this.clearTimers()
    setCancelKey(false, () => {})
    this.hooks.sendToRecorder('recorder:cancel')
    this.set('idle', { message: 'Cancelled' })
    this.silent = false
    this.signing = false
    this.hooks.hideOverlay(300)
  }

  private clearTimers() {
    if (this.safetyTimer) clearTimeout(this.safetyTimer)
    this.safetyTimer = null
  }

  // The recorder window sends the finished WAV here.
  async handleAudio(wav: Uint8Array, durationMs: number, level: number): Promise<HistoryEntry | null> {
    const settings = getSettings()
    if (durationMs < MIN_DURATION_MS || level < MIN_LEVEL) {
      this.set('idle', { message: 'No speech detected' })
      this.hooks.hideOverlay(800)
      return null
    }

    const id = randomUUID()
    const wavPath = settings.keepAudio ? join(audioDir(), `${id}.wav`) : join(tmpdir(), `akouo-${id}.wav`)
    writeFileSync(wavPath, wav)
    const t0 = Date.now()
    const base: HistoryEntry = {
      id,
      createdAt: this.startedAt || Date.now(),
      rawText: '',
      text: '',
      language: settings.spokenLanguage,
      durationMs,
      processingMs: 0,
      engine: settings.engine,
      model: settings.engine === 'local' ? settings.speechModel : settings.transcription.model,
      cleanup: settings.cleanupMode,
      pasted: false,
      audioPath: settings.keepAudio ? wavPath : undefined
    }

    try {
      this.set('transcribing')
      const result = await transcribe(settings, wavPath)
      if (!result.text.trim()) {
        this.set('idle', { message: 'No speech detected' })
        this.hooks.hideOverlay(800)
        return null
      }
      if (settings.silent.enabled && settings.silent.voiceCommand && isSilentCommand(result.text)) {
        // "Silent dictation": switch to the camera instead of pasting the words.
        this.state = 'idle'
        void this.startSilent()
        return null
      }
      this.set('cleaning')
      const { text, note, by } = await cleanup(settings, result.text, result.language)
      const entry: HistoryEntry = {
        ...base,
        // The computer may have stood in for the cloud speech service.
        ...(result.localModel ? { engine: 'local' as const, model: result.localModel } : {}),
        rawText: result.text,
        text,
        note: [result.note, note].filter(Boolean).join(' ') || undefined,
        speechNote: result.note,
        cleanupBy: by,
        language: result.language,
        processingMs: Date.now() - t0
      }
      if (result.language && result.language !== 'auto') lastLanguage = result.language

      // Paste into whatever app you were using (not into akouo's own window).
      if (settings.autoPaste && text && !this.hooks.isAppFocused()) {
        entry.pasted = await pasteText(text, {
          restoreClipboard: settings.restoreClipboard,
          pressEnter: settings.pressEnterAfterPaste
        })
      }
      addHistory(entry)
      recordUsage('words', countWords(text))
      this.hooks.onEntry(entry)
      this.set('done', { text })
      this.hooks.hideOverlay(1200)
      void this.sendWebhook(entry)
      return entry
    } catch (e) {
      const msg = (e as Error).message
      const entry: HistoryEntry = { ...base, error: FRIENDLY_ERRORS[msg] ?? msg, processingMs: Date.now() - t0 }
      addHistory(entry)
      this.hooks.onEntry(entry)
      this.set('error', { message: entry.error })
      this.hooks.hideOverlay(3500)
      return entry
    } finally {
      if (!settings.keepAudio) rmSync(wavPath, { force: true })
      setTimeout(() => this.state === 'done' && this.set('idle'), 1500)
    }
  }

  // The overlay sends the finished camera clip here.
  async handleVideo(video: Uint8Array, mime: string, durationMs: number, cropped = false, frames: string[] = []): Promise<HistoryEntry | null> {
    const settings = getSettings()
    if (durationMs < 600 || video.byteLength < 2000) {
      this.silent = false
      this.set('idle', { message: 'Too short to read' })
      this.hooks.hideOverlay(800)
      return null
    }
    const id = randomUUID()
    const ext = mime.includes('mp4') ? 'mp4' : 'webm'
    const path = join(tmpdir(), `akouo-silent-${id}.${ext}`)
    writeFileSync(path, video)
    const t0 = Date.now()
    const base: HistoryEntry = {
      id,
      createdAt: this.startedAt || Date.now(),
      rawText: '',
      text: '',
      language: settings.spokenLanguage,
      durationMs,
      processingMs: 0,
      engine: 'silent',
      model: settings.silent.model,
      cleanup: 'basic',
      pasted: false
    }
    try {
      this.set('transcribing')
      // A few things said earlier today help tell apart words that look the same on the lips.
      const today = new Date().toDateString()
      const recent = getHistory()
        .filter((e) => !e.error && e.text && new Date(e.createdAt).toDateString() === today)
        .slice(0, 4)
        .reverse()
        .map((e) => e.text.slice(0, 300))
      const raw = await lipRead(settings, path, mime, { cropped, recent, frames, durationMs, onSlow: (message) => this.set('transcribing', { message }) })
      if (!raw) {
        this.silent = false
        this.set('idle', { message: 'Couldn’t read any words' })
        this.hooks.hideOverlay(1500)
        return null
      }
      // The model already writes finished text; only your dictionary replacements are applied.
      const text = basicCleanup(raw, settings.spokenLanguage, settings.replacements)
      const entry: HistoryEntry = { ...base, rawText: raw, text, processingMs: Date.now() - t0 }
      if (settings.autoPaste && text && !this.hooks.isAppFocused()) {
        entry.pasted = await pasteText(text, { restoreClipboard: settings.restoreClipboard, pressEnter: settings.pressEnterAfterPaste })
      }
      addHistory(entry)
      recordUsage('silent', 1)
      try {
        saveSample(entry, path, ext, cropped)
      } catch (e) {
        console.warn('[learn] could not keep the clip:', e)
      }
      this.hooks.onEntry(entry)
      this.set('done', { text })
      this.hooks.hideOverlay(1200)
      void this.sendWebhook(entry)
      return entry
    } catch (e) {
      const entry: HistoryEntry = { ...base, error: (e as Error).message, processingMs: Date.now() - t0 }
      addHistory(entry)
      this.hooks.onEntry(entry)
      this.set('error', { message: entry.error })
      this.hooks.hideOverlay(4000)
      return entry
    } finally {
      rmSync(path, { force: true })
      this.silent = false
      setTimeout(() => this.state === 'done' && this.set('idle'), 1500)
    }
  }

  // The overlay sends what was recognised here once signing stops.
  async handleSigned(text: string, durationMs: number, usedIds: string[]): Promise<HistoryEntry | null> {
    // Only taken right after signing stops: not after a cancel, while idle, or twice.
    if (!this.signing || this.state !== 'transcribing') return null
    const settings = getSettings()
    const signed = text.trim()
    if (!signed) {
      this.set('idle', { message: 'Nothing recognised' })
      this.signing = false
      this.hooks.hideOverlay(1500)
      return null
    }
    const t0 = Date.now()
    const details = {
      id: randomUUID(),
      createdAt: this.startedAt || t0,
      durationMs,
      language: settings.spokenLanguage,
      cleanup: settings.cleanupMode,
      pasted: false
    }
    try {
      this.set('cleaning')
      const { text: cleaned, note, by } = await cleanup(settings, signed, settings.spokenLanguage, true)
      const entry: HistoryEntry = { ...signedEntry(signed, cleaned, { ...details, processingMs: Date.now() - t0 }), note, cleanupBy: by }
      if (settings.autoPaste && cleaned && !this.hooks.isAppFocused()) {
        entry.pasted = await pasteText(cleaned, { restoreClipboard: settings.restoreClipboard, pressEnter: settings.pressEnterAfterPaste })
      }
      addHistory(entry)
      this.hooks.onEntry(entry)
      this.noteUsed(usedIds)
      this.set('done', { text: cleaned })
      this.hooks.hideOverlay(1200)
      void this.sendWebhook(entry)
      return entry
    } catch (e) {
      const entry: HistoryEntry = { ...signedEntry(signed, '', { ...details, processingMs: Date.now() - t0 }), error: (e as Error).message }
      addHistory(entry)
      this.hooks.onEntry(entry)
      this.set('error', { message: entry.error })
      this.hooks.hideOverlay(SIGNING_ERROR_MS)
      return entry
    } finally {
      this.signing = false
      setTimeout(() => this.state === 'done' && this.set('idle'), 1500)
    }
  }

  // Records when the signs were last used. The text is already typed, so a problem here is only logged.
  private noteUsed(ids: string[]): void {
    if (!ids.length) return
    try {
      const now = Date.now()
      saveSigns(ids.reduce((lib, id) => touch(lib, id, now), loadSigns()))
    } catch (e) {
      console.warn('[signing] could not note which signs were used:', e)
    }
  }

  recorderFailed(message: string): void {
    this.clearTimers()
    setCancelKey(false, () => {})
    if (this.signing) return this.signingFailed(message) // already in full, plain words
    this.set('error', { message: `${this.silent ? 'Camera' : 'Microphone'} error: ${message}` })
    this.silent = false
    this.hooks.hideOverlay(3000)
  }

  private async sendWebhook(entry: HistoryEntry) {
    const { webhook } = getSettings()
    if (!webhook.enabled || !webhook.url) return
    try {
      await fetch(webhook.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: entry.id,
          text: entry.text,
          rawText: entry.rawText,
          language: entry.language,
          createdAt: new Date(entry.createdAt).toISOString(),
          durationMs: entry.durationMs
        }),
        signal: AbortSignal.timeout(10_000)
      })
    } catch (e) {
      console.warn('[webhook] failed:', e)
    }
  }
}
