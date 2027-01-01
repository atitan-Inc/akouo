// The app's interface strings, for messages written in the main process.
import { en, type StringKey } from '../renderer/src/i18n/en'
import * as others from '../renderer/src/i18n/others'

export function say(lang: string, key: StringKey, vars: Record<string, string> = {}): string {
  const table = (others as Record<string, Partial<Record<StringKey, string>>>)[lang.split('-')[0]]
  let text: string = table?.[key] ?? en[key]
  for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, () => value)
  return text
}
