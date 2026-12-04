// Types for geometry.mjs (Glyph Pad's engine, unchanged). Only what ConLang uses.
import type { GPoint, Segment } from '../types.ts'

export function evaluate(segment: Segment, t: number): GPoint
/** Points along a segment, at most `spacing` apart (default 0.5). */
export function sampleSegment(segment: Segment, spacing?: number): GPoint[]
