import type { Entry } from '../data/types'

export type TokenStatus = 'mapped' | 'ambiguous' | 'unmapped'

export interface Token {
  text: string
  status: TokenStatus
  entryIds: string[]
  /** A whole word typed as a dictionary word's "Typed as". */
  word?: boolean
}

const SEPARATORS = new Set([' ', '\t', '\n', '\r', '|'])

/**
 * The transliteration table is derived from entries, never stored separately.
 * A key may legitimately belong to two entries; that is reported, not resolved.
 */
export function buildKeyTable(entries: Entry[]): Map<string, string[]> {
  const table = new Map<string, string[]>()
  for (const entry of entries) {
    if (entry.deletedAt) continue
    for (const raw of entry.keys ?? []) {
      const key = raw.trim().toLowerCase()
      if (!key) continue
      const ids = table.get(key) ?? []
      if (!ids.includes(entry.id)) ids.push(entry.id)
      table.set(key, ids)
    }
  }
  return table
}

export interface DuplicateKey {
  key: string
  entries: Entry[]
}

/** Keys claimed by more than one live entry in the same project. */
export function findDuplicateKeys(entries: Entry[]): DuplicateKey[] {
  const byKey = new Map<string, Entry[]>()
  for (const entry of entries) {
    if (entry.deletedAt) continue
    for (const raw of entry.keys ?? []) {
      const key = raw.trim().toLowerCase()
      if (!key) continue
      const list = byKey.get(key) ?? []
      if (!list.some((existing) => existing.id === entry.id)) list.push(entry)
      byKey.set(key, list)
    }
  }
  return [...byKey.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([key, list]) => ({ key, entries: list }))
}

/**
 * Contract (see docs/spec.md):
 *  1. longest match wins, so "sh" beats "s"
 *  2. space or "|" always ends a token
 *  3. a key claimed twice is ambiguous, never first-wins
 *  4. unmatched input is surfaced as unmapped, never guessed
 */
export function tokenize(input: string, table: Map<string, string[]>): Token[] {
  const tokens: Token[] = []
  let longest = 0
  for (const key of table.keys()) longest = Math.max(longest, key.length)
  if (longest === 0) {
    return input.trim() ? [{ text: input.trim(), status: 'unmapped', entryIds: [] }] : []
  }

  let cursor = 0
  while (cursor < input.length) {
    const char = input[cursor]
    if (SEPARATORS.has(char)) {
      cursor += 1
      continue
    }

    let matched = ''
    for (let length = Math.min(longest, input.length - cursor); length >= 1; length -= 1) {
      const candidate = input.slice(cursor, cursor + length)
      if ([...candidate].some((c) => SEPARATORS.has(c))) continue
      if (table.has(candidate.toLowerCase())) {
        matched = candidate
        break
      }
    }

    if (matched) {
      const entryIds = table.get(matched.toLowerCase()) ?? []
      tokens.push({
        text: matched,
        status: entryIds.length > 1 ? 'ambiguous' : 'mapped',
        entryIds,
      })
      cursor += matched.length
      continue
    }

    const previous = tokens[tokens.length - 1]
    if (previous && previous.status === 'unmapped') previous.text += char
    else tokens.push({ text: char, status: 'unmapped', entryIds: [] })
    cursor += 1
  }

  return tokens
}

/** Punctuation and symbol characters: what can be typed against the start or end of a word. */
const STUCK = /^[\p{P}\p{S}]$/u

/**
 * Splits off punctuation typed against a word: "“Today.”" is lead "“", core "Today", trail ".”".
 * Letters and digits are never split off.
 */
export function peel(part: string): { lead: string; core: string; trail: string } {
  const chars = Array.from(part)
  let start = 0
  while (start < chars.length && STUCK.test(chars[start])) start += 1
  let end = chars.length
  while (end > start && STUCK.test(chars[end - 1])) end -= 1
  return { lead: chars.slice(0, start).join(''), core: chars.slice(start, end).join(''), trail: chars.slice(end).join('') }
}

const wordToken = (text: string, ids: string[]): Token => ({
  text,
  status: ids.length > 1 ? 'ambiguous' : 'mapped',
  entryIds: ids,
  word: true,
})

/**
 * Typing with a dictionary: each whole word that matches a dictionary word's "Typed as" (capitals
 * ignored) becomes that word; any other word is spelled with the letters as before. Whole words
 * only: "there" stays letters even when "the" is a word.
 *
 * Punctuation typed against a word (2026-11-22) does not hide it: "Today." is the word Today, then
 * the full stop, spelled like any letter. A word typed with its punctuation ("don't") is still
 * matched whole first.
 */
export function tokenizeWords(
  input: string,
  letters: Map<string, string[]>,
  words: Map<string, string[]>,
): Token[] {
  if (!words.size) return tokenize(input, letters)
  const tokens: Token[] = []
  for (const part of input.split(/[\s|]+/)) {
    if (!part) continue
    const whole = words.get(part.toLowerCase())
    if (whole?.length) {
      tokens.push(wordToken(part, whole))
      continue
    }
    const { lead, core, trail } = peel(part)
    const ids = core && core !== part ? words.get(core.toLowerCase()) : undefined
    if (ids?.length) tokens.push(...tokenize(lead, letters), wordToken(core, ids), ...tokenize(trail, letters))
    else tokens.push(...tokenize(part, letters))
  }
  return tokens
}
