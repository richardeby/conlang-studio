// Font export, part 1: a drawn symbol's strokes become filled outlines (closed curves), the shape a
// font needs.
//
// The screen draws each stroke as a ribbon polygon from the engine's outlineStroke (points about
// half a unit apart). A font made of those polygons would be huge, so each ribbon edge is refitted
// into cubic curves that stay within TOLERANCE (a quarter of a glyph unit) of every point.
//
// Coordinates stay in the 512 square, y down. Outer edges run one way (negative shoelace area here,
// counter-clockwise once the font flips y) and holes the other, so a font's nonzero fill shows the
// same union of strokes the screen paints.
import { outlineStroke } from '../glyph/engine/brush.mjs'
import { sampleSegment } from '../glyph/engine/geometry.mjs'
import type { Segment, Stroke, VectorGlyph } from '../glyph/types.ts'
import type { Entry } from '../data/types'

export interface Pt {
  x: number
  y: number
}
export type Seg = { kind: 'line'; to: Pt } | { kind: 'cubic'; c1: Pt; c2: Pt; to: Pt }
export interface Contour {
  start: Pt
  segs: Seg[]
}

export const SQUARE = 512
export const TOLERANCE = 0.25
const WINDOW = 2
const CORNER = (40 * Math.PI) / 180

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y })
const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y })
const mul = (a: Pt, s: number): Pt => ({ x: a.x * s, y: a.y * s })
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
function unit(a: Pt): Pt {
  const l = Math.hypot(a.x, a.y)
  return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }
}

/** Shoelace area in the 512 square (y down): positive means clockwise on screen. */
export function signedArea(points: Pt[]): number {
  let s = 0
  for (let i = 0, n = points.length; i < n; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    s += a.x * b.y - b.x * a.y
  }
  return s / 2
}

/** Drops non-finite and repeated points, and a closing point that repeats the first. */
export function cleanRing(points: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    if (!out.length || dist(out[out.length - 1], p) > 1e-6) out.push({ x: p.x, y: p.y })
  }
  while (out.length > 1 && dist(out[0], out[out.length - 1]) <= 1e-6) out.pop()
  return out
}

// ---------- Cubic fitting (Schneider, "An Algorithm for Automatically Fitting Digitized Curves",
// Graphics Gems, 1990), with straight runs kept as lines. ----------

type Bez = [Pt, Pt, Pt, Pt]

function bezierPoint(b: Bez, t: number): Pt {
  const mt = 1 - t
  const a = mt * mt * mt
  const c = 3 * mt * mt * t
  const d = 3 * mt * t * t
  const e = t * t * t
  return { x: a * b[0].x + c * b[1].x + d * b[2].x + e * b[3].x, y: a * b[0].y + c * b[1].y + d * b[2].y + e * b[3].y }
}

function bezierD1(b: Bez, t: number): Pt {
  const mt = 1 - t
  const p = mul(sub(b[1], b[0]), 3 * mt * mt)
  const q = mul(sub(b[2], b[1]), 6 * mt * t)
  const r = mul(sub(b[3], b[2]), 3 * t * t)
  return add(add(p, q), r)
}

function bezierD2(b: Bez, t: number): Pt {
  const p = mul(add(sub(b[2], mul(b[1], 2)), b[0]), 6 * (1 - t))
  const q = mul(add(sub(b[3], mul(b[2], 2)), b[1]), 6 * t)
  return add(p, q)
}

function chordParams(d: Pt[]): number[] {
  const u = [0]
  for (let i = 1; i < d.length; i++) u.push(u[i - 1] + dist(d[i], d[i - 1]))
  const total = u[u.length - 1] || 1
  return u.map((v) => v / total)
}

function generateBezier(d: Pt[], u: number[], t1: Pt, t2: Pt): Bez {
  const first = d[0]
  const last = d[d.length - 1]
  let c00 = 0
  let c01 = 0
  let c11 = 0
  let x0 = 0
  let x1 = 0
  for (let i = 0; i < d.length; i++) {
    const t = u[i]
    const mt = 1 - t
    const b0 = mt * mt * mt
    const b1 = 3 * t * mt * mt
    const b2 = 3 * t * t * mt
    const b3 = t * t * t
    const a1 = mul(t1, b1)
    const a2 = mul(t2, b2)
    c00 += dot(a1, a1)
    c01 += dot(a1, a2)
    c11 += dot(a2, a2)
    const tmp = sub(d[i], add(mul(first, b0 + b1), mul(last, b2 + b3)))
    x0 += dot(a1, tmp)
    x1 += dot(a2, tmp)
  }
  const det = c00 * c11 - c01 * c01
  const chord = dist(first, last)
  let alpha1 = Math.abs(det) > 1e-12 ? (x0 * c11 - x1 * c01) / det : 0
  let alpha2 = Math.abs(det) > 1e-12 ? (c00 * x1 - c01 * x0) / det : 0
  const eps = 1e-6 * chord
  if (!(alpha1 > eps) || !(alpha2 > eps) || alpha1 > 4 * chord || alpha2 > 4 * chord) {
    alpha1 = chord / 3
    alpha2 = chord / 3
  }
  return [first, add(first, mul(t1, alpha1)), add(last, mul(t2, alpha2)), last]
}

function maxError(d: Pt[], b: Bez, u: number[]): { error: number; index: number } {
  let error = 0
  let index = Math.floor(d.length / 2)
  for (let i = 1; i < d.length - 1; i++) {
    const p = bezierPoint(b, u[i])
    const e = (p.x - d[i].x) ** 2 + (p.y - d[i].y) ** 2
    if (e >= error) {
      error = e
      index = i
    }
  }
  return { error, index }
}

function reparameterize(d: Pt[], u: number[], b: Bez): number[] {
  return u.map((t, i) => {
    const q = sub(bezierPoint(b, t), d[i])
    const q1 = bezierD1(b, t)
    const q2 = bezierD2(b, t)
    const num = dot(q, q1)
    const den = dot(q1, q1) + dot(q, q2)
    if (Math.abs(den) < 1e-12) return t
    return Math.min(1, Math.max(0, t - num / den))
  })
}

/** Direction of travel through d[i], from points about WINDOW units either side. */
function travelTangent(d: Pt[], i: number): Pt {
  let a = i
  let b = i
  let back = 0
  let ahead = 0
  while (a > 0 && back < WINDOW) {
    back += dist(d[a], d[a - 1])
    a -= 1
  }
  while (b < d.length - 1 && ahead < WINDOW) {
    ahead += dist(d[b], d[b + 1])
    b += 1
  }
  const t = unit(sub(d[b], d[a]))
  return t.x || t.y ? t : unit(sub(d[d.length - 1], d[0]))
}

/** The direction from one end of a run into it, read over a short stretch. */
function endTangent(d: Pt[], fromStart: boolean): Pt {
  const run = fromStart ? d : [...d].reverse()
  const total = chordLengthOf(run)
  const reach = Math.min(WINDOW, total / 3)
  let travelled = 0
  let j = 0
  while (j < run.length - 1 && travelled < reach) {
    travelled += dist(run[j], run[j + 1])
    j += 1
  }
  const t = unit(sub(run[Math.max(1, j)], run[0]))
  return t.x || t.y ? t : unit(sub(run[run.length - 1], run[0]))
}

function chordLengthOf(d: Pt[]): number {
  let s = 0
  for (let i = 1; i < d.length; i++) s += dist(d[i], d[i - 1])
  return s
}

function straightEnough(d: Pt[], tol: number): boolean {
  const a = d[0]
  const b = d[d.length - 1]
  const ab = sub(b, a)
  const l2 = dot(ab, ab)
  if (l2 < 1e-12) return false
  for (let i = 1; i < d.length - 1; i++) {
    const t = Math.max(0, Math.min(1, dot(sub(d[i], a), ab) / l2))
    if (dist(d[i], add(a, mul(ab, t))) > tol) return false
  }
  return true
}

function fitRun(d: Pt[], tol: number, t1: Pt, t2: Pt, out: Seg[], depth = 0): void {
  const last = d[d.length - 1]
  if (d.length < 2) return
  if (d.length === 2 || straightEnough(d, tol)) {
    out.push({ kind: 'line', to: last })
    return
  }
  if (depth > 40) {
    for (let i = 1; i < d.length; i++) out.push({ kind: 'line', to: d[i] })
    return
  }
  let u = chordParams(d)
  let b = generateBezier(d, u, t1, t2)
  let { error, index } = maxError(d, b, u)
  const tol2 = tol * tol
  if (error < tol2) {
    out.push({ kind: 'cubic', c1: b[1], c2: b[2], to: b[3] })
    return
  }
  if (error < 16 * tol2) {
    for (let k = 0; k < 4; k++) {
      const next = reparameterize(d, u, b)
      b = generateBezier(d, next, t1, t2)
      ;({ error, index } = maxError(d, b, next))
      if (error < tol2) {
        out.push({ kind: 'cubic', c1: b[1], c2: b[2], to: b[3] })
        return
      }
      u = next
    }
  }
  index = Math.min(d.length - 2, Math.max(1, index))
  const centre = travelTangent(d, index)
  fitRun(d.slice(0, index + 1), tol, t1, mul(centre, -1), out, depth + 1)
  fitRun(d.slice(index), tol, centre, t2, out, depth + 1)
}

// ---------- Closed rings: corners, runs, fit ----------

function stepAlong(p: Pt[], i: number, dir: 1 | -1, reach: number): number {
  const n = p.length
  let j = i
  let travelled = 0
  for (let s = 0; s < n - 1 && travelled < reach; s++) {
    const k = (j + dir + n) % n
    travelled += dist(p[j], p[k])
    j = k
  }
  return j
}

function turning(p: Pt[], i: number): number {
  const a = p[stepAlong(p, i, -1, WINDOW)]
  const b = p[stepAlong(p, i, 1, WINDOW)]
  const u = unit(sub(p[i], a))
  const v = unit(sub(b, p[i]))
  if (!(u.x || u.y) || !(v.x || v.y)) return 0
  return Math.acos(Math.max(-1, Math.min(1, dot(u, v))))
}

/** Indices where the ring turns sharply (flat caps, cusps, sharp bends), one per bend. */
export function findCorners(p: Pt[]): number[] {
  const n = p.length
  const angles = p.map((_, i) => turning(p, i))
  const corners: number[] = []
  for (let i = 0; i < n; i++) {
    if (angles[i] < CORNER) continue
    let sharpest = true
    for (const dir of [-1, 1] as const) {
      let j = i
      let travelled = 0
      for (let s = 0; s < n - 1; s++) {
        const k = (j + dir + n) % n
        travelled += dist(p[j], p[k])
        j = k
        if (travelled > WINDOW || j === i) break
        if (angles[j] > angles[i] || (angles[j] === angles[i] && j < i)) {
          sharpest = false
          break
        }
      }
      if (!sharpest) break
    }
    if (sharpest) corners.push(i)
  }
  return corners
}

function perimeter(p: Pt[]): number {
  let s = 0
  for (let i = 0; i < p.length; i++) s += dist(p[i], p[(i + 1) % p.length])
  return s
}

/** Indices about evenly spaced around the ring, starting at `from`. */
function evenSplits(p: Pt[], from: number, count: number): number[] {
  const total = perimeter(p)
  const out = [from]
  let travelled = 0
  let j = from
  let next = total / count
  for (let s = 0; s < p.length - 1 && out.length < count; s++) {
    const k = (j + 1) % p.length
    travelled += dist(p[j], p[k])
    j = k
    if (travelled >= next) {
      out.push(j)
      next += total / count
    }
  }
  return out
}

/** Fits one closed ring of points into a contour of lines and cubic curves. */
export function fitRing(points: Pt[], tol = TOLERANCE): Contour | null {
  const p = cleanRing(points)
  if (p.length < 3) return null
  const n = p.length
  const corners = findCorners(p)
  const smooth = new Set<number>()
  let splits: number[]
  if (!corners.length) {
    splits = evenSplits(p, 0, 4)
    splits.forEach((i) => smooth.add(i))
  } else if (corners.length === 1) {
    const extra = evenSplits(p, corners[0], 2)
    splits = extra
    if (extra[1] !== undefined) smooth.add(extra[1])
  } else {
    splits = corners
  }
  splits = [...new Set(splits)].sort((a, b) => a - b)
  if (splits.length < 2) {
    const segs: Seg[] = []
    for (let i = 1; i <= n; i++) segs.push({ kind: 'line', to: p[i % n] })
    return { start: p[0], segs }
  }

  const ringTangent = (i: number): Pt => {
    const a = p[stepAlong(p, i, -1, WINDOW)]
    const b = p[stepAlong(p, i, 1, WINDOW)]
    return unit(sub(b, a))
  }

  const segs: Seg[] = []
  for (let s = 0; s < splits.length; s++) {
    const from = splits[s]
    const to = splits[(s + 1) % splits.length]
    const run: Pt[] = [p[from]]
    let j = from
    while (j !== to) {
      j = (j + 1) % n
      run.push(p[j])
    }
    if (run.length < 2) continue
    const t1 = smooth.has(from) ? ringTangent(from) : endTangent(run, true)
    const t2 = smooth.has(to) ? mul(ringTangent(to), -1) : endTangent(run, false)
    fitRun(run, tol, t1, t2, segs)
  }
  return segs.length ? { start: p[splits[0]], segs } : null
}

// ---------- Contour helpers ----------

export function reverseContour(c: Contour): Contour {
  const points: Pt[] = [c.start, ...c.segs.map((s) => s.to)]
  const segs: Seg[] = []
  for (let i = c.segs.length - 1; i >= 0; i--) {
    const s = c.segs[i]
    const to = points[i]
    segs.push(s.kind === 'cubic' ? { kind: 'cubic', c1: s.c2, c2: s.c1, to } : { kind: 'line', to })
  }
  return { start: points[points.length - 1], segs }
}

export function mapContour(c: Contour, f: (p: Pt) => Pt): Contour {
  return {
    start: f(c.start),
    segs: c.segs.map((s) => (s.kind === 'cubic' ? { kind: 'cubic', c1: f(s.c1), c2: f(s.c2), to: f(s.to) } : { kind: 'line', to: f(s.to) })),
  }
}

/** Points along the contour (each cubic sampled), for area and bounds. */
export function contourPoints(c: Contour, steps = 12): Pt[] {
  const out: Pt[] = [c.start]
  let at = c.start
  for (const s of c.segs) {
    if (s.kind === 'line') out.push(s.to)
    else {
      const b: Bez = [at, s.c1, s.c2, s.to]
      for (let k = 1; k <= steps; k++) out.push(bezierPoint(b, k / steps))
    }
    at = s.to
  }
  return out
}

export interface Box {
  xMin: number
  yMin: number
  xMax: number
  yMax: number
}

export function contoursBox(contours: Contour[]): Box | null {
  let box: Box | null = null
  for (const c of contours) {
    for (const p of contourPoints(c)) {
      if (!box) box = { xMin: p.x, yMin: p.y, xMax: p.x, yMax: p.y }
      else {
        box.xMin = Math.min(box.xMin, p.x)
        box.yMin = Math.min(box.yMin, p.y)
        box.xMax = Math.max(box.xMax, p.x)
        box.yMax = Math.max(box.yMax, p.y)
      }
    }
  }
  return box
}

function segmentsContour(segments: Segment[]): Contour {
  return {
    start: { x: segments[0].start.x, y: segments[0].start.y },
    segs: segments.map((s) =>
      s.type === 'cubic'
        ? { kind: 'cubic', c1: { x: s.c1.x, y: s.c1.y }, c2: { x: s.c2.x, y: s.c2.y }, to: { x: s.end.x, y: s.end.y } }
        : { kind: 'line', to: { x: s.end.x, y: s.end.y } },
    ),
  }
}

// ---------- Strokes and symbols ----------

/**
 * One stroke's outline, as the screen paints it (renderer.mjs glyphPaths): the ribbon (a closed
 * ribbon keeps its two banks apart, which leaves its hole) plus the fill of a filled closed shape.
 * `widthScale` thickens the ribbon (the Composer's Weight).
 */
export function strokeContours(stroke: Stroke, widthScale = 1, tol = TOLERANCE): Contour[] {
  const width = stroke.width ? { ...stroke.width, baseWidth: stroke.width.baseWidth * widthScale } : undefined
  const { outline, samples } = outlineStroke(stroke, width)
  const out: Contour[] = []
  if (outline.length) {
    const rings = (
      stroke.closed && samples.length > 1
        ? [outline.slice(0, samples.length), outline.slice(samples.length, -1)]
        : [outline.slice(0, -1)]
    )
      .map(cleanRing)
      .filter((r) => r.length >= 3)
    if (rings.length) {
      const areas = rings.map(signedArea)
      let outer = 0
      areas.forEach((a, i) => {
        if (Math.abs(a) > Math.abs(areas[outer])) outer = i
      })
      const flip = areas[outer] > 0
      for (const ring of rings) {
        const fitted = fitRing(flip ? [...ring].reverse() : ring, tol)
        if (fitted) out.push(fitted)
      }
    }
  }
  if (stroke.closed && stroke.fill === true && stroke.segments?.length) {
    const fill = segmentsContour(stroke.segments)
    const area = signedArea(stroke.segments.flatMap((s) => sampleSegment(s, 2)))
    out.push(area > 0 ? reverseContour(fill) : fill)
  }
  return out
}

export function glyphContours(vector: VectorGlyph, widthScale = 1, tol = TOLERANCE): Contour[] {
  return (vector.strokes ?? []).flatMap((stroke) => strokeContours(stroke, widthScale, tol))
}

/**
 * A symbol's outline in the 512 square, or null when it has no curves: a photo, an old picture-only
 * drawing, or a Composer symbol with such a layer. Composer layers are placed as GlyphView places
 * them: scaled about their centre, turned clockwise by `rotation` degrees, centred at (x, y).
 */
export function entryContours(
  entry: Entry,
  byId: Map<string, Entry>,
  depth = 0,
  widthScale = 1,
  tol = TOLERANCE,
): Contour[] | null {
  const visual = entry.visual
  if (visual.kind === 'stroke') return visual.vector ? glyphContours(visual.vector, widthScale, tol) : null
  if (visual.kind !== 'composite' || depth > 8) return null
  const weight = visual.strokeWeight ?? 1
  const out: Contour[] = []
  for (const component of [...visual.components].sort((a, b) => a.z - b.z)) {
    const layer = byId.get(component.entryId)
    if (!layer || layer.deletedAt) return null
    const inner = entryContours(layer, byId, depth + 1, widthScale * weight, tol)
    if (!inner) return null
    const angle = (component.rotation * Math.PI) / 180
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const cx = component.x * SQUARE
    const cy = component.y * SQUARE
    const place = (p: Pt): Pt => {
      const x = (p.x - SQUARE / 2) * component.scale
      const y = (p.y - SQUARE / 2) * component.scale
      return { x: cx + x * cos - y * sin, y: cy + x * sin + y * cos }
    }
    out.push(...inner.map((c) => mapContour(c, place)))
  }
  return out
}
