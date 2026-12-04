import type { Entry } from '../data/types'

/**
 * The Library's four tabs. The Alphabet, Numbers and Punctuation hold single symbols; the
 * Dictionary holds words and phrases built from them. A word is an ordinary symbol with
 * `dictionary: true`, a number or a mark one with `library` set, so sync, export, history and the
 * drawing editor work on all of them unchanged.
 */

export type Section = 'alphabet' | 'numbers' | 'punctuation' | 'dictionary'
/** The tabs of single symbols: what typing spells with. */
export type SymbolSection = Exclude<Section, 'dictionary'>

export const SECTIONS: { id: Section; label: string }[] = [
  { id: 'alphabet', label: 'Alphabet' },
  { id: 'numbers', label: 'Numbers' },
  { id: 'punctuation', label: 'Punctuation' },
  { id: 'dictionary', label: 'Dictionary' },
]

export const sectionLabel = (section: Section): string => SECTIONS.find((item) => item.id === section)?.label ?? 'Alphabet'

export const isSection = (value: unknown): value is Section => SECTIONS.some((item) => item.id === value)

export const isWord = (entry: Entry): boolean => entry.dictionary === true

export function sectionOf(entry: Entry): Section {
  if (isWord(entry)) return 'dictionary'
  if (entry.library === 'numbers' || entry.library === 'punctuation') return entry.library
  return 'alphabet'
}

/** The value a number stands for, read from its "Typed as" (5, 10, 100…). */
export function numberValue(entry: Entry): number | null {
  for (const key of entry.keys ?? []) {
    const trimmed = key.trim()
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed)
  }
  return null
}

/** Counting order: 0, 1, 2 … 10. Numbers not given a value yet come last, oldest first. */
export function byCount(a: Entry, b: Entry): number {
  const x = numberValue(a)
  const y = numberValue(b)
  if (x !== null && y !== null && x !== y) return x - y
  if (x !== null && y === null) return -1
  if (x === null && y !== null) return 1
  return a.glyphNumber - b.glyphNumber
}

/** One tab's symbols, in the order the tab lists them (numbers in counting order). */
export function inSection(entries: Entry[], section: Section): Entry[] {
  const list = entries.filter((entry) => sectionOf(entry) === section)
  return section === 'numbers' ? list.sort(byCount) : list
}

/** The letters: the Alphabet tab only. */
export const alphabetOf = (entries: Entry[]): Entry[] => inSection(entries, 'alphabet')

export const numbersOf = (entries: Entry[]): Entry[] => inSection(entries, 'numbers')

export const punctuationOf = (entries: Entry[]): Entry[] => inSection(entries, 'punctuation')

export const dictionaryOf = (entries: Entry[]): Entry[] => entries.filter(isWord)

/** Every single symbol (letters, numbers and punctuation): typing spells with all of them. */
export const symbolsOf = (entries: Entry[]): Entry[] => entries.filter((entry) => !isWord(entry))

export const pad = (n: number): string => String(n).padStart(3, '0')

const LABEL: Record<Section, string> = { alphabet: 'Glyph', numbers: 'Number', punctuation: 'Mark', dictionary: 'Word' }

/** "Glyph #001", "Number #049", "Mark #050", "Word #036". */
export const entryLabel = (entry: Entry): string => `${LABEL[sectionOf(entry)]} #${pad(entry.glyphNumber)}`

const NOUN: Record<Section, string> = { alphabet: 'symbol', numbers: 'number', punctuation: 'mark', dictionary: 'word' }

/** What one entry of a tab is called in sentences: "symbol", "number", "mark", "word". */
export const sectionNoun = (section: Section): string => NOUN[section]

/** What a word or letter is called on a chip: its name or meaning, else its number. */
export const shortName = (entry: Entry): string => entry.name || entry.meaning || `#${pad(entry.glyphNumber)}`

/** Whether an entry has curves, so its strokes can be copied into a new word. */
export const hasCurves = (entry: Entry): boolean =>
  entry.visual.kind === 'stroke' && Boolean(entry.visual.vector?.strokes?.length)
