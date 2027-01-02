import type { AiProviderId } from './providers'
import type { Settings } from './types'
import { migratePushKey } from './keys'
import { modifierChord } from './chord'

const PLATFORM: string = typeof process !== 'undefined' ? process.platform : ''
const OLD_SIGNING_HOTKEY = 'Control+Alt+S'

/** The signing and hand mouse shortcuts a new copy starts with. A Mac can use modifier keys alone for signing. */
export const defaultShortcuts = (platform = PLATFORM) =>
  platform === 'darwin'
    ? { signing: 'Command+Control+Alt', hands: 'Command+Shift+;' }
    : { signing: OLD_SIGNING_HOTKEY, hands: 'Control+Shift+;' }

export const DEFAULT_SETTINGS: Settings = {
  uiLanguage: 'en',
  launchAtLogin: false,
  autoUpdate: true,
  showOverlay: true,
  playSounds: true,
  theme: 'light',

  recordingMode: 'both',
  toggleHotkey: 'CommandOrControl+Shift+Space',
  pushToTalkKey: 'option',
  microphoneId: '',
  spokenLanguage: 'auto',
  translateToEnglish: false,
  outputLanguage: 'same',
  autoPaste: true,
  restoreClipboard: true,
  pressEnterAfterPaste: false,

  engine: 'local',
  engineBinaryPath: '',
  speechModel: 'base',
  engineThreads: 0,
  transcription: { provider: 'openai', model: 'gpt-transcribe', baseUrl: '' },

  silent: { enabled: true, hotkey: 'Control+Shift+Space', cameraId: '', voiceCommand: true, model: 'gpt-6.3-astra', speed: 'balanced', learn: false, share: true, shareSince: 0 },

  signing: { enabled: false, hotkey: defaultShortcuts().signing },

  hands: { enabled: false, steering: 'right', preset: 'twoHands', map: [], speed: 1, snap: true, cameraName: '', hotkey: defaultShortcuts().hands },

  cleanupMode: 'basic',
  ai: { provider: typeof process !== 'undefined' && process.platform === 'darwin' ? 'apple' : 'local', models: {}, baseUrls: {}, customPrompt: '', auto: { on: false, scope: 'device', pins: {}, excluded: [] } },
  savedKeys: {},

  webhook: { enabled: false, url: '' },

  mcp: { enabled: false, port: 47821 },

  vocabulary: [],
  replacements: [],

  keepAudio: false,
  termsSeen: 0,
  historyLimit: 0,
  onboarded: false,
  designVersion: 2
}

// Model names the services have since retired.
const RETIRED_MODELS: Partial<Record<AiProviderId, string[]>> = {
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  groq: ['llama-3.3-70b-versatile']
}

// Merge stored settings over defaults so new fields get sensible values after an upgrade.
export function withDefaults(stored: Partial<Settings> | undefined, platform = PLATFORM): Settings {
  const s = (stored ?? {}) as Partial<Settings> & Record<string, unknown>
  const ai = { ...DEFAULT_SETTINGS.ai, ...(s.ai ?? {}) }
  // Settings saved by the first version had a single AI server address and model.
  const old = s.ai as unknown as { baseUrl?: string; model?: string } | undefined
  if (old && typeof old.baseUrl === 'string' && !s.ai?.provider) {
    ai.provider = 'local'
    ai.baseUrls = { local: old.baseUrl }
    if (old.model) ai.models = { local: old.model }
  }
  // A saved model that no longer exists is forgotten, so the current default is used.
  const models = { ...ai.models }
  for (const [id, gone] of Object.entries(RETIRED_MODELS)) {
    if (gone.includes(models[id as AiProviderId] ?? '')) delete models[id as AiProviderId]
  }
  // The first version kept cloud speech-to-text as a bare server address.
  const transcription = { ...DEFAULT_SETTINGS.transcription, ...(s.transcription ?? {}) }
  const oldStt = (s as { openaiTranscription?: { baseUrl?: string; model?: string } }).openaiTranscription
  if (oldStt?.baseUrl && !s.transcription) {
    if (oldStt.baseUrl.includes('groq.com')) Object.assign(transcription, { provider: 'groq', model: oldStt.model || 'whisper-large-v3-turbo' })
    else if (!oldStt.baseUrl.includes('openai.com')) Object.assign(transcription, { provider: 'custom', baseUrl: oldStt.baseUrl, model: oldStt.model || 'whisper-1' })
  }
  // Earlier versions used different names for the speech engine settings.
  const legacy = s as Record<string, unknown>
  if (legacy.engine === 'whispercpp') legacy.engine = 'local'
  if (legacy.engine === 'openai-compatible') legacy.engine = 'cloud'
  for (const [from, to] of [['whisperModel', 'speechModel'], ['whisperBinaryPath', 'engineBinaryPath'], ['whisperThreads', 'engineThreads']]) {
    if (legacy[from] !== undefined && legacy[to] === undefined) legacy[to] = legacy[from]
    delete legacy[from]
  }
  // The simplified light design (version 2) starts everyone on the light theme once.
  if (legacy.designVersion !== 2) {
    legacy.theme = 'light'
    legacy.designVersion = 2
  }
  if (typeof legacy.pushToTalkKey === 'string') legacy.pushToTalkKey = migratePushKey(legacy.pushToTalkKey)
  const { openaiTranscription: _old, ...rest } = legacy
  // Settings from before the hand mouse had a shortcut get the new shortcut defaults once. After that
  // the field is saved, so the old signing shortcut can be chosen again.
  const first = defaultShortcuts(platform)
  const before = s.hands?.hotkey === undefined
  const signing = { ...DEFAULT_SETTINGS.signing, hotkey: first.signing, ...(s.signing ?? {}) }
  if (before && signing.hotkey === OLD_SIGNING_HOTKEY) signing.hotkey = first.signing
  const silent = {
    ...DEFAULT_SETTINGS.silent,
    ...(s.silent ?? {}),
    // The first default (⌥⇧Space) clashed with the ⌥ hold-to-talk key.
    ...(s.silent?.hotkey === 'Alt+Shift+Space' ? { hotkey: DEFAULT_SETTINGS.silent.hotkey } : {})
  }
  // A new default never takes a shortcut the person already uses.
  const used = [s.toggleHotkey ?? DEFAULT_SETTINGS.toggleHotkey, silent.hotkey, signing.hotkey]
  const taken = before && used.some((key) => (modifierChord(key) ?? key) === (modifierChord(first.hands) ?? first.hands))
  return {
    ...DEFAULT_SETTINGS,
    ...(rest as Partial<Settings>),
    transcription,
    ai: {
      ...ai,
      models,
      baseUrls: { ...ai.baseUrls },
      auto: {
        ...DEFAULT_SETTINGS.ai.auto,
        ...(s.ai?.auto ?? {}),
        pins: { ...(s.ai?.auto?.pins ?? {}) },
        excluded: [...(s.ai?.auto?.excluded ?? [])]
      }
    },
    savedKeys: {},
    webhook: { ...DEFAULT_SETTINGS.webhook, ...(s.webhook ?? {}) },
    mcp: { ...DEFAULT_SETTINGS.mcp, ...(s.mcp ?? {}) },
    silent,
    signing,
    hands: { ...DEFAULT_SETTINGS.hands, hotkey: taken ? '' : first.hands, ...(s.hands ?? {}) },
    vocabulary: s.vocabulary ?? [],
    replacements: s.replacements ?? []
  }
}
