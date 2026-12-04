// Node tests for Numbers and Punctuation: which tab a symbol sits in, counting order, and typing
// with marks against words. Run: npm run test:glyph
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  alphabetOf,
  byCount,
  entryLabel,
  inSection,
  numbersOf,
  punctuationOf,
  sectionOf,
  symbolsOf,
} from '../src/domain/dictionary.ts'
import { buildKeyTable, peel, tokenizeWords } from '../src/domain/tokenize.ts'

let n = 0
const sym = (keys, extra = {}) => ({ id: `e${++n}`, glyphNumber: n, keys, tags: [], ...extra })
const letter = (key) => sym([key])
const number = (key) => sym(key === undefined ? [] : [key], { library: 'numbers' })
const mark = (key) => sym([key], { library: 'punctuation' })
const word = (key) => sym([key], { dictionary: true })

test('each symbol sits in one tab; words are never letters, numbers or marks', () => {
  const a = letter('a')
  const five = number('5')
  const stop = mark('.')
  const today = word('today')
  const all = [a, five, stop, today]
  assert.deepEqual(all.map(sectionOf), ['alphabet', 'numbers', 'punctuation', 'dictionary'])
  assert.deepEqual(alphabetOf(all), [a])
  assert.deepEqual(numbersOf(all), [five])
  assert.deepEqual(punctuationOf(all), [stop])
  assert.deepEqual(symbolsOf(all), [a, five, stop], 'typing spells with letters, numbers and marks')
  // an older record, or anything unexpected in the field, stays in the Alphabet
  assert.equal(sectionOf(sym(['b'], { library: 'shapes' })), 'alphabet')
})

test('Numbers are listed in counting order, not the order they were made', () => {
  const made = [number('5'), number('10'), number('2'), number(), number('0'), number('1')]
  const listed = inSection(made, 'numbers').map((entry) => entry.keys[0] ?? '(none)')
  assert.deepEqual(listed, ['0', '1', '2', '5', '10', '(none)'], 'a number with no value yet goes last')
  assert.equal(made[0].keys[0], '5', 'the list given is not reordered in place')
  assert.ok(byCount(number('9'), number('10')) < 0, '9 before 10, not as text')
})

test('labels name the tab: Glyph, Number, Mark, Word', () => {
  assert.match(entryLabel(sym(['a'], { glyphNumber: 1 })), /^Glyph #001$/)
  assert.match(entryLabel(sym(['5'], { glyphNumber: 49, library: 'numbers' })), /^Number #049$/)
  assert.match(entryLabel(sym(['.'], { glyphNumber: 50, library: 'punctuation' })), /^Mark #050$/)
  assert.match(entryLabel(sym(['is'], { glyphNumber: 36, dictionary: true })), /^Word #036$/)
})

// ---------- typing ----------
const letters = ['t', 'o', 'd', 'a', 'y', 'h', 'e', 'r', 'i', 's', 'n'].map(letter)
const digits = ['0', '1', '2', '5'].map(number)
const ten = number('10')
const marks = [mark('.'), mark(','), mark('"'), mark("'"), mark('~')]
const words = [word('today'), word('is'), word('the'), word("don't")]
const table = buildKeyTable([...letters, ...digits, ten, ...marks])
const wordTable = buildKeyTable(words)
const keyOf = new Map([...letters, ...digits, ten, ...marks, ...words].map((entry) => [entry.id, entry.keys[0]]))
const typed = (input) => tokenizeWords(input, table, wordTable).map((token) => (token.status === 'mapped' ? `${token.word ? 'W:' : ''}${keyOf.get(token.entryIds[0])}` : `?${token.text}`))

test('peel splits off punctuation at either end, never letters or digits', () => {
  assert.deepEqual(peel('Today.'), { lead: '', core: 'Today', trail: '.' })
  assert.deepEqual(peel('“Is”'), { lead: '“', core: 'Is', trail: '”' })
  assert.deepEqual(peel('25.'), { lead: '', core: '25', trail: '.' })
  assert.deepEqual(peel('...'), { lead: '...', core: '', trail: '' })
  assert.deepEqual(peel("don't"), { lead: '', core: "don't", trail: '' })
})

test('a word with punctuation typed against it is still the word, then the mark', () => {
  assert.deepEqual(typed('Today.'), ['W:today', '.'])
  assert.deepEqual(typed('"Is,'), ['"', 'W:is', ','])
  assert.deepEqual(typed('today.. is~'), ['W:today', '.', '.', 'W:is', '~'])
})

test('a mark not made yet is flagged, and the word is still found', () => {
  assert.deepEqual(typed('Today?'), ['W:today', '??'])
})

test('a word typed with its own punctuation matches whole first', () => {
  assert.deepEqual(typed("don't"), ["W:don't"])
})

test('whole words only, still: "there." is spelled, not "the" + "re."', () => {
  assert.deepEqual(typed('there.'), ['t', 'h', 'e', 'r', 'e', '.'])
})

test('numbers spell digit by digit; a symbol typed as 10 wins over 1 then 0', () => {
  assert.deepEqual(typed('25'), ['2', '5'])
  assert.deepEqual(typed('10'), ['10'])
  assert.deepEqual(typed('2015'), ['2', '0', '1', '5'], 'no 10 inside 2015: the 1 is followed by 5')
  assert.deepEqual(typed('1015'), ['10', '1', '5'], 'longest match from the left')
  assert.deepEqual(typed('Today 25.'), ['W:today', '2', '5', '.'])
})
