import type { Draft } from '../state/store'
import type { Sample } from '../data/types'

/** A sample is only worth creating once it says something. */
export function sampleHasContent(draft: Draft): boolean {
  return (
    draft.tokens.length > 0 || draft.meaning.trim() !== '' || draft.notes.trim() !== ''
  )
}

/**
 * Meaning only, as decided: an undeciphered sample falls back to its notes, then to
 * its number. There is no separate title field.
 */
export function sampleLabel(sample: Sample): string {
  const meaning = sample.meaning?.trim()
  if (meaning) return meaning
  const notes = sample.notes?.trim()
  if (notes) return notes.split('\n')[0]
  return `Sample #${String(sample.number).padStart(2, '0')}`
}
