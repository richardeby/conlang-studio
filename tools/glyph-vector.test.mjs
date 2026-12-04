// Node tests for how ConLang stores Glyph Pad curves and reads Glyph Pad backups.
// Run: npm run test:glyph   (Node 24 runs the .ts modules directly)
import test from 'node:test'
import assert from 'node:assert/strict'
import { fitStroke } from '../src/glyph/engine/geometry.mjs'
import { Drawing } from '../src/glyph/engine/drawing.mjs'
import { backupText, blankState } from '../src/glyph/engine/library.mjs'
import { circle as circleShape } from '../src/glyph/engine/shapes.mjs'
import { editStroke } from '../src/glyph/engine/edit.mjs'
import { glyphPaths } from '../src/glyph/engine/renderer.mjs'
import { compactGlyph, readVector, toEngineGlyph, vectorKey, DEFAULT_COLOUR } from '../src/glyph/vector.ts'
import { isGlyphPadBackup, readGlyphPadBackup } from '../src/glyph/glyphPadBackup.ts'
import { phoneCircle, phoneL, phoneLine } from './glyph-engine-tests/strokes.mjs'

const width = { baseWidth: 8, preset: 'Even', cap: 'round' }
const fitted = (points, extra = {}) => ({ ...fitStroke(points, { smoothing: 'Normal' }), width: { ...width }, ...extra })

function realGlyph() {
  return { id: 'current', name: 'Test', colour: '#F1F1F5', strokes: [fitted(phoneCircle), fitted(phoneL), fitted(phoneLine)] }
}

/** Outline points of every path, so two glyphs can be compared shape for shape. */
function outlineNumbers(glyph) {
  return glyphPaths(glyph).paths.join(' ').match(/-?\d+(\.\d+)?/g).map(Number)
}

test('compact copy drops the raw capture, rounds to 2 decimals and keeps timing and widths', () => {
  const glyph = realGlyph()
  glyph.strokes[0] = editStroke(glyph.strokes[0], 'width', { index: 1, factor: 1.234567 })
  const vector = compactGlyph(glyph)
  assert.equal(vector.colour, '#f1f1f5')
  assert.equal('id' in vector, false)
  assert.equal('name' in vector, false)
  for (const stroke of vector.strokes) {
    assert.equal('source' in stroke, false)
    assert.ok(stroke.points.length > 1)
    for (const p of stroke.points) {
      assert.equal(Math.round(p.x * 100) / 100, p.x)
      assert.equal(typeof p.time, 'number')
    }
  }
  assert.equal(vector.strokes[0].knots[1].widthFactor, 1.23)
  assert.ok(readVector(vector), 'Glyph Pad accepts the compact copy')
})

test('compact copy is much smaller and draws the same outline (within 0.05 units)', () => {
  const glyph = realGlyph()
  const vector = compactGlyph(glyph)
  const before = JSON.stringify(glyph.strokes).length
  const after = JSON.stringify(vector.strokes).length
  assert.ok(after < before * 0.6, `compact ${after} chars vs ${before}`)
  const a = outlineNumbers(glyph)
  const b = outlineNumbers(toEngineGlyph(vector))
  assert.equal(a.length, b.length)
  const worst = a.reduce((max, value, i) => Math.max(max, Math.abs(value - b[i])), 0)
  assert.ok(worst < 0.05, `largest outline difference ${worst}`)
})

test('compacting twice changes nothing, so an unchanged drawing re-saves identically', () => {
  const once = compactGlyph(realGlyph())
  const twice = compactGlyph(toEngineGlyph(once))
  assert.deepEqual(twice, once)
  assert.equal(vectorKey(twice), vectorKey(once))
})

test('vectorKey ignores field order and sees real changes', () => {
  const vector = compactGlyph(realGlyph())
  const reordered = { strokes: vector.strokes.map((s) => Object.fromEntries(Object.entries(s).reverse())), colour: vector.colour }
  assert.equal(vectorKey(reordered), vectorKey(vector))
  const moved = structuredClone(vector)
  moved.strokes[0].points[0].x += 1
  assert.notEqual(vectorKey(moved), vectorKey(vector))
})

test('bad colours fall back to the studio ink; shapes and fills survive', () => {
  const shape = { ...circleShape(100, 100, 200, 200, true), fill: true }
  const vector = compactGlyph({ colour: 'red', strokes: [shape] })
  assert.equal(vector.colour, DEFAULT_COLOUR)
  assert.equal(vector.strokes[0].fill, true)
  assert.equal(vector.strokes[0].closed, true)
  assert.ok(readVector(vector))
})

test('readVector refuses what Glyph Pad would refuse', () => {
  const good = compactGlyph(realGlyph())
  assert.ok(readVector(good))
  const nan = structuredClone(good)
  nan.strokes[0].points[0].x = Number.NaN
  assert.equal(readVector(nan), null)
  const noPoints = structuredClone(good)
  noPoints.strokes[0].points = []
  assert.equal(readVector(noPoints), null)
  const badSegment = structuredClone(good)
  badSegment.strokes[0].segments[0].type = 'spline'
  assert.equal(readVector(badSegment), null)
  const badWidth = structuredClone(good)
  badWidth.strokes[0].width.baseWidth = 500
  assert.equal(readVector(badWidth), null)
  assert.equal(readVector({ colour: '#ffffff', strokes: 'nope' }), null)
  assert.equal(readVector(null), null)
  assert.equal(readVector('text'), null)
  assert.deepEqual(readVector({ colour: '#ffffff', strokes: [] }), { colour: '#ffffff', strokes: [] })
})

function backupFile() {
  const at = (n) => Date.UTC(2026, 10, 1, 12, n)
  const first = blankState('Aleph', at(1))
  first.glyph.strokes = [fitted(phoneCircle)]
  const second = blankState('Untitled glyph', at(3))
  second.glyph.strokes = [fitted(phoneL)]
  const third = blankState('Two\nlines   here', at(2))
  third.glyph.strokes = [fitted(phoneLine)]
  third.draft = { points: phoneL.slice(0, 30), tool: 'draw', smoothing: 'Normal', width: { ...width } }
  const gone = blankState('Deleted one', at(4))
  gone.glyph.strokes = [fitted(phoneLine)]
  gone.deletedAt = at(5)
  const blank = blankState('Nothing drawn', at(6))
  return backupText([second, gone, first, blank, third])
}

test('a Glyph Pad backup: live glyphs only, oldest first, drafts kept, names cleaned', () => {
  const data = JSON.parse(backupFile())
  assert.equal(isGlyphPadBackup(data), true)
  const result = readGlyphPadBackup(data)
  assert.equal(result.deleted, 1)
  assert.equal(result.empty, 1)
  assert.deepEqual(result.glyphs.map((g) => g.name), ['Aleph', 'Two lines here', undefined])
  assert.equal(result.glyphs[1].vector.strokes.length, 2, 'the captured unfinished stroke becomes a stroke, as Glyph Pad does')
  for (const glyph of result.glyphs) {
    assert.ok(readVector(glyph.vector))
    assert.equal(glyph.vector.strokes.some((s) => 'source' in s), false)
  }
})

test('a damaged backup adds nothing, and other files are told apart', () => {
  const data = JSON.parse(backupFile())
  data.glyphs[2].glyph.strokes[0].points[0].y = 'oops'
  assert.throws(() => readGlyphPadBackup(data), /damaged.*nothing was added/)
  const future = JSON.parse(backupFile())
  future.version = 2
  assert.throws(() => readGlyphPadBackup(future), /version/)
  assert.equal(isGlyphPadBackup({ kind: 'conlang-project-bundle' }), false)
  assert.equal(isGlyphPadBackup(null), false)
  assert.throws(() => readGlyphPadBackup({ kind: 'conlang-project-bundle' }), /not a Glyph Pad backup/)
})

test('a stroke drawn in the engine and saved reopens with the same curves', () => {
  const model = new Drawing({ glyph: toEngineGlyph(undefined) })
  model.draft = { points: phoneCircle, tool: 'draw', smoothing: 'Normal', width: { ...width } }
  model.commit()
  const saved = compactGlyph(model.glyph)
  const reopened = new Drawing({ glyph: toEngineGlyph(saved) })
  assert.equal(reopened.glyph.strokes.length, 1)
  assert.deepEqual(compactGlyph(reopened.glyph), saved)
  assert.equal(reopened.glyph.strokes[0].closed, true)
})
