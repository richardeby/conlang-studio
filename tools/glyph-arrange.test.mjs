// Node tests for working on several strokes at once (src/glyph/arrange.ts).
// Run: npm run test:glyph
import test from 'node:test'
import assert from 'node:assert/strict'
import { fitStroke } from '../src/glyph/engine/geometry.mjs'
import { knots } from '../src/glyph/engine/edit.mjs'
import {
  boundsOf,
  deletePicked,
  duplicatePicked,
  flipPicked,
  isWholePiece,
  mergePicked,
  splitPicked,
  strokeAt,
  strokesIn,
  transformPicked,
  widthPicked,
  withMates,
} from '../src/glyph/arrange.ts'
import { compactGlyph, readVector, vectorKey } from '../src/glyph/vector.ts'

const width = { baseWidth: 8, preset: 'Even', cap: 'round' }
const line = (x1, y1, x2, y2) => ({
  ...fitStroke(Array.from({ length: 41 }, (_, i) => ({ x: x1 + ((x2 - x1) * i) / 40, y: y1 + ((y2 - y1) * i) / 40 })), { smoothing: 'Normal' }),
  width: { ...width },
})
const ring = (cx, cy, r) => ({
  ...fitStroke(Array.from({ length: 145 }, (_, i) => ({ x: cx + Math.cos((i / 144) * Math.PI * 2) * r, y: cy + Math.sin((i / 144) * Math.PI * 2) * r })), { smoothing: 'Normal' }),
  width: { ...width },
})
const ends = (stroke) => {
  const ns = knots(stroke)
  return [ns[0], ns[ns.length - 1]].map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }))
}
const near = (a, b, tolerance = 0.05) => Math.abs(a - b) <= tolerance

test('pick by tapping: the topmost stroke under the finger, or nothing', () => {
  const strokes = [ring(150, 150, 60), line(300, 100, 300, 400), line(250, 250, 350, 250)]
  assert.equal(strokeAt(strokes, { x: 210, y: 150 }, 6), 0)
  assert.equal(strokeAt(strokes, { x: 300, y: 300 }, 6), 1)
  assert.equal(strokeAt(strokes, { x: 300, y: 250 }, 6), 2, 'where two cross, the one drawn last')
  assert.equal(strokeAt(strokes, { x: 450, y: 450 }, 6), null)
})

test('pick with a box: any stroke with part of its line inside', () => {
  const strokes = [ring(150, 150, 60), line(300, 100, 300, 400), line(400, 400, 480, 480)]
  assert.deepEqual(strokesIn(strokes, { x0: 60, y0: 60, x1: 320, y1: 200 }), [0, 1])
  assert.deepEqual(strokesIn(strokes, { x1: 60, y1: 60, x0: 320, y0: 200 }), [0, 1], 'a box dragged either way')
  assert.deepEqual(strokesIn(strokes, { x0: 470, y0: 470, x1: 500, y1: 500 }), [2])
})

test('move, resize and rotate turn around the centre of everything picked', () => {
  const strokes = [line(100, 200, 200, 200), line(300, 200, 400, 200), ring(400, 400, 30)]
  const box = boundsOf(strokes, [0, 1])
  assert.deepEqual(box, { x0: 100, y0: 200, x1: 400, y1: 200 })
  const turned = transformPicked(strokes, [0, 1], { angle: Math.PI / 2 })
  // centre (250, 200): (100,200) goes to (250,50); (400,200) goes to (250,350)
  const [a] = ends(turned[0])
  const [, d] = ends(turned[1])
  assert.ok(near(a.x, 250) && near(a.y, 50), JSON.stringify(a))
  assert.ok(near(d.x, 250) && near(d.y, 350), JSON.stringify(d))
  assert.equal(turned[2], strokes[2], 'unpicked strokes are left exactly as they were')
  const bigger = transformPicked(strokes, [0, 1], { scale: 2 })
  assert.deepEqual(boundsOf(bigger, [0, 1]), { x0: -50, y0: 200, x1: 550, y1: 200 })
  const moved = transformPicked(strokes, [0, 1], { dx: 8, dy: -8 })
  assert.deepEqual(boundsOf(moved, [0, 1]), { x0: 108, y0: 192, x1: 408, y1: 192 })
})

test('flip mirrors across the centre, and flipping twice gives the drawing back', () => {
  const strokes = [line(100, 100, 200, 300), ring(300, 200, 40)]
  const flipped = flipPicked(strokes, [0, 1], 'h')
  // the mirror line is the middle of the box: (100,100) lands as far right of it as it was left
  const box = boundsOf(strokes, [0, 1])
  const mirrorX = (box.x0 + box.x1) / 2
  const [start] = ends(flipped[0])
  assert.ok(near(start.x, 2 * mirrorX - 100) && near(start.y, 100), JSON.stringify({ start, mirrorX }))
  const after = boundsOf(flipped, [0, 1])
  assert.ok(['x0', 'y0', 'x1', 'y1'].every((k) => near(after[k], box[k], 1e-6)), 'the picked strokes stay in the same box')
  const back = flipPicked(flipped, [0, 1], 'h')
  assert.equal(vectorKey({ colour: '#f1f1f5', strokes: back }), vectorKey({ colour: '#f1f1f5', strokes }))
  const down = flipPicked(strokes, [0], 'v')
  const [top] = ends(down[0])
  assert.ok(near(top.y, 300), JSON.stringify(top))
})

test('pieces: merge keeps strokes together, split frees them, copies become new pieces', () => {
  let strokes = [line(0, 0, 10, 10), line(20, 20, 30, 30), line(40, 40, 50, 50), line(60, 60, 70, 70)]
  strokes = mergePicked(strokes, [0, 2], 'p1')
  assert.deepEqual(withMates(strokes, [0]), [0, 2])
  assert.equal(isWholePiece(strokes, [0, 2]), true)
  assert.equal(isWholePiece(strokes, [0]), false)
  // merging a piece with another stroke takes the whole piece along
  strokes = mergePicked(strokes, [2, 3], 'p2')
  assert.deepEqual(withMates(strokes, [3]), [0, 2, 3])
  const { strokes: more, picked } = duplicatePicked(strokes, [0, 2, 3], () => 'p3')
  assert.equal(more.length, 7)
  assert.deepEqual(picked, [4, 5, 6])
  assert.ok(picked.every((i) => more[i].piece === 'p3'), 'the copy is a piece of its own')
  assert.deepEqual(withMates(more, [0]), [0, 2, 3], 'the original piece is unchanged')
  const [copyStart] = ends(more[4])
  assert.ok(near(copyStart.x, 16) && near(copyStart.y, 16), 'copies are nudged so they show')
  const split = splitPicked(more, [4, 5, 6])
  assert.ok([4, 5, 6].every((i) => !('piece' in split[i])))
  assert.deepEqual(withMates(split, [4]), [4])
})

test('delete and line width act on the picked strokes only', () => {
  const strokes = [line(0, 0, 10, 10), line(20, 20, 30, 30), line(40, 40, 50, 50)]
  assert.equal(deletePicked(strokes, [0, 2]).length, 1)
  const wide = widthPicked(strokes, [1, 2], 20)
  assert.deepEqual(wide.map((s) => s.width.baseWidth), [8, 20, 20])
  assert.equal(widthPicked(strokes, [0], 500)[0].width.baseWidth, 64, 'kept within Glyph Pad limits')
})

test('pieces are saved, checked and reopened like any other curves', () => {
  const strokes = mergePicked([ring(100, 100, 40), line(100, 140, 100, 300)], [0, 1], 'piece-a')
  const saved = compactGlyph({ colour: '#f1f1f5', strokes })
  assert.ok(saved.strokes.every((s) => s.piece === 'piece-a'))
  const reopened = readVector(saved)
  assert.ok(reopened, "Glyph Pad's validator accepts the piece field")
  assert.deepEqual(withMates(reopened.strokes, [1]), [0, 1])
})
