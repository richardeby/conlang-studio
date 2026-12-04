// Types for edit.mjs (Glyph Pad's engine, unchanged).
import type { GPoint, Stroke } from '../types.ts'
import type { Drawing, TouchDrawing } from './drawing.mjs'

export type EditAction =
  | 'fill'
  | 'point'
  | 'handle'
  | 'segment'
  | 'add'
  | 'remove'
  | 'brush-width'
  | 'width'
  | 'transform'
  | 'duplicate'

export interface Selection {
  stroke: number | null
  point: number | null
  segment: number | null
  t: number | null
}

export interface Handle {
  kind: 'point' | 'handle'
  index: number
  handle?: 'c1' | 'c2'
  point: GPoint
  anchor?: GPoint
}

export function knots(stroke: Stroke): GPoint[]
export function canRemovePoint(stroke: Stroke, index: number | null): boolean
export function editStroke(stroke: Stroke, action: EditAction, args?: Record<string, unknown>): Stroke
export function nearestSegment(stroke: Stroke, p: GPoint): { index: number; t: number; distance: number } | null

export class Editor {
  constructor(input: TouchDrawing)
  input: TouchDrawing
  readonly model: Drawing
  selection: Selection
  drag: { before: import('../types.ts').EngineGlyph; moved: boolean } | null
  readonly stroke: Stroke | undefined
  clear(): void
  apply(action: EditAction, args?: Record<string, unknown>): boolean
  handles(): Handle[]
  cancel(): void
  finish(): void
}
