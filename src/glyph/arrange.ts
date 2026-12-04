import { outlineStroke } from './engine/brush.mjs'
import { editStroke } from './engine/edit.mjs'
import { trueExtent } from './engine/snapping.mjs'
import type { GPoint, Stroke } from './types.ts'

/**
 * Working on several strokes at once (the Select tool): pick by tapping and by
 * dragging a box; merged strokes stay together as a "piece"; move, resize, rotate, flip, copy,
 * delete and line width for everything picked. Every function returns a new stroke list, so each
 * use is one undo step in the engine.
 *
 * `picked` is a list of indexes into the stroke list.
 */

export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** The picked strokes' box, from their curves (line width not included). */
export function boundsOf(strokes: Stroke[], picked: number[]): Box | null {
  let box: Box | null = null
  for (const index of picked) {
    const stroke = strokes[index]
    if (!stroke) continue
    const extent = trueExtent(stroke)
    if (!extent) continue
    box = box
      ? { x0: Math.min(box.x0, extent.minX), y0: Math.min(box.y0, extent.minY), x1: Math.max(box.x1, extent.maxX), y1: Math.max(box.y1, extent.maxY) }
      : { x0: extent.minX, y0: extent.minY, x1: extent.maxX, y1: extent.maxY }
  }
  return box
}

export const centreOf = (box: Box): GPoint => ({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 })

/** The topmost stroke under a point (within `radius` of its line), or null. */
export function strokeAt(strokes: Stroke[], point: GPoint, radius: number): number | null {
  for (let i = strokes.length - 1; i >= 0; i--) {
    const stroke = strokes[i]
    const { samples } = outlineStroke(stroke, stroke.width)
    if (samples.some((p) => Math.hypot(point.x - p.x, point.y - p.y) <= radius + p.width / 2)) return i
  }
  return null
}

/** Strokes with any part of their line inside the box. */
export function strokesIn(strokes: Stroke[], box: Box): number[] {
  const x0 = Math.min(box.x0, box.x1)
  const x1 = Math.max(box.x0, box.x1)
  const y0 = Math.min(box.y0, box.y1)
  const y1 = Math.max(box.y0, box.y1)
  const out: number[] = []
  strokes.forEach((stroke, index) => {
    const { samples } = outlineStroke(stroke, stroke.width)
    if (samples.some((p) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1)) out.push(index)
  })
  return out
}

export const pieceOf = (stroke: Stroke | undefined): string | undefined =>
  typeof stroke?.piece === 'string' && stroke.piece ? stroke.piece : undefined

/** The indexes plus every stroke that shares a piece with one of them, in stroke order. */
export function withMates(strokes: Stroke[], indexes: number[]): number[] {
  const pieces = new Set(indexes.map((index) => pieceOf(strokes[index])).filter((piece): piece is string => !!piece))
  const out = new Set(indexes.filter((index) => strokes[index]))
  strokes.forEach((stroke, index) => {
    const piece = pieceOf(stroke)
    if (piece && pieces.has(piece)) out.add(index)
  })
  return [...out].sort((a, b) => a - b)
}

/** Whether the picked strokes are exactly one whole piece. */
export function isWholePiece(strokes: Stroke[], picked: number[]): boolean {
  if (!picked.length) return false
  const piece = pieceOf(strokes[picked[0]])
  if (!piece || !picked.every((index) => pieceOf(strokes[index]) === piece)) return false
  return strokes.filter((stroke) => pieceOf(stroke) === piece).length === picked.length
}

export interface Move {
  dx?: number
  dy?: number
  scale?: number
  angle?: number
}

/** Move, resize and rotate the picked strokes together, around the centre of their box. */
export function transformPicked(strokes: Stroke[], picked: number[], move: Move): Stroke[] {
  const box = boundsOf(strokes, picked)
  if (!box) return strokes
  const center = centreOf(box)
  const set = new Set(picked)
  return strokes.map((stroke, index) => (set.has(index) ? editStroke(stroke, 'transform', { ...move, center }) : stroke))
}

/** Mirror the picked strokes left-right ('h') or up-down ('v') across the centre of their box. */
export function flipPicked(strokes: Stroke[], picked: number[], axis: 'h' | 'v'): Stroke[] {
  const box = boundsOf(strokes, picked)
  if (!box) return strokes
  const c = centreOf(box)
  const mirror = <P extends GPoint>(p: P): P => (axis === 'h' ? { ...p, x: 2 * c.x - p.x } : { ...p, y: 2 * c.y - p.y })
  const set = new Set(picked)
  return strokes.map((stroke, index) => {
    if (!set.has(index)) return stroke
    const out = structuredClone(stroke)
    out.points = out.points.map(mirror)
    if (out.source) out.source = out.source.map(mirror)
    if (out.knots) out.knots = out.knots.map(mirror)
    out.segments = out.segments.map((segment) =>
      segment.type === 'cubic'
        ? { ...segment, start: mirror(segment.start), end: mirror(segment.end), c1: mirror(segment.c1), c2: mirror(segment.c2) }
        : { ...segment, start: mirror(segment.start), end: mirror(segment.end) },
    )
    return out
  })
}

/**
 * Copies of the picked strokes, added on top and nudged so they show. Copied pieces stay pieces,
 * as new pieces of their own. Returns the new list and the copies' indexes (the new pick).
 */
export function duplicatePicked(
  strokes: Stroke[],
  picked: number[],
  newPiece: () => string,
  nudge = 16,
): { strokes: Stroke[]; picked: number[] } {
  const renamed = new Map<string, string>()
  const copies = [...picked]
    .sort((a, b) => a - b)
    .filter((index) => strokes[index])
    .map((index) => {
      const copy = structuredClone(strokes[index])
      delete copy.id
      const piece = pieceOf(copy)
      if (piece) {
        if (!renamed.has(piece)) renamed.set(piece, newPiece())
        copy.piece = renamed.get(piece)
      }
      return copy
    })
  const all = [...strokes, ...copies]
  const added = copies.map((_, k) => strokes.length + k)
  return { strokes: nudge ? transformPicked(all, added, { dx: nudge, dy: nudge }) : all, picked: added }
}

export function deletePicked(strokes: Stroke[], picked: number[]): Stroke[] {
  const set = new Set(picked)
  return strokes.filter((_, index) => !set.has(index))
}

/** One line width for every picked stroke (1 to 64, as in Glyph Pad). */
export function widthPicked(strokes: Stroke[], picked: number[], value: number): Stroke[] {
  const set = new Set(picked)
  return strokes.map((stroke, index) => (set.has(index) ? editStroke(stroke, 'brush-width', { value }) : stroke))
}

/** Merge the picked strokes (and any pieces they belong to) into one piece. */
export function mergePicked(strokes: Stroke[], picked: number[], id: string): Stroke[] {
  const set = new Set(withMates(strokes, picked))
  return strokes.map((stroke, index) => (set.has(index) ? { ...stroke, piece: id } : stroke))
}

/** Split: the picked strokes stop being a piece. */
export function splitPicked(strokes: Stroke[], picked: number[]): Stroke[] {
  const set = new Set(picked)
  return strokes.map((stroke, index) => {
    if (!set.has(index) || !pieceOf(stroke)) return stroke
    const { piece: _piece, ...rest } = stroke
    return rest
  })
}
