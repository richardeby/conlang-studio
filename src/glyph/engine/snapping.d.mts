// Types for snapping.mjs (Glyph Pad's engine, unchanged). Only what ConLang uses.
import type { Stroke } from '../types.ts'

/** The curves' true extent: anchors and the extremes of every curve (no line width). */
export function trueExtent(stroke: Stroke, source?: unknown): { minX: number; minY: number; maxX: number; maxY: number } | null
