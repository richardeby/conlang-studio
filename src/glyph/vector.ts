import { validateState } from './engine/library.mjs'
import type { EngineGlyph, Stroke, VectorGlyph } from './types.ts'

/** The studio's ink colour, and the colour every new drawing starts with. */
export const DEFAULT_COLOUR = '#f1f1f5'

const COLOUR = /^#[0-9a-f]{6}$/i

/** Two decimals of a 512-unit square is far below a pixel, and it keeps records small. */
function round(value: number): number {
  const rounded = Math.round(value * 100) / 100
  return rounded === 0 ? 0 : rounded
}

function roundDeep<T>(value: T): T {
  if (typeof value === 'number') return (Number.isFinite(value) ? round(value) : value) as T
  if (Array.isArray(value)) return value.map((item) => roundDeep(item)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = roundDeep(item)
    }
    return out as T
  }
  return value
}

function compactStroke(stroke: Stroke): Stroke {
  // `source` is the raw capture. Nothing draws or edits from it, and it doubles the size.
  const { source: _source, ...rest } = stroke
  return roundDeep(rest)
}

/**
 * What a symbol stores: the colour and the curves, rounded, without Glyph Pad's
 * id, name or raw capture. The picture is always made from this exact copy, so
 * re-saving an unchanged drawing gives the same picture.
 */
export function compactGlyph(glyph: EngineGlyph | VectorGlyph): VectorGlyph {
  const colour = typeof glyph.colour === 'string' && COLOUR.test(glyph.colour) ? glyph.colour.toLowerCase() : DEFAULT_COLOUR
  return { colour, strokes: (glyph.strokes ?? []).map(compactStroke) }
}

/** Checks curves with Glyph Pad's own validator. Anything it would refuse comes back null. */
export function readVector(value: unknown): VectorGlyph | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<VectorGlyph>
  if (!Array.isArray(candidate.strokes)) return null
  try {
    validateState({
      glyph: { id: 'vector', name: '', colour: candidate.colour, strokes: candidate.strokes },
      past: [],
      future: [],
      updatedAt: 0,
      draft: null,
    })
    return compactGlyph(candidate as VectorGlyph)
  } catch {
    return null
  }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    )
  }
  return value
}

/** Same text for the same drawing, whatever order its fields were written in. */
export function vectorKey(glyph: EngineGlyph | VectorGlyph): string {
  return JSON.stringify(canonical(compactGlyph(glyph)))
}

export function isBlank(glyph: EngineGlyph | VectorGlyph): boolean {
  return !glyph.strokes?.length
}

/** The engine's working copy of a stored drawing. */
export function toEngineGlyph(vector: VectorGlyph | undefined): EngineGlyph {
  const copy = vector ? (structuredClone(vector) as VectorGlyph) : { colour: DEFAULT_COLOUR, strokes: [] }
  return { id: 'current', colour: copy.colour, strokes: copy.strokes }
}
