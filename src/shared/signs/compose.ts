// Builds the typed text from the signs and fingerspelled letters as they are recognised.
import type { CleanupMode, HistoryEntry } from '../types'
import type { Sign } from './types'

/** A spelled word as it is typed: a capital first letter and the rest lower case. */
function spelled(letters: string): string {
  return letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase()
}

export class Composer {
  private parts: string[] = []
  private word = '' // the letters of the word being spelled

  add(sign: Pick<Sign, 'text' | 'kind'>): void {
    if (sign.kind === 'letter') {
      this.word += sign.text
      return
    }
    this.endWord()
    this.parts.push(sign.text)
  }

  /** Finishes the word being spelled, so the next letter starts a new one. */
  endWord(): void {
    if (!this.word) return
    this.parts.push(spelled(this.word))
    this.word = ''
  }

  /** Everything so far, including a word still being spelled. */
  text(): string {
    return (this.word ? [...this.parts, spelled(this.word)] : this.parts).join(' ')
  }

  get spelling(): boolean {
    return this.word !== ''
  }
}

/** The History entry for something signed: `text` is what was recognised, `cleaned` what gets typed. */
export function signedEntry(
  text: string,
  cleaned: string,
  o: { id: string; createdAt: number; durationMs: number; processingMs: number; language: string; cleanup: CleanupMode; pasted: boolean }
): HistoryEntry {
  return { ...o, rawText: text, text: cleaned, engine: 'sign', model: 'my-signs' }
}
