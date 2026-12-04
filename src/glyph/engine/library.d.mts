// Types for library.mjs (Glyph Pad's engine, unchanged). Only what ConLang uses.
import type { GlyphPadState } from '../types.ts'

/** Throws on anything Glyph Pad itself would refuse to import. */
export function validateState(state: unknown): GlyphPadState
export function normalizeState(state: GlyphPadState): GlyphPadState
export function activeStates(states: GlyphPadState[]): GlyphPadState[]
