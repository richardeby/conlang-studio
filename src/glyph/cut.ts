import { editStroke, knots as knotsOf } from './engine/edit.mjs'
import { evaluate, sampleSegment } from './engine/geometry.mjs'
import type { GPoint, Segment, Stroke } from './types.ts'

/**
 * Break: cut a stroke at two spots and remove what lies between them, leaving the new ends
 * selectable and editable. The cut spots become real points (knots), so the new ends can be
 * dragged in Edit.
 * A broken closed shape becomes one open stroke; a broken open stroke becomes up to two strokes.
 */

/** A place on a stroke: segment `index`, parameter `t` (0 to 1) along it. */
export interface Spot {
  index: number
  t: number
}

const distance = (a: GPoint, b: GPoint) => Math.hypot(a.x - b.x, a.y - b.y)

/** Spots in stroke order. */
const before = (a: Spot, b: Spot) => a.index < b.index || (a.index === b.index && a.t < b.t)

/** Length of a run of segments. */
function lengthOf(segments: Segment[]): number {
  let total = 0
  for (const segment of segments) {
    const points = sampleSegment(segment, 1)
    for (let i = 1; i < points.length; i++) total += distance(points[i - 1], points[i])
  }
  return total
}

/** Put a knot at a spot (or use the knot already there). Returns the stroke and that knot's index. */
function knotAt(stroke: Stroke, spot: Spot): { stroke: Stroke; knot: number } {
  const ns = knotsOf(stroke)
  const segment = stroke.segments[spot.index]
  const p = evaluate(segment, spot.t)
  if (distance(p, ns[spot.index]) <= 0.5) return { stroke, knot: spot.index }
  const next = (spot.index + 1) % ns.length
  if (distance(p, ns[next]) <= 0.5) return { stroke, knot: next }
  return { stroke: editStroke(stroke, 'add', { index: spot.index, t: spot.t }), knot: spot.index + 1 }
}

/** A run of knots and segments as a stroke of its own: open, unfilled, keeping width and piece. */
function part(original: Stroke, ns: GPoint[], segments: Segment[]): Stroke {
  const { source: _source, fill: _fill, id: _id, ...rest } = original
  const width = { ...original.width }
  delete width.pointFactors
  return {
    ...rest,
    closed: false,
    corners: [],
    width,
    knots: ns.map((p) => ({ ...p })),
    // The width controls follow the knots; per-point width lives on the knots alone (not twice).
    points: ns.map(({ x, y, time }) => (time === undefined ? { x, y } : { x, y, time })),
    segments: structuredClone(segments),
  }
}

export interface Cut {
  /** What stays: zero, one or two strokes. */
  kept: Stroke[]
  /** What goes, as a stroke (to show it before cutting). */
  removed: Stroke
  /** Whether the stroke was closed (so "the other side" makes sense). */
  closed: boolean
}

/**
 * Cut a stroke at spots a and b. For a closed stroke the shorter way round is removed, unless
 * `otherSide` asks for the longer one. Returns null when the two spots are the same place.
 */
export function cutStroke(stroke: Stroke, a: Spot, b: Spot, otherSide = false): Cut | null {
  if (!stroke.segments.length) return null
  const [first, second] = before(a, b) ? [a, b] : [b, a]
  if (distance(evaluate(stroke.segments[first.index], first.t), evaluate(stroke.segments[second.index], second.t)) <= 0.5) return null

  // Knot at the later spot first, so the earlier spot's segment index still holds.
  const late = knotAt(stroke, second)
  let early: { stroke: Stroke; knot: number }
  if (first.index === second.index && late.stroke !== stroke) {
    // That segment was split at second.t: the first part covers 0..second.t of it.
    early = knotAt(late.stroke, { index: first.index, t: first.t / second.t })
  } else {
    early = knotAt(late.stroke, first)
  }
  const s = early.stroke
  const added = s.segments.length - late.stroke.segments.length
  const kp = early.knot
  let kq = late.knot + (added && late.knot >= kp ? added : 0)
  const ns = knotsOf(s)
  const segments = s.segments

  if (!stroke.closed) {
    if (kq <= kp) return null
    const keptOne = kp > 0 ? [part(stroke, ns.slice(0, kp + 1), segments.slice(0, kp))] : []
    const keptTwo = kq < ns.length - 1 ? [part(stroke, ns.slice(kq), segments.slice(kq))] : []
    return { kept: [...keptOne, ...keptTwo], removed: part(stroke, ns.slice(kp, kq + 1), segments.slice(kp, kq)), closed: false }
  }

  // Closed: segment j runs from knot j to knot j+1 (wrapping). Two ways round between kp and kq.
  const n = segments.length
  if (kq === kp) return null
  if (kq < kp) kq += n
  const ring = (from: number, to: number) => {
    const segs: Segment[] = []
    const knots: GPoint[] = []
    for (let k = from; k < to; k++) {
      segs.push(segments[k % n])
      knots.push(ns[k % ns.length])
    }
    knots.push(ns[to % ns.length])
    return { segs, knots }
  }
  const inner = ring(kp, kq) // kp forward to kq
  const outer = ring(kq, kp + n) // kq forward round to kp
  const innerShorter = lengthOf(inner.segs) <= lengthOf(outer.segs)
  const removeInner = otherSide ? !innerShorter : innerShorter
  const goes = removeInner ? inner : outer
  const stays = removeInner ? outer : inner
  return {
    kept: [part(stroke, stays.knots, stays.segs)],
    removed: part(stroke, goes.knots, goes.segs),
    closed: true,
  }
}
