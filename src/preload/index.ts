import { contextBridge, ipcRenderer } from 'electron'
import type { AutoAnswer, Available } from '@shared/auto'
import type { AiProviderId } from '@shared/providers'
import type { DailySummary, ExportFormat } from '@shared/summary'
import type { HandsFrame, HandsStatus, HandsView, HandsWatch } from '@shared/hands/messages'
import type { Taught } from '@shared/hands/taught'
import type { Frame, Library } from '@shared/signs/types'
import type { RestartAnswer, RestartRefusal, UpdateStatus } from '@shared/updates'
import type {
  AppleModelStatus,
  DictationState,
  KeyName,
  EngineStatus,
  HistoryEntry,
  ModelState,
  Settings,
  Stats,
  StatusEvent,
  TestResult,
  AccountState,
  McpStatus,
  PracticeResult,
  PracticeState
} from '@shared/types'

function on<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: unknown, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

// The only bridge between the UI and the rest of the app.
const api = {
  account: {
    state: (): Promise<AccountState> => ipcRenderer.invoke('account:state'),
    signInStart: (email: string): Promise<void> => ipcRenderer.invoke('account:signInStart', email),
    signInVerify: (code: string): Promise<AccountState> => ipcRenderer.invoke('account:signInVerify', code),
    signOut: (): Promise<AccountState> => ipcRenderer.invoke('account:signOut'),
    refresh: (): Promise<AccountState> => ipcRenderer.invoke('account:refresh'),
    checkout: (plan: 'pro' | 'ultra', interval: 'month' | 'year', code: string): Promise<void> => ipcRenderer.invoke('account:checkout', plan, interval, code),
    portal: (): Promise<void> => ipcRenderer.invoke('account:portal'),
    onChange: (cb: (a: AccountState) => void) => on('account:changed', cb)
  },
  mcp: {
    status: (): Promise<McpStatus> => ipcRenderer.invoke('mcp:status'),
    resetToken: (): Promise<McpStatus> => ipcRenderer.invoke('mcp:resetToken')
  },
  updates: {
    state: (): Promise<UpdateStatus> => ipcRenderer.invoke('updates:state'),
    // "Check now". Resolves when the check is over, with where things are then.
    check: (): Promise<UpdateStatus> => ipcRenderer.invoke('updates:check'),
    download: (): Promise<UpdateStatus> => ipcRenderer.invoke('updates:download'),
    // Refused ({ ok: false, reason }) while a dictation or a model download is going on, or before the update is ready.
    restart: (): Promise<RestartAnswer> => ipcRenderer.invoke('updates:restart'),
    onChange: (cb: (s: UpdateStatus) => void) => on('updates:changed', cb),
    // Restart was asked for from the tray menu and refused.
    onRefused: (cb: (reason: RestartRefusal) => void) => on('updates:refused', cb)
  },
  settings: {
    get: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
    update: (patch: Partial<Settings>): Promise<{ settings: Settings; hotkeys: { toggleOk: boolean; pushOk: boolean } }> =>
      ipcRenderer.invoke('settings:update', patch),
    setSecret: (name: KeyName, value: string): Promise<Settings> =>
      ipcRenderer.invoke('secret:set', name, value),
    onChange: (cb: (s: Settings) => void) => on('settings:changed', cb)
  },
  auto: {
    // What Auto mode can use right now, and what it would try for each of these languages.
    available: (languages: string[]): Promise<{ available: Available } & AutoAnswer> =>
      ipcRenderer.invoke('auto:available', languages)
  },
  history: {
    list: (): Promise<HistoryEntry[]> => ipcRenderer.invoke('history:list'),
    remove: (ids: string[] | 'all'): Promise<void> => ipcRenderer.invoke('history:delete', ids),
    update: (id: string, patch: Partial<HistoryEntry>): Promise<HistoryEntry> => ipcRenderer.invoke('history:update', id, patch),
    recleanup: (id: string): Promise<HistoryEntry> => ipcRenderer.invoke('history:recleanup', id),
    edit: (id: string, text: string): Promise<{ entry?: HistoryEntry; terms: string[] }> => ipcRenderer.invoke('history:edit', id, text),
    stats: (): Promise<Stats> => ipcRenderer.invoke('stats:get'),
    onAdded: (cb: (e: HistoryEntry) => void) => on('history:added', cb)
  },
  hands: {
    status: (): Promise<HandsStatus> => ipcRenderer.invoke('hands:status'),
    onStatus: (cb: (s: HandsStatus) => void) => on('hands:status', cb),
    // The shortcut was pressed before training.
    onTrain: (cb: () => void) => on('hands:train', cb),
    // Sends hand points here while on. 'train' also keeps the hands from controlling anything.
    watch: (how: HandsWatch): Promise<void> => ipcRenderer.invoke('hands:watch', how),
    onFrame: (cb: (f: HandsFrame) => void) => on('hands:frame', cb),
    pickApp: (): Promise<{ path: string; name: string } | null> => ipcRenderer.invoke('hands:pickApp'),
    // Whether macOS's own shortcuts for changing desktop are on.
    desktopKeys: (): Promise<boolean> => ipcRenderer.invoke('hands:desktopKeys'),
    saveTraining: (taught: Taught): Promise<boolean> => ipcRenderer.invoke('hands:saveTraining', taught),
    onView: (cb: (v: HandsView | null) => void) => on('hands:view', cb),
    // For the hidden window that finds hands on Windows: which camera to use, or null for none.
    onCamera: (cb: (name: string | null) => void) => on('hands:camera', cb),
    seen: (what: Frame | { error: string }): void => ipcRenderer.send('hands:seen', what)
  },
  signs: {
    // `problem` is something to tell the person about their signs file, in plain words.
    get: (): Promise<{ library: Library; problem?: string }> => ipcRenderer.invoke('signs:get'),
    // Rejects with a message in plain words if the signs could not be saved.
    save: async (lib: Library): Promise<void> => {
      const result: { ok: true } | { ok: false; message: string } = await ipcRenderer.invoke('signs:save', lib)
      if (!result.ok) throw new Error(result.message)
    },
    export: (): Promise<string | null> => ipcRenderer.invoke('signs:export'),
    import: (): Promise<{ ok: true; library: Library } | { ok: false; message: string }> => ipcRenderer.invoke('signs:import'),
    saveTrace: (frames: Frame[]): Promise<string> => ipcRenderer.invoke('signs:saveTrace', frames)
  },
  summary: {
    state: (day?: string): Promise<{ day: string; entryCount: number; summary: DailySummary | null; stale: boolean }> =>
      ipcRenderer.invoke('summary:state', day),
    make: (day?: string): Promise<DailySummary> => ipcRenderer.invoke('summary:make', day),
    export: (day: string, format: ExportFormat): Promise<string | null> => ipcRenderer.invoke('summary:export', day, format)
  },
  models: {
    list: (): Promise<ModelState[]> => ipcRenderer.invoke('models:list'),
    download: (id: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke('models:download', id),
    cancel: (id: string): Promise<void> => ipcRenderer.invoke('models:cancel', id),
    remove: (id: string): Promise<ModelState[]> => ipcRenderer.invoke('models:delete', id),
    onProgress: (cb: (p: { id: string; progress: number }) => void) => on('models:progress', cb),
    onChange: (cb: (m: ModelState[]) => void) => on('models:changed', cb)
  },
  engine: {
    status: (): Promise<EngineStatus> => ipcRenderer.invoke('engine:status'),
    onHotkeys: (cb: (s: EngineStatus['hotkeys']) => void) => on('hotkeys:changed', cb)
  },
  dictation: {
    toggle: (): Promise<void> => ipcRenderer.invoke('dictation:toggle'),
    pauseHotkeys: (paused: boolean): Promise<void> => ipcRenderer.invoke('hotkeys:pause', paused),
    toggleSilent: (): Promise<void> => ipcRenderer.invoke('dictation:toggleSilent'),
    toggleSigning: (): Promise<void> => ipcRenderer.invoke('dictation:toggleSigning'),
    // Records the next keys pressed, anywhere: returns an id, or null when only the window can record.
    captureKeys: (kind: 'shortcut' | 'holdKey' | 'keys' | 'chord'): Promise<number | null> => ipcRenderer.invoke('hotkeys:capture', kind),
    stopCapture: (id: number): Promise<void> => ipcRenderer.invoke('hotkeys:stopCapture', id),
    onCaptured: (
      cb: (e: { id: number; held?: string[]; done?: string; refused?: 'needModifier'; cancelled?: true }) => void
    ) => on('hotkeys:captured', cb),
    cancel: (): Promise<void> => ipcRenderer.invoke('dictation:cancel'),
    state: (): Promise<DictationState> => ipcRenderer.invoke('dictation:state'),
    onStatus: (cb: (e: StatusEvent) => void) => on('status', cb)
  },
  recorder: {
    onStart: (cb: (o: { microphoneId: string; playSounds: boolean }) => void) => on('recorder:start', cb),
    onStop: (cb: () => void) => on('recorder:stop', cb),
    onCancel: (cb: () => void) => on('recorder:cancel', cb),
    onStartVideo: (cb: (o: { cameraId: string; playSounds: boolean }) => void) => on('recorder:startVideo', cb),
    onStopVideo: (cb: () => void) => on('recorder:stopVideo', cb),
    submitVideo: (video: Uint8Array, mime: string, durationMs: number, cropped: boolean, frames: string[] = []): Promise<HistoryEntry | null> =>
      ipcRenderer.invoke('recorder:video', video, mime, durationMs, cropped, frames),
    onStartSigning: (cb: (o: { cameraId: string; library: Library }) => void) => on('recorder:startSigning', cb),
    onStopSigning: (cb: () => void) => on('recorder:stopSigning', cb),
    submitSigned: (text: string, durationMs: number, usedIds: string[]): Promise<HistoryEntry | null> =>
      ipcRenderer.invoke('recorder:signed', text, durationMs, usedIds),
    submit: (wav: Uint8Array, durationMs: number, level: number): Promise<HistoryEntry | null> =>
      ipcRenderer.invoke('recorder:audio', wav, durationMs, level),
    fail: (message: string): Promise<void> => ipcRenderer.invoke('recorder:error', message)
  },
  practice: {
    state: (): Promise<PracticeState> => ipcRenderer.invoke('practice:state'),
    save: (video: Uint8Array, mime: string, durationMs: number, cropped: boolean, frames: string[], sentence: string, score: boolean): Promise<PracticeResult> =>
      ipcRenderer.invoke('practice:save', video, mime, durationMs, cropped, frames, sentence, score)
  },
  test: {
    ai: (provider: AiProviderId): Promise<TestResult> => ipcRenderer.invoke('test:ai', provider),
    appleStatus: (): Promise<AppleModelStatus> => ipcRenderer.invoke('apple:status'),
    transcription: (): Promise<TestResult> => ipcRenderer.invoke('test:transcription'),
    webhook: (): Promise<TestResult> => ipcRenderer.invoke('test:webhook')
  },
  app: {
    copy: (text: string): Promise<void> => ipcRenderer.invoke('app:copy', text),
    pickFile: (title: string): Promise<string | null> => ipcRenderer.invoke('app:pickFile', title),
    openDataFolder: (): Promise<string> => ipcRenderer.invoke('app:openDataFolder'),
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:openExternal', url),
    openPrivacySettings: (pane: 'microphone' | 'accessibility' | 'camera'): Promise<void> =>
      ipcRenderer.invoke('app:openPrivacySettings', pane),
    permissions: (): Promise<{ microphone: string; camera: string; accessibility: boolean }> => ipcRenderer.invoke('app:permissions'),
    requestAccessibility: (): Promise<boolean> => ipcRenderer.invoke('app:requestAccessibility'),
    silentShortcutOk: (): Promise<boolean> => ipcRenderer.invoke('app:silentShortcutOk'),
    signingShortcutOk: (): Promise<boolean> => ipcRenderer.invoke('app:signingShortcutOk'),
    handsShortcutOk: (): Promise<boolean> => ipcRenderer.invoke('app:handsShortcutOk'),
    buildInfo: (): Promise<{ version: string; official: boolean }> => ipcRenderer.invoke('app:buildInfo'),
    shareInfo: (): Promise<{ official: boolean; installId: string | null }> => ipcRenderer.invoke('share:info'),
    learnStats: (): Promise<{ clips: number; corrected: number }> => ipcRenderer.invoke('learn:stats'),
    openLearnFolder: (): Promise<void> => ipcRenderer.invoke('learn:open'),
    platform: process.platform
  }
}

export type AkouoApi = typeof api

contextBridge.exposeInMainWorld('akouo', api)
