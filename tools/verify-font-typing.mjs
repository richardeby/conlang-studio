// Font export, typing: a built font loaded in real Chrome (HarfBuzz, the shaper Android uses too) types
// the way the Canvas does. Each string's width at 2048 px (one pixel per font unit) must equal the sum
// of the glyphs it should become, and differ from what a wrong reading would give.
// Run: node tools/verify-font-typing.mjs
import puppeteer from 'puppeteer-core'
import { parse } from 'opentype.js/dist/opentype.mjs'
import { buildFont } from '../src/font/build.ts'
import { CHROME } from './local.mjs'
import { fitStroke } from '../src/glyph/engine/geometry.mjs'

let next = 0
const stroke = (x1, y1, x2, y2) => ({
  ...fitStroke(Array.from({ length: 21 }, (_, i) => ({ x: x1 + ((x2 - x1) * i) / 20, y: y1 + ((y2 - y1) * i) / 20 }))),
  width: { baseWidth: 10, preset: 'Even', cap: 'round' },
})
// Every symbol gets its own width (fitted), so a wrong reading can't add up to the right one.
const entry = (keys, fields = {}) => {
  next += 1
  const span = 40 + next * 23
  return {
    id: `e${next}`, projectId: 'p', glyphNumber: next, status: 'known', tags: [], revision: 1, createdAt: '', updatedAt: '', keys,
    visual: { kind: 'stroke', assetId: 'x', vector: { colour: '#ffffff', strokes: [stroke(256 - span / 2, 300, 256 + span / 2, 300)] } },
    ...fields,
  }
}
const E = {
  a: entry(['a']), s: entry(['s']), sh: entry(['sh']), one: entry(['1'], { library: 'numbers' }), zero: entry(['0'], { library: 'numbers' }),
  ten: entry(['10'], { library: 'numbers' }), dot: entry(['.'], { library: 'punctuation' }),
  today: entry(['Today'], { dictionary: true }), to: entry(['to'], { dictionary: true }), o: entry(['o'], { dictionary: true }),
  dont: entry(["don't"], { dictionary: true }), night: entry(['good night'], { dictionary: true }),
}
const project = { id: 'p', name: 'Typing Check', kind: 'invented', seedDimensions: [], nextGlyphNumber: 99, createdAt: '', updatedAt: '' }
const built = buildFont(project, Object.values(E), { spacing: 'fitted', gap: 0.12 })
const font = parse(built.buffer)
const adv = (name) => {
  for (let i = 0; i < font.glyphs.length; i++) if (font.glyphs.get(i).name === name) return font.glyphs.get(i).advanceWidth
  throw new Error(`no glyph ${name}`)
}
const g = (e) => adv(`g${e.glyphNumber}`)
const box = (c) => adv(`box${c.codePointAt(0).toString(16)}`)
const SP = adv('space')
const BAR = adv('bar')

// [typed, what it must become, a wrong reading]
const CASES = [
  ['sh', [g(E.sh)], [g(E.s), box('h')]],
  ['s', [g(E.s)], [g(E.sh)]],
  ['s|h', [g(E.s), BAR, box('h')], [g(E.sh)]],
  ['SH', [g(E.sh)], [g(E.s), box('h')]],
  ['today', [g(E.today)], [box('t'), box('o'), box('d'), g(E.a), box('y')]],
  ['Today.', [g(E.today), g(E.dot)], [box('t'), box('o'), box('d'), g(E.a), box('y'), g(E.dot)]],
  ['todays', [box('t'), box('o'), box('d'), g(E.a), box('y'), g(E.s)], [g(E.today), g(E.s)]],
  ['atoday', [g(E.a), box('t'), box('o'), box('d'), g(E.a), box('y')], [g(E.a), g(E.today)]],
  ['to', [g(E.to)], [box('t'), box('o')]],
  ['to today', [g(E.to), SP, g(E.today)], [box('t'), box('o'), SP, g(E.today)]],
  ['too', [box('t'), box('o'), box('o')], [g(E.to), box('o')]],
  ['o', [g(E.o)], [box('o')]],
  ['oo', [box('o'), box('o')], [g(E.o), g(E.o)]],
  ['10', [g(E.ten)], [g(E.one), g(E.zero)]],
  ['100', [g(E.ten), g(E.zero)], [g(E.one), g(E.zero), g(E.zero)]],
  ["don't.", [g(E.dont), g(E.dot)], [box('d'), box('o'), box('n'), box("'"), box('t'), g(E.dot)]],
  // A phrase can't be typed, but its Private Use code still shows it.
  [String.fromCodePoint(0xe000 + E.night.glyphNumber), [g(E.night)], [box('d')]],
]

const sum = (list) => list.reduce((a, b) => a + b, 0)
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] })
let failures = 0
try {
  const page = await browser.newPage()
  await page.setContent('<!doctype html><body></body>')
  const widths = await page.evaluate(async (b64, texts) => {
    const face = new FontFace('Check', `url(data:font/otf;base64,${b64})`)
    await face.load()
    document.fonts.add(face)
    return texts.map((text) => {
      const span = document.createElement('span')
      span.style.cssText = 'font: 2048px Check; white-space: pre; position: absolute'
      span.textContent = text
      document.body.append(span)
      const w = span.getBoundingClientRect().width
      span.remove()
      return w
    })
  }, Buffer.from(built.buffer).toString('base64'), CASES.map(([text]) => text))
  CASES.forEach(([text, right, wrong], i) => {
    const ok = Math.abs(widths[i] - sum(right)) < 1 && Math.abs(sum(right) - sum(wrong)) >= 1
    if (!ok) failures += 1
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${JSON.stringify(text)}: ${widths[i].toFixed(1)} (right ${sum(right)}, wrong ${sum(wrong)})`)
  })
  console.log(`phrases left out: ${JSON.stringify(built.report.phrases)}`)
} finally {
  await browser.close()
}
console.log(`${CASES.length - failures}/${CASES.length} typing checks pass`)
process.exit(failures ? 1 : 0)
