// Types for drawing.mjs (Glyph Pad's engine, unchanged). Only what ConLang uses.
import type { BrushWidth, EngineGlyph, GPoint, ShapeKind, Smoothing, Stroke, Tool, View } from '../types.ts'
import type { Editor } from './edit.mjs'

export interface Draft {
  points: GPoint[]
  tool: 'draw' | 'line'
  smoothing: Smoothing
  width: BrushWidth
}

export interface DrawingState {
  glyph?: EngineGlyph
  past?: EngineGlyph[]
  future?: EngineGlyph[]
  draft?: Draft | null
}

export function rawStroke(points: GPoint[], width: BrushWidth): Stroke
export function finishStroke(draft: Draft): Stroke

export class Drawing {
  constructor(state?: DrawingState)
  glyph: EngineGlyph
  past: EngineGlyph[]
  future: EngineGlyph[]
  draft: Draft | null
  snapshot(): Required<DrawingState>
  /** Applies fn to a copy; records one undo step when anything changed. */
  change(fn: (glyph: EngineGlyph) => void): boolean
  commit(): void
  undo(): boolean
  redo(): boolean
  erase(point: GPoint, radius: number): boolean
}

export interface PointerPoint {
  x: number
  y: number
  time?: number
}

export type ShapeFactory = (x1: number, y1: number, x2: number, y2: number, keepEven: boolean) => Stroke | null

export interface SnapAxis {
  target: number
}

export class TouchDrawing {
  constructor(model: Drawing, hooks?: { changed?: () => void; paint?: () => void })
  model: Drawing
  changed: () => void
  paint: () => void
  pointers: Map<number, PointerPoint>
  gesture: boolean
  view: View
  tool: Tool
  smoothing: Smoothing
  width: BrushWidth
  shape: ShapeKind
  keepEven: boolean
  shapeDrag: unknown
  shapePreview: Stroke | null
  shapeFactory: Record<ShapeKind, ShapeFactory>
  snap: boolean
  activeSnap: { x?: SnapAxis | null; y?: SnapAxis | null }
  editor: Editor
  cancelShape(): void
  map(p: PointerPoint, size: number): GPoint
  clearSnap(): void
  setSnap(value: boolean): void
  down(id: number, p: PointerPoint, size: number): void
  move(id: number, p: PointerPoint, size: number): void
  up(id: number, p: PointerPoint, size: number, cancel?: boolean): void
}
