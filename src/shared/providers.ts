// Every AI service akouo can talk to, in one place. The UI, the settings and the main process all read this list.
import type { Settings } from './types'

export type AiProviderId =
  | 'apple'
  | 'local'
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'xai'
  | 'perplexity'
  | 'mistral'
  | 'deepseek'
  | 'groq'
  | 'openrouter'
  | 'sarvam'
  | 'maritaca'
  | 'cohere'
  | 'moonshot'
  | 'alibaba'
  | 'plamo'
  | 'custom'

export type ApiStyle = 'apple' | 'openai' | 'anthropic'

export interface AiProvider {
  id: AiProviderId
  name: string
  maker: string
  blurb: string
  api: ApiStyle
  baseUrl: string
  editableUrl: boolean // the user can change the server address
  needsKey: boolean
  keyUrl?: string // where to get an API key
  defaultModel: string
  suggestedModels: string[]
  onDevice: boolean // text never leaves the computer
}

export const AI_PROVIDERS: AiProvider[] = [
  {
    id: 'apple',
    name: 'Apple Intelligence',
    maker: 'Apple',
    blurb: 'Apple’s built-in on-device model. Free and private. Needs a Mac with Apple silicon, macOS 26 or later, and Apple Intelligence turned on.',
    api: 'apple',
    baseUrl: '',
    editableUrl: false,
    needsKey: false,
    defaultModel: 'system',
    suggestedModels: ['system'],
    onDevice: true
  },
  {
    id: 'local',
    name: 'Open-source models',
    maker: 'Ollama · LM Studio',
    blurb: 'Run Qwen, Llama, Gemma, Mistral, DeepSeek, Aya and others on your own computer with Ollama or LM Studio. Free and private.',
    api: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    editableUrl: true,
    needsKey: false,
    defaultModel: 'qwen3',
    suggestedModels: ['qwen3', 'deepseek-r1', 'mistral', 'llama3.2', 'gemma3', 'aya-expanse', 'command-r7b-arabic'],
    onDevice: true
  },
  {
    id: 'anthropic',
    name: 'Claude',
    maker: 'Anthropic',
    blurb: 'Claude models with your own Anthropic API key.',
    api: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-haiku-5-5',
    suggestedModels: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
    onDevice: false
  },
  {
    id: 'openai',
    name: 'ChatGPT',
    maker: 'OpenAI',
    blurb: 'OpenAI’s GPT models with your own OpenAI API key.',
    api: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-6-luna',
    suggestedModels: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'],
    onDevice: false
  },
  {
    id: 'gemini',
    name: 'Gemini',
    maker: 'Google',
    blurb: 'Google’s Gemini models with a Google AI Studio key.',
    api: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-flash-latest',
    suggestedModels: ['gemini-flash-latest', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'],
    onDevice: false
  },
  {
    id: 'xai',
    name: 'Grok',
    maker: 'xAI',
    blurb: 'Grok models with your own xAI API key.',
    api: 'openai',
    baseUrl: 'https://api.grok.com/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://console.x.ai',
    defaultModel: 'grok-4.7',
    suggestedModels: ['grok-4.7'],
    onDevice: false
  },
  {
    id: 'perplexity',
    name: 'Perplexity',
    maker: 'Perplexity',
    blurb: 'Perplexity’s Sonar models with your own Perplexity API key.',
    api: 'openai',
    baseUrl: 'https://api.perplexity.ai',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://www.perplexity.ai/account/api/keys',
    defaultModel: 'sonar',
    suggestedModels: ['sonar', 'sonar-pro'],
    onDevice: false
  },
  {
    id: 'mistral',
    name: 'Mistral',
    maker: 'Mistral AI',
    blurb: 'Mistral’s models with your own Mistral API key.',
    api: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://console.mistral.ai/api-keys',
    defaultModel: 'mistral-small-latest',
    suggestedModels: ['mistral-small-latest', 'mistral-large-latest'],
    onDevice: false
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    maker: 'DeepSeek',
    blurb: 'DeepSeek’s models with your own DeepSeek API key.',
    api: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://platform.deepseek.com/api_keys',
    defaultModel: 'deepseek-flash',
    suggestedModels: ['deepseek-flash', 'deepseek-v4-pro'],
    onDevice: false
  },
  {
    id: 'groq',
    name: 'Groq',
    maker: 'Groq',
    blurb: 'Very fast hosted open-source models (gpt-oss, Qwen and more). Has a free tier.',
    api: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://console.groq.com/keys',
    defaultModel: 'openai/gpt-oss-120b',
    suggestedModels: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
    onDevice: false
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    maker: 'OpenRouter',
    blurb: 'One key for hundreds of models from many makers.',
    api: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://openrouter.ai/keys',
    defaultModel: 'anthropic/claude-haiku-5-5',
    suggestedModels: ['anthropic/claude-haiku-5-5', 'openai/gpt-6-luna', 'google/gemini-flash-latest'],
    onDevice: false
  },
  {
    id: 'sarvam',
    name: 'Sarvam',
    maker: 'Sarvam AI',
    blurb: 'Models built for India’s languages, with your own Sarvam API key.',
    api: 'openai',
    baseUrl: 'https://api.sarvam.ai/v2',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://indus.sarvam.ai/key-management',
    defaultModel: 'sarvam-105b-conversations',
    suggestedModels: ['sarvam-105b-conversations', 'sarvam-105b'],
    onDevice: false
  },
  {
    id: 'maritaca',
    name: 'Maritaca',
    maker: 'Maritaca AI',
    blurb: 'Models built for Brazilian Portuguese, with your own Maritaca API key.',
    api: 'openai',
    baseUrl: 'https://chat.maritaca.ai/api',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://plataforma.maritaca.ai/chaves-de-api',
    defaultModel: 'S5-nano',
    suggestedModels: ['S5-nano', 'S5.1', 'S5'],
    onDevice: false
  },
  {
    id: 'cohere',
    name: 'Cohere',
    maker: 'Cohere',
    blurb: 'Cohere’s Command models, strong in Arabic and French, with your own Cohere API key.',
    api: 'openai',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://dashboard.cohere.com/api-keys',
    defaultModel: 'command-a-plus-05-2026',
    suggestedModels: ['command-a-plus-05-2026', 'command-a-03-2025', 'command-r7b-12-2024'],
    onDevice: false
  },
  {
    id: 'moonshot',
    name: 'Kimi',
    maker: 'Moonshot AI',
    blurb: 'Kimi models with your own Moonshot API key. Needs a paid balance.',
    api: 'openai',
    baseUrl: 'https://api.moonshot.ai/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://platform.kimi.ai/console/api-keys',
    defaultModel: 'kimi-k3.2-flash',
    suggestedModels: ['kimi-k3.2-flash', 'kimi-k3.1-pro'],
    onDevice: false
  },
  {
    id: 'alibaba',
    name: 'Qwen (Alibaba Cloud)',
    maker: 'Alibaba',
    blurb: 'Qwen models with your own Alibaba Cloud key. A key only works in the region it was made in: the address here is Singapore.',
    api: 'openai',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    editableUrl: true,
    needsKey: true,
    keyUrl: 'https://modelstudio.console.alibabacloud.com/ap-southeast-1/settings/api-key',
    defaultModel: 'qwen3.8-flash',
    suggestedModels: ['qwen3.8-flash', 'qwen3.7-plus', 'qwen4-max'],
    onDevice: false
  },
  {
    id: 'plamo',
    name: 'PLaMo',
    maker: 'Preferred Networks',
    blurb: 'Models built for Japanese, with your own PLaMo API key.',
    api: 'openai',
    baseUrl: 'https://api.platform.preferredai.jp/v1',
    editableUrl: false,
    needsKey: true,
    keyUrl: 'https://console.platform.preferredai.jp/profile',
    defaultModel: 'plamo-3.1-prime',
    suggestedModels: ['plamo-3.1-prime'],
    onDevice: false
  },
  {
    id: 'custom',
    name: 'Custom server',
    maker: 'Any OpenAI-compatible server',
    blurb: 'Any server that speaks the OpenAI chat format, on your network or in the cloud.',
    api: 'openai',
    baseUrl: 'http://localhost:8000/v1',
    editableUrl: true,
    needsKey: false,
    defaultModel: '',
    suggestedModels: [],
    onDevice: false
  }
]

export function aiProvider(id: string): AiProvider {
  return AI_PROVIDERS.find((p) => p.id === id) ?? AI_PROVIDERS[1]
}

// The address a service is called at: the person's own, where it can be changed.
export function urlFor(settings: Settings, p: AiProvider): string {
  return (p.editableUrl && settings.ai.baseUrls[p.id]) || p.baseUrl
}

// Speech-to-text services for people who don't want to run the model on their computer.
export type SttProviderId = 'openai' | 'groq' | 'custom'

export interface SttProvider {
  id: SttProviderId
  name: string
  baseUrl: string
  editableUrl: boolean
  needsKey: boolean
  keyUrl?: string
  defaultModel: string
}

export const STT_PROVIDERS: SttProvider[] = [
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', editableUrl: false, needsKey: true, keyUrl: 'https://platform.openai.com/api-keys', defaultModel: 'gpt-transcribe' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', editableUrl: false, needsKey: true, keyUrl: 'https://console.groq.com/keys', defaultModel: 'whisper-large-v3-turbo' },
  { id: 'custom', name: 'Custom / local server', baseUrl: 'http://localhost:8000/v1', editableUrl: true, needsKey: false, defaultModel: 'whisper-1' }
]

export function sttProvider(id: string): SttProvider {
  return STT_PROVIDERS.find((p) => p.id === id) ?? STT_PROVIDERS[0]
}

// One-click picks for open-source models run with Ollama (names are Ollama model names).
export const OPEN_MODELS: { id: string; name: string; maker: string; logo?: 'qwen' | 'deepseek' | 'mistral' }[] = [
  { id: 'qwen3', name: 'Qwen', maker: 'Alibaba', logo: 'qwen' },
  { id: 'deepseek-r1', name: 'DeepSeek', maker: 'DeepSeek', logo: 'deepseek' },
  { id: 'mistral', name: 'Mistral', maker: 'Mistral AI', logo: 'mistral' },
  { id: 'llama3.2', name: 'Llama', maker: 'Meta' },
  { id: 'gemma3', name: 'Gemma', maker: 'Google' },
  { id: 'aya-expanse', name: 'Aya Expanse', maker: 'Cohere' },
  { id: 'command-r7b-arabic', name: 'Command R7B Arabic', maker: 'Cohere' }
]
