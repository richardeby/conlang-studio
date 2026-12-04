/**
 * The shapes Glyph Pad's engine works with (src/glyph/engine, copied unchanged from
 * Apps\Sandbox\glyph-pad). Coordinates are in a 512 x 512 glyph square.
 */

export interface GPoint {
  x: number
  y: number
  /** Pointer timestamp in ms; the Brush preset reads drawing speed from it. */
  time?: number
  /** Per-point width multiplier set in Edit. */
  widthFactor?: number
}

export interface LineSegment {
  type: 'line'
  start: GPoint
  end: GPoint
}

export interface CubicSegment {
  type: 'cubic'
  start: GPoint
  end: GPoint
  c1: GPoint
  c2: GPoint
}

export type Segment = LineSegment | CubicSegment

export type BrushPreset = 'Even' | 'Taper' | 'Taper start' | 'Taper end' | 'Brush'
export type BrushCap = 'round' | 'flat'
export type Smoothing = 'Loose' | 'Normal' | 'Tight'

export interface BrushWidth {
  baseWidth: number
  preset: BrushPreset
  cap: BrushCap
  pointFactors?: number[]
}

export interface Stroke {
  id?: string
  /** The captured points (deduplicated); width controls and Brush speed come from them. */
  points: GPoint[]
  /** Raw capture. Glyph Pad keeps it; ConLang drops it when saving (nothing reads it). */
  source?: GPoint[]
  segments: Segment[]
  closed: boolean
  corners: number[]
  width: BrushWidth
  /** Editable anchors, present once a stroke has been edited. */
  knots?: GPoint[]
  /** Closed strokes only. */
  fill?: boolean
  /**
   * Strokes merged into one piece share this id (ConLang): the Select tool picks them together
   * until the piece is split. Glyph Pad's engine carries it along without reading it.
   */
  piece?: string
  /**
   * While a drawing is open only: which "Add letters" this stroke came in with, so saving can tell
   * which added letters are still in the drawing ("Made from"). Removed before the drawing is stored.
   */
  added?: string
}

/** A drawn symbol's curves: what "Edit drawing" reopens. */
export interface VectorGlyph {
  /** #rrggbb, the whole glyph's colour. */
  colour: string
  strokes: Stroke[]
}

/** Glyph Pad's own glyph record (id and name live on it there). */
export interface EngineGlyph {
  id?: string
  name?: string
  colour?: string
  strokes: Stroke[]
}

export type Tool = 'draw' | 'line' | 'shapes' | 'select' | 'edit' | 'erase'
export type ShapeKind = 'circle' | 'square' | 'rectangle' | 'triangle'

export interface View {
  x: number
  y: number
  scale: number
}

export interface Guides {
  centre?: boolean
  grid?: boolean
  safe?: boolean
}

/** One saved Glyph Pad glyph inside its JSON backup. */
export interface GlyphPadState {
  glyph: EngineGlyph
  past: EngineGlyph[]
  future: EngineGlyph[]
  draft: unknown
  updatedAt: number
  deletedAt?: number | null
}
