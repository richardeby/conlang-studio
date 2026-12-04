import { Drawing } from './engine/drawing.mjs'
import { normalizeState, validateState } from './engine/library.mjs'
import type { GlyphPadState, VectorGlyph } from './types.ts'
import { compactGlyph, isBlank } from './vector.ts'

export interface GlyphPadImport {
  glyphs: { name?: string; vector: VectorGlyph }[]
  /** Glyphs deleted in Glyph Pad (still restorable there). They are left out. */
  deleted: number
  /** Glyphs with nothing drawn. They are left out. */
  empty: number
}

/** True for Glyph Pad's "Export JSON backup" file, whatever its version. */
export function isGlyphPadBackup(data: unknown): boolean {
  return !!data && typeof data === 'object' && (data as { format?: unknown }).format === 'glyph-pad'
}

function cleanName(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined
  const single = name.replace(/\s+/g, ' ').trim()
  if (!single || single === 'Untitled glyph') return undefined
  return Array.from(single).slice(0, 120).join('')
}

/**
 * Reads a Glyph Pad backup the way Glyph Pad does: every glyph is checked before
 * anything is used, so a damaged file adds nothing. Oldest change first, so the
 * new glyph numbers follow roughly the order they were drawn in.
 */
export function readGlyphPadBackup(data: unknown): GlyphPadImport {
  if (!isGlyphPadBackup(data)) throw new Error('That file is not a Glyph Pad backup.')
  const backup = data as { version?: unknown; glyphs?: unknown }
  if (backup.version !== 1 || !Array.isArray(backup.glyphs)) {
    throw new Error('This Glyph Pad backup is a version this studio cannot read, so nothing was added.')
  }
  let states: GlyphPadState[]
  try {
    states = backup.glyphs.map((state) => normalizeState(validateState(state)))
  } catch (error) {
    throw new Error(`One glyph in that backup is damaged (${(error as Error).message}), so nothing was added.`)
  }
  let deleted = 0
  let empty = 0
  const glyphs: GlyphPadImport['glyphs'] = []
  const live = states
    .filter((state) => {
      if (state.deletedAt == null) return true
      deleted += 1
      return false
    })
    .sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
  for (const state of live) {
    // Glyph Pad turns a stroke that was still being drawn into a real stroke when it reopens.
    const drawing = new Drawing(state as never)
    drawing.commit()
    const vector = compactGlyph(drawing.glyph)
    if (isBlank(vector)) {
      empty += 1
      continue
    }
    glyphs.push({ name: cleanName(state.glyph.name), vector })
  }
  return { glyphs, deleted, empty }
}
