// Types for brush.mjs (Glyph Pad's engine, unchanged). Only what ConLang uses.
import type { BrushWidth, GPoint, Stroke } from '../types.ts'

export const presets: readonly string[]
/** The stroke's ribbon: `samples` are its centre line with the width at each sample. */
export function outlineStroke(
  stroke: Stroke,
  width?: Partial<BrushWidth>,
): { outline: GPoint[]; samples: (GPoint & { width: number })[]; closed: boolean }
