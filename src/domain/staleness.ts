import type { Entry, Sample, SampleToken } from '../data/types'

/**
 * Token indexes whose glyph has changed since the sample was written, or whose glyph
 * no longer exists. A changed glyph is reported, never quietly re-embedded.
 */
export function staleTokenIndexes(
  tokens: SampleToken[],
  byId: Map<string, Entry>,
): number[] {
  const stale: number[] = []
  tokens.forEach((token, index) => {
    if (token.kind !== 'entry') return
    const entry = byId.get(token.entryId)
    if (!entry || entry.revision > token.revision) stale.push(index)
  })
  return stale
}

export function staleSampleCount(sample: Sample, byId: Map<string, Entry>): number {
  return staleTokenIndexes(sample.tokens, byId).length
}

/** Tokens that count as written glyphs; word breaks are spacing, not symbols. */
export function glyphCount(tokens: SampleToken[]): number {
  return tokens.filter((token) => token.kind !== 'break').length
}
