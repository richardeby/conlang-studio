// Node tests for the Dictionary: starting a word from its letters (src/glyph/words.ts) and typing
// whole words (src/domain/tokenize.ts). Run: npm run test:glyph
import test from 'node:test'
import assert from 'node:assert/strict'
import { fitStroke } from '../src/glyph/engine/geometry.mjs'
import { trueExtent } from '../src/glyph/engine/snapping.mjs'
import { layoutGroups, layoutParts, WORD_FILL } from '../src/glyph/words.ts'
import { readVector } from '../src/glyph/vector.ts'
import { buildKeyTable, tokenize, tokenizeWords } from '../src/domain/tokenize.ts'

const width = (baseWidth = 8) => ({ baseWidth, preset: 'Even', cap: 'round' })
const line = (x1, y1, x2, y2, w = 8) => ({
  ...fitStroke(Array.from({ length: 41 }, (_, i) => ({ x: x1 + ((x2 - x1) * i) / 40, y: y1 + ((y2 - y1) * i) / 40 })), { smoothing: 'Normal' }),
  width: width(w),
})
const glyph = (...strokes) => ({ colour: '#f1f1f5', strokes })
// "I": one upright line. "S": a zigzag of three strokes. A high mark: a short line near the top.
const I = () => glyph(line(256, 100, 256, 412))
const S = () => glyph(line(180, 110, 330, 110), line(330, 110, 180, 400), line(180, 400, 330, 400, 12))
const HIGH = () => glyph(line(220, 90, 290, 90))

const extentOf = (strokes) => {
  const boxes = strokes.map((stroke) => trueExtent(stroke)).filter(Boolean)
  return {
    x0: Math.min(...boxes.map((b) => b.minX)),
    x1: Math.max(...boxes.map((b) => b.maxX)),
    y0: Math.min(...boxes.map((b) => b.minY)),
    y1: Math.max(...boxes.map((b) => b.maxY)),
  }
}
let pieceNumber = 0
const piece = () => `p${++pieceNumber}`

test('two letters go side by side, in order, inside the square, and Glyph Pad accepts the result', () => {
  const word = layoutParts([I(), S()], piece)
  assert.equal(word.strokes.length, 4)
  const first = extentOf(word.strokes.slice(0, 1))
  const second = extentOf(word.strokes.slice(1))
  assert.ok(first.x1 < second.x0, `I ends at ${first.x1}, S starts at ${second.x0}`)
  const all = extentOf(word.strokes)
  assert.ok(all.x0 >= 512 * (1 - WORD_FILL) / 2 - 1 && all.x1 <= 512 - (512 * (1 - WORD_FILL)) / 2 + 1, JSON.stringify(all))
  assert.ok(readVector(word), 'passes Glyph Pad’s own checks')
})

test('a word is made from copies: the letters themselves are not changed', () => {
  const letters = [I(), S()]
  const before = JSON.stringify(letters)
  const word = layoutParts(letters, piece)
  assert.equal(JSON.stringify(letters), before)
  // and changing the word afterwards cannot reach the letters either
  word.strokes[1].knots[0].x += 50
  assert.equal(JSON.stringify(letters), before)
})

test('each letter of two or more strokes is one piece; one-stroke letters need none', () => {
  const word = layoutParts([I(), S(), S()], piece)
  const pieces = word.strokes.map((stroke) => stroke.piece)
  assert.equal(pieces[0], undefined, 'the one-stroke I has no piece')
  assert.ok(pieces[1] && pieces[1] === pieces[2] && pieces[2] === pieces[3], 'the first S is one piece')
  assert.ok(pieces[4] && pieces[4] === pieces[5] && pieces[5] === pieces[6], 'the second S is one piece')
  assert.notEqual(pieces[1], pieces[4], 'two letters, two pieces')
})

test('line widths are kept (the same pen as the letters), and marks keep their height', () => {
  const word = layoutParts([HIGH(), S(), I(), S()], piece)
  assert.deepEqual(
    word.strokes.map((stroke) => stroke.width.baseWidth),
    [8, 8, 8, 12, 8, 8, 8, 12],
  )
  const high = extentOf(word.strokes.slice(0, 1))
  const tall = extentOf(word.strokes.slice(4, 5))
  assert.ok(high.y0 < 256 && high.y1 < 256, 'the high mark is still in the top half')
  assert.ok(Math.abs((tall.y0 + tall.y1) / 2 - 256) < 2, 'the centred I is still centred')
})

test('a long row is scaled down to fit; one part is copied exactly as drawn', () => {
  const many = Array.from({ length: 10 }, () => S())
  const row = extentOf(layoutParts(many, piece).strokes)
  assert.ok(row.x0 > 0 && row.x1 < 512 && row.x1 - row.x0 > 300, JSON.stringify(row))
  const single = layoutParts([S()], piece)
  assert.deepEqual(extentOf(single.strokes), extentOf(S().strokes))
  assert.ok(single.strokes.every((stroke) => stroke.piece === single.strokes[0].piece))
})

test('Add letters: one stroke list per part, in order, empty parts kept as empty lists', () => {
  const groups = layoutGroups([S(), glyph(), I()], piece)
  assert.deepEqual(groups.map((group) => group.length), [3, 0, 1])
  const flat = layoutParts([S(), glyph(), I()], piece)
  assert.equal(flat.strokes.length, 4)
  // one added letter is a full-size copy, exactly where it was drawn ("full size on top")
  const [one] = layoutGroups([S()], piece)
  assert.deepEqual(extentOf(one), extentOf(S().strokes))
})

test('parts with nothing drawn are skipped; nothing at all gives an empty drawing', () => {
  assert.equal(layoutParts([glyph(), I()], piece).strokes.length, 1)
  assert.equal(layoutParts([], piece).strokes.length, 0)
})

// ---------- typing ----------
const entry = (id, keys, dictionary = false) => ({ id, keys, dictionary, tags: [] })
const letters = buildKeyTable(['t', 'h', 'e', 'r', 'c', 'a'].map((key) => entry(`L-${key}`, [key])))
const words = buildKeyTable([entry('W-the', ['the'], true), entry('W-is', ['is'], true)])

test('a whole word typed as a dictionary word becomes that word, capitals ignored', () => {
  assert.deepEqual(tokenizeWords('the', letters, words), [{ text: 'the', status: 'mapped', entryIds: ['W-the'], word: true }])
  assert.equal(tokenizeWords('THE', letters, words)[0].entryIds[0], 'W-the')
  assert.equal(tokenizeWords('The', letters, words)[0].word, true)
})

test('anything else is spelled with the letters: whole words only', () => {
  const there = tokenizeWords('there', letters, words)
  assert.deepEqual(there.map((token) => token.entryIds[0]), ['L-t', 'L-h', 'L-e', 'L-r', 'L-e'])
  assert.ok(there.every((token) => !token.word))
  const mixed = tokenizeWords('the cat', letters, words)
  assert.deepEqual(mixed.map((token) => token.entryIds[0] ?? token.text), ['W-the', 'L-c', 'L-a', 'L-t'])
  assert.equal(tokenizeWords('x', letters, words)[0].status, 'unmapped')
})

test('two words typed the same are ambiguous, never guessed; no dictionary means no change', () => {
  const twice = buildKeyTable([entry('W1', ['so'], true), entry('W2', ['so'], true)])
  const token = tokenizeWords('so', letters, twice)[0]
  assert.equal(token.status, 'ambiguous')
  assert.deepEqual(token.entryIds, ['W1', 'W2'])
  assert.deepEqual(tokenizeWords('the cat', letters, new Map()), tokenize('the cat', letters))
})
