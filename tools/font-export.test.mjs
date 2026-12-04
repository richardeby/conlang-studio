// Node tests for font export (src/font): the outlines match what the screen paints, and the font
// carries the app's typing rules. Run: npm run test:font (also part of npm run test:glyph).
import test from 'node:test'
import assert from 'node:assert/strict'
import { fitStroke, sampleSegment } from '../src/glyph/engine/geometry.mjs'
import { outlineStroke } from '../src/glyph/engine/brush.mjs'
import { circle, rectangle, triangle } from '../src/glyph/engine/shapes.mjs'
import { contourPoints, entryContours, glyphContours, reverseContour, signedArea, strokeContours } from '../src/font/outline.ts'
import { ASCENDER, DESCENDER, UPM, buildFont, puaCode, suggestSpacing } from '../src/font/build.ts'
import { parse } from 'opentype.js/dist/opentype.mjs'

// ---------- drawings ----------
const width = (baseWidth = 8, preset = 'Even', cap = 'round') => ({ baseWidth, preset, cap })
const pts = (list, n = 40) => {
  const out = []
  for (let k = 1; k < list.length; k++) {
    const [a, b] = [list[k - 1], list[k]]
    for (let i = k === 1 ? 0 : 1; i <= n; i++) out.push({ x: a[0] + ((b[0] - a[0]) * i) / n, y: a[1] + ((b[1] - a[1]) * i) / n, time: out.length * 8 })
  }
  return out
}
const drawn = (list, w = width()) => ({ ...fitStroke(pts(list), { smoothing: 'Normal' }), width: w })
const arc = (cx, cy, r, from, to, w = width()) =>
  ({ ...fitStroke(Array.from({ length: 60 }, (_, i) => { const a = from + ((to - from) * i) / 59; return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a), time: i * 8 } }), { smoothing: 'Normal' }), width: w })
const glyph = (...strokes) => ({ colour: '#f1f1f5', strokes })

const CASES = {
  line: glyph(drawn([[100, 100], [400, 380]])),
  'flat caps': glyph(drawn([[120, 256], [400, 256]], width(24, 'Even', 'flat'))),
  taper: glyph(drawn([[100, 400], [256, 120], [412, 400]], width(30, 'Taper'))),
  'taper end + flat': glyph(drawn([[100, 200], [420, 260]], width(40, 'Taper end', 'flat'))),
  brush: glyph(drawn([[80, 300], [200, 120], [330, 380], [440, 140]], width(28, 'Brush'))),
  'curve, thick': glyph(arc(256, 256, 150, -2.8, 1.2, width(48))),
  'tight bend, very thick': glyph(drawn([[120, 420], [256, 120], [392, 420]], width(90))),
  ring: glyph({ ...circle(110, 110, 400, 400, false), width: width(20) }),
  'filled ring': glyph({ ...circle(110, 110, 400, 400, false), width: width(12), fill: true }),
  'filled triangle': glyph({ ...triangle(100, 120, 420, 420, false), width: width(10), fill: true }),
  rectangle: glyph({ ...rectangle(90, 150, 430, 360, false), width: width(18, 'Even', 'flat') }),
  'thick small ring': glyph({ ...circle(226, 226, 286, 286, false), width: width(50) }),
  // A tap: one point, drawn as a round or square dot.
  dot: glyph({ ...fitStroke([{ x: 256, y: 256 }]), width: width(40) }),
  'square dot': glyph({ ...fitStroke([{ x: 256, y: 256 }]), width: width(40, 'Even', 'flat') }),
  crossing: glyph(drawn([[100, 100], [412, 412]], width(30)), drawn([[412, 100], [100, 412]], width(30)), drawn([[256, 60], [256, 452]], width(16))),
}

// ---------- a plain nonzero scanline rasterizer (pixel centres, no smoothing) ----------
function fill(polys, size = 512) {
  const mask = new Uint8Array(size * size)
  for (let row = 0; row < size; row++) {
    const y = row + 0.5
    const hits = []
    for (const poly of polys) {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i]
        const b = poly[(i + 1) % poly.length]
        if (a.y === b.y || y < Math.min(a.y, b.y) || y >= Math.max(a.y, b.y)) continue
        hits.push({ x: a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y), w: b.y > a.y ? 1 : -1 })
      }
    }
    hits.sort((p, q) => p.x - q.x)
    let winding = 0
    for (let h = 0; h < hits.length - 1; h++) {
      winding += hits[h].w
      if (!winding) continue
      for (let col = Math.max(0, Math.ceil(hits[h].x - 0.5)); col < size && col + 0.5 < hits[h + 1].x; col++) mask[row * size + col] = 1
    }
  }
  return mask
}
const union = (masks) => masks.reduce((acc, m) => acc.map((v, i) => v | m[i]), new Uint8Array(512 * 512))

/** The screen: each stroke's ribbon (both banks together) and its fill, each painted on its own. */
function screenMask(g) {
  return union(
    g.strokes.flatMap((stroke) => {
      const { outline, samples } = outlineStroke(stroke, stroke.width)
      const rings = stroke.closed && samples.length > 1 ? [outline.slice(0, samples.length), outline.slice(samples.length, -1)] : [outline.slice(0, -1)]
      const masks = [fill(rings)]
      if (stroke.closed && stroke.fill) masks.push(fill([stroke.segments.flatMap((s) => sampleSegment(s, 0.5))]))
      return masks
    }),
  )
}
/** The font: every contour at once, nonzero. */
const fontMask = (contours) => fill(contours.map((c) => contourPoints(c, 24)))

/**
 * How far apart two masks are. `off`: pixels in one only. `edge`: pixels on the screen shape's
 * border. `cores`: differing pixels whose eight neighbours all differ too, which only a real gap,
 * hole or stray piece makes; a quarter-unit fit leaves one-pixel slivers at most.
 */
function compare(a, b, size = 512) {
  let off = 0
  let edge = 0
  let cores = 0
  const differs = (i) => a[i] !== b[i]
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x
      if (a[i] && (!a[i - 1] || !a[i + 1] || !a[i - size] || !a[i + size])) edge += 1
      if (!differs(i)) continue
      off += 1
      let all = true
      for (const d of [-size - 1, -size, -size + 1, -1, 1, size - 1, size, size + 1]) if (!differs(i + d)) all = false
      if (all) cores += 1
    }
  }
  return { off, edge, cores }
}

for (const [name, g] of Object.entries(CASES)) {
  test(`outline matches the screen: ${name}`, () => {
    const contours = glyphContours(g)
    assert.ok(contours.length > 0)
    const { off, edge, cores } = compare(screenMask(g), fontMask(contours))
    assert.equal(cores, 0, 'no gaps, holes or stray pieces')
    // The fit stays within a quarter unit, so only pixels along the border can change sides.
    assert.ok(off <= 0.3 * edge + 10, `${off} pixels differ along a ${edge}-pixel border`)
  })
}

test('the outline check catches real damage: a filled-in hole, a missing stroke', () => {
  const ring = glyphContours(CASES.ring)
  const holeFilled = ring.map((c, i) => (i === 1 ? reverseContour(c) : c))
  assert.ok(compare(screenMask(CASES.ring), fontMask(holeFilled)).cores > 1000)
  const missing = glyphContours(CASES.crossing).slice(1)
  assert.ok(compare(screenMask(CASES.crossing), fontMask(missing)).cores > 1000)
})

test('outer edges run one way and a ring hole the other', () => {
  const ring = strokeContours(CASES.ring.strokes[0])
  assert.equal(ring.length, 2)
  const areas = ring.map((c) => signedArea(contourPoints(c)))
  const outer = Math.abs(areas[0]) > Math.abs(areas[1]) ? 0 : 1
  assert.ok(areas[outer] < 0, 'outer edge is counter-clockwise once y points up')
  assert.ok(areas[1 - outer] > 0, 'the hole runs the other way')
  for (const c of strokeContours(CASES.line.strokes[0])) assert.ok(signedArea(contourPoints(c)) < 0)
})

test('refitting keeps fonts small: curves, not the half-unit polygon', () => {
  const contours = glyphContours(CASES['curve, thick'])
  const segments = contours.reduce((n, c) => n + c.segs.length, 0)
  const { outline } = outlineStroke(CASES['curve, thick'].strokes[0], CASES['curve, thick'].strokes[0].width)
  assert.ok(segments * 20 < outline.length, `${segments} segments for ${outline.length} polygon points`)
})

// ---------- symbols ----------
let next = 0
const entry = (fields) => ({ id: `e${++next}`, projectId: 'p', glyphNumber: next, status: 'known', tags: [], revision: 1, createdAt: '', updatedAt: '', visual: { kind: 'stroke', assetId: 'a', vector: CASES.line }, ...fields })
const project = (fields = {}) => ({ id: 'p', name: 'Test Lang', kind: 'invented', seedDimensions: [], nextGlyphNumber: 99, createdAt: '', updatedAt: '', ...fields })

test('a Composer symbol places each layer as GlyphView does', () => {
  next = 0
  const layer = entry({ visual: { kind: 'stroke', assetId: 'a', vector: glyph(drawn([[256, 56], [256, 456]], width(10))) } })
  const composite = entry({ visual: { kind: 'composite', components: [{ entryId: layer.id, revision: 1, x: 0.25, y: 0.5, scale: 0.5, rotation: 90, z: 0 }] } })
  const byId = new Map([layer, composite].map((e) => [e.id, e]))
  const pts = entryContours(composite, byId).flatMap((c) => contourPoints(c))
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  // A 400-long upright line, halved and turned a quarter: a 200-long level line centred at (128, 256).
  assert.ok(Math.abs(Math.min(...xs) - 28) < 4 && Math.abs(Math.max(...xs) - 228) < 4, `x ${Math.min(...xs)}..${Math.max(...xs)}`)
  assert.ok(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 256) < 1)
  const photo = entry({ visual: { kind: 'image', assetId: 'b' } })
  byId.set(photo.id, photo)
  const mixed = entry({ visual: { kind: 'composite', components: [{ entryId: photo.id, revision: 1, x: 0.5, y: 0.5, scale: 1, rotation: 0, z: 0 }] } })
  assert.equal(entryContours(mixed, byId), null, 'a layer without curves leaves the symbol out')
})

function fontFrom(entries, options = { spacing: 'squares', gap: 0.12 }, fields = {}) {
  const built = buildFont(project(fields), entries, options)
  return { built, font: parse(built.buffer) }
}

test('keys, codes and spacing', () => {
  next = 0
  const a = entry({ keys: ['a'] })
  const sh = entry({ keys: ['sh'] })
  const thin = entry({ keys: ['i'], visual: { kind: 'stroke', assetId: 'a', vector: glyph(drawn([[256, 100], [256, 400]], width(8))) } })
  const word = entry({ keys: ['Today'], dictionary: true })
  const { built, font } = fontFrom([a, sh, thin, word])
  assert.equal(font.unitsPerEm, UPM)
  assert.equal(font.ascender, ASCENDER)
  assert.equal(font.descender, DESCENDER)
  assert.equal(font.charToGlyph('a').name, `g${a.glyphNumber}`)
  assert.equal(font.charToGlyph('A').name, `g${a.glyphNumber}`, 'capitals type the same letter')
  assert.equal(font.charToGlyph(String.fromCodePoint(puaCode(sh.glyphNumber))).name, `g${sh.glyphNumber}`)
  assert.equal(font.charToGlyph(String.fromCodePoint(puaCode(word.glyphNumber))).name, `g${word.glyphNumber}`)
  assert.match(font.charToGlyph('h').name, /^box/, '"h" alone shows a box: it only finishes "sh"')
  assert.equal(font.charToGlyph('|').advanceWidth, 0)
  assert.equal(font.charToGlyph(' ').advanceWidth, UPM / 2)
  assert.equal(font.charToGlyph('i').advanceWidth, UPM, 'squares: every symbol one square wide')
  assert.deepEqual(built.report.boxes, ['d', 'h', 'o', 's', 't', 'y'], 'no one-letter s or h key, so both show boxes')
  assert.equal(built.report.words, 1)
  assert.equal(built.report.longKeys, 1)
  const gsub = font.tables.gsub
  assert.deepEqual(gsub.features.map((f) => f.tag), ['liga', 'rlig'])
  assert.deepEqual(gsub.lookups.map((l) => l.lookupType), [4, 6, 4])
  assert.equal(built.fileName, 'test-lang-squares.otf')

  const fitted = fontFrom([a, sh, thin, word], { spacing: 'fitted', gap: 0.12 }).font
  const glyphI = fitted.charToGlyph('i')
  const box = glyphI.getPath(0, 0, UPM).commands.filter((c) => c.x !== undefined).map((c) => c.x)
  const left = Math.min(...box)
  assert.ok(Math.abs(left - 0.06 * UPM) < 3, `fitted: the left margin is half the gap (${left})`)
  assert.ok(glyphI.advanceWidth < UPM * 0.25, 'fitted: a thin letter is narrow')
})

test('shared keys, phrases, "|" keys and photos are left out and listed', () => {
  next = 0
  const one = entry({ keys: ['x'] })
  const two = entry({ keys: ['X'] })
  const phrase = entry({ keys: ['good night'], dictionary: true })
  const bar = entry({ keys: ['a|b'] })
  const photo = entry({ keys: ['p'], visual: { kind: 'image', assetId: 'b' } })
  const old = entry({ keys: ['q'], visual: { kind: 'stroke', assetId: 'c' } })
  const { built, font } = fontFrom([one, two, phrase, bar, photo, old])
  const r = built.report
  assert.deepEqual(r.sharedKeys, [{ key: 'x', numbers: [one.glyphNumber, two.glyphNumber] }])
  assert.deepEqual(r.phrases, [{ number: phrase.glyphNumber, typedAs: 'good night' }])
  assert.deepEqual(r.untypeable, [{ number: bar.glyphNumber, key: 'a|b' }])
  assert.deepEqual(r.leftOut.map((l) => l.number), [photo.glyphNumber, old.glyphNumber])
  assert.equal(r.symbols, 4)
  assert.equal(font.charToGlyph('x').name, '.notdef', 'a shared key types nothing, as the app flags it')
})

test('Between words: nothing, or a mark', () => {
  next = 0
  const dot = entry({ keys: ['.'], library: 'punctuation' })
  assert.equal(fontFrom([dot], undefined, { betweenWords: { kind: 'none' } }).font.charToGlyph(' ').advanceWidth, 0)
  const marked = fontFrom([dot], undefined, { betweenWords: { kind: 'mark', entryId: dot.id } }).font.charToGlyph(' ')
  assert.ok(marked.getPath().commands.length > 0, 'the space draws the mark')
})

test('starting spacing: alphabets that vary start fitted, word glyphs start in squares', () => {
  next = 0
  const varied = [entry({ keys: ['i'], visual: { kind: 'stroke', assetId: 'a', vector: glyph(drawn([[256, 100], [256, 400]])) } }), entry({ keys: ['m'], visual: { kind: 'stroke', assetId: 'a', vector: glyph(drawn([[60, 256], [452, 256]])) } }), entry({ keys: ['o'] })]
  assert.equal(suggestSpacing(project(), varied), 'fitted')
  const words = varied.map((e) => ({ ...e, dictionary: true }))
  assert.equal(suggestSpacing(project(), words), 'squares')
})
