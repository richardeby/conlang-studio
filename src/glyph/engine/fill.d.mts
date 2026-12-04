// Types for fill.mjs (Glyph Pad's engine, unchanged).
import type { Stroke } from '../types.ts'

export function isFillable(stroke: Stroke | undefined | null): boolean
export function fillPath(stroke: Stroke): string
