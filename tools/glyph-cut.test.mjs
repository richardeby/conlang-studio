// Node tests for Break (src/glyph/cut.ts): cutting a stroke at two spots.
// Run: npm run test:glyph
import test from 'node:test'
import assert from 'node:assert/strict'
import { fitStroke, sampleStroke } from '../src/glyph/engine/geometry.mjs'
import { knots } from '../src/glyph/engine/edit.mjs'
import { evaluate } from '../src/glyph/engine/geometry.mjs'
import { triangle, circle } from '../src/glyph/engine/shapes.mjs'
import { cutStroke } from '../src/glyph/cut.ts'
import { readVector } from '../src/glyph/vector.ts'

const width = { baseWidth: 8, preset: 'Even', cap: 'round' }
const line = (x1, y1, x2, y2) => ({
  ...fitStroke(Array.from({ length: 41 }, (_, i) => ({ x: x1 + ((x2 - x1) * i) / 40, y: y1 + ((y2 - y1) * i) / 40 })), { smoothing: 'Normal' }),
  width: { ...width },
})
const near = (a, b, tolerance = 0.6) => Math.hypot(a.x - b.x, a.y - b.y) <= tolerance
const ends = (stroke) => {
  const ns = knots(stroke)
  return [ns[0], ns[ns.length - 1]]
}
const length = (stroke) => {
  const points = sampleStroke(stroke, 1)
  let total = 0
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
  return total
}
const valid = (stroke) => Boolean(readVector({ colour: '#f1f1f5', strokes: [stroke] }))

test('a line cut in the middle leaves two lines whose new ends are the cut spots', () => {
  const stroke = line(100, 200, 400, 200)
  assert.equal(stroke.segments.length, 1)
  const cut = cutStroke(stroke, { index: 0, t: 0.4 }, { index: 0, t: 0.6 })
  assert.equal(cut.kept.length, 2)
  const [left, right] = cut.kept
  assert.ok(near(ends(left)[0], { x: 100, y: 200 }) && near(ends(left)[1], { x: 220, y: 200 }), JSON.stringify(ends(left)))
  assert.ok(near(ends(right)[0], { x: 280, y: 200 }) && near(ends(right)[1], { x: 400, y: 200 }), JSON.stringify(ends(right)))
  assert.ok(near(ends(cut.removed)[0], { x: 220, y: 200 }) && near(ends(cut.removed)[1], { x: 280, y: 200 }))
  assert.ok(cut.kept.every(valid), 'both parts pass Glyph Pad\'s checks')
  assert.ok(cut.kept.every((s) => !s.closed && s.knots.length === s.segments.length + 1))
})

test('spots given in either order, and spots on the same segment, cut the same way', () => {
  const stroke = line(100, 200, 400, 200)
  const one = cutStroke(stroke, { index: 0, t: 0.6 }, { index: 0, t: 0.4 })
  const two = cutStroke(stroke, { index: 0, t: 0.4 }, { index: 0, t: 0.6 })
  assert.deepEqual(one.kept.map(ends), two.kept.map(ends))
})

test('cutting from the very start or to the very end leaves one piece', () => {
  const stroke = line(100, 200, 400, 200)
  const fromStart = cutStroke(stroke, { index: 0, t: 0 }, { index: 0, t: 0.5 })
  assert.equal(fromStart.kept.length, 1)
  assert.ok(near(ends(fromStart.kept[0])[0], { x: 250, y: 200 }))
  const toEnd = cutStroke(stroke, { index: 0, t: 0.5 }, { index: 0, t: 1 })
  assert.equal(toEnd.kept.length, 1)
  assert.ok(near(ends(toEnd.kept[0])[1], { x: 250, y: 200 }))
  assert.equal(cutStroke(stroke, { index: 0, t: 0.5 }, { index: 0, t: 0.5 }), null, 'one spot twice is no cut')
})

test("a triangle: a small section of one side comes out; the rest is one open stroke", () => {
  const tri = { ...triangle(100, 100, 400, 400, false), width: { ...width } }
  assert.equal(tri.closed, true)
  const perimeter = length(tri)
  // the base runs along segment 1, from (400,400) to (100,400): cut 40% to 60% of it
  const a = { index: 1, t: 0.4 }
  const b = { index: 1, t: 0.6 }
  const cut = cutStroke(tri, a, b)
  assert.equal(cut.kept.length, 1)
  const [rest] = cut.kept
  assert.equal(rest.closed, false)
  assert.ok(Math.abs(length(rest) - (perimeter - 60)) < 2, `rest ${length(rest)} of ${perimeter}`)
  const [start, end] = ends(rest)
  assert.ok(near(start, evaluate(tri.segments[1], 0.6)) && near(end, evaluate(tri.segments[1], 0.4)), JSON.stringify({ start, end }))
  assert.ok(Math.abs(length(cut.removed) - 60) < 2)
  assert.ok(valid(rest))
  // The other way round keeps just the small section.
  const other = cutStroke(tri, a, b, true)
  assert.ok(Math.abs(length(other.kept[0]) - 60) < 2)
})

test('a cut across a corner of a closed shape, and a filled shape opens without its fill', () => {
  const tri = { ...triangle(100, 100, 400, 400, false), width: { ...width }, fill: true }
  const cut = cutStroke(tri, { index: 0, t: 0.9 }, { index: 1, t: 0.1 })
  assert.equal(cut.kept.length, 1)
  assert.equal(cut.kept[0].fill, undefined)
  assert.ok(valid(cut.kept[0]))
  const ring = { ...circle(100, 100, 300, 300, true), width: { ...width } }
  const ringCut = cutStroke(ring, { index: 3, t: 0.8 }, { index: 0, t: 0.2 })
  assert.equal(ringCut.kept.length, 1, 'across the closing point of a circle')
  assert.ok(length(ringCut.kept[0]) > length(ringCut.removed))
})

test('pieces and widths carry over; point widths are not applied twice', () => {
  const stroke = { ...line(100, 200, 400, 200), piece: 'piece-x', width: { baseWidth: 12, preset: 'Even', cap: 'flat' } }
  const cut = cutStroke(stroke, { index: 0, t: 0.3 }, { index: 0, t: 0.5 })
  assert.ok(cut.kept.every((s) => s.piece === 'piece-x' && s.width.baseWidth === 12 && s.width.cap === 'flat'))
  assert.ok(cut.kept.every((s) => s.points.every((p) => p.widthFactor === undefined)))
})
