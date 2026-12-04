/**
 * Numbers and Punctuation, end to end with real input: two more kinds of single symbol beside letters
 * and words. Touch at the folded phone's size, mouse and keys on the laptop, and the Library header at
 * every size.
 *   node tools/verify-libraries.mjs        (needs the dev server: npx vite --port 5174)
 *
 * Checked here:
 * - numbers count 0-9: typing 25 gives the 2 then the 5, and Numbers are listed in counting order;
 * - punctuation is both kinds (English marks and a script's own): any mark can be made and typed, and
 *   a word with a mark typed against it ("Today.") is still the word;
 * - between words: a space, a mark or nothing (the Between words choice);
 * - four Library tabs, each adding into itself, their own rows in the Quick Alphabet, and they work
 *   like letters everywhere (Duplicate, Add letters, words and phrases).
 */
import puppeteer from 'puppeteer-core'
import path from 'node:path'

import { CHROME } from './local.mjs'
const URL = process.env.CONLANG_URL ?? 'http://127.0.0.1:5174'
const SHOTS = process.env.SHOTS
const results = []
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== '' ? ` — ${detail}` : ''}`)
}

// ---------- helpers (as in verify-dictionary: a person's pace, real taps) ----------

async function find(page, selector, wanted) {
  const handle = await page.evaluateHandle(
    (sel, w) => [...document.querySelectorAll(sel)].find((n) => (n.textContent ?? '').trim().includes(w)) ?? null,
    selector,
    wanted,
  )
  const element = handle.asElement()
  if (!element) throw new Error(`Could not find ${selector} containing "${wanted}"`)
  return element
}

/** Tap (touch) or click (mouse), whichever this page uses, after a human pause. */
async function press(page, selectorOrElement, wanted) {
  await wait(page.touch ? 350 : 60)
  const element =
    typeof selectorOrElement === 'string'
      ? wanted
        ? await find(page, selectorOrElement, wanted)
        : await page.waitForSelector(selectorOrElement, { timeout: 5000 })
      : selectorOrElement
  if (page.touch) await element.tap()
  else await element.click()
  await wait(page.touch ? 250 : 60)
}

const exists = (page, selector) => page.$(selector).then(Boolean)
const count = (page, selector) => page.$$eval(selector, (nodes) => nodes.length)
const text = (page, selector) => page.$eval(selector, (n) => n.textContent.trim()).catch(() => '')
const texts = (page, selector) => page.$$eval(selector, (nodes) => nodes.map((n) => n.textContent.trim()))

async function newPage(browser, size) {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  page.touch = !!size.touch
  await page.setViewport({ width: size.width, height: size.height, deviceScaleFactor: 2, hasTouch: page.touch, isMobile: false })
  page.on('pageerror', (error) => check(`no page errors (${size.width}x${size.height})`, false, error.message))
  page.on('dialog', (dialog) => void dialog.accept())
  await page.goto(URL, { waitUntil: 'networkidle0' })
  await page.waitForSelector('.app')
  return { context, page }
}

async function newProject(page, name) {
  await page.click('.mini-add')
  await page.waitForSelector('.modal input.input')
  await page.type('.modal input.input', name)
  await page.click('.modal .btn.primary')
  await page.waitForFunction((n) => document.querySelector('.top-project-name')?.textContent.trim() === n, {}, name)
}

async function readStore(page, store) {
  return page.evaluate(
    (name) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('conlang-studio')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const request = open.result.transaction(name).objectStore(name).getAll()
          request.onsuccess = () => {
            const rows = request.result.map((row) => {
              const copy = { ...row }
              delete copy.blob
              return copy
            })
            open.result.close()
            resolve(rows)
          }
          request.onerror = () => reject(request.error)
        }
      }),
    store,
  )
}

async function currentProject(page) {
  const name = await text(page, '.top-project-name')
  return (await readStore(page, 'projects')).find((p) => p.name === name && !p.deletedAt)
}

async function liveEntries(page) {
  await wait(250) // writes start at once; give the last one a moment to land
  const project = await currentProject(page)
  return (await readStore(page, 'entries'))
    .filter((e) => !e.deletedAt && project && e.projectId === project.id)
    .sort((a, b) => a.glyphNumber - b.glyphNumber)
}

const canvasBox = async (page) => (await page.$('.ge-canvas')).boundingBox()
const at = (box, gx, gy) => ({ x: box.x + (gx / 512) * box.width, y: box.y + (gy / 512) * box.height })
const linePoints = (x1, y1, x2, y2, n = 30) => Array.from({ length: n + 1 }, (_, i) => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n])

async function drag(page, box, points) {
  const screen = points.map(([gx, gy]) => at(box, gx, gy))
  if (page.touch) {
    await page.touchscreen.touchStart(screen[0].x, screen[0].y)
    for (const p of screen.slice(1)) await page.touchscreen.touchMove(p.x, p.y)
    await page.touchscreen.touchEnd()
    await wait(450)
  } else {
    await page.mouse.move(screen[0].x, screen[0].y)
    await page.mouse.down()
    for (const p of screen.slice(1)) await page.mouse.move(p.x, p.y)
    await page.mouse.up()
    await wait(80)
  }
}

async function useTool(page, name) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await press(page, `.ge-tool[data-tool="${name}"]`)
    if (await page.waitForSelector(`.ge-tool.on[data-tool="${name}"]`, { timeout: 1500 }).catch(() => null)) return
  }
  throw new Error(`could not switch to ${name}`)
}

/** On the phone a symbol's details are a sheet over the library; close it as a person would. */
async function closeSheet(page) {
  if (await exists(page, '.inspector.open .insp-close')) {
    const covering = await page.evaluate(() => {
      const target = document.querySelector('.lib-head') ?? document.body
      const r = target.getBoundingClientRect()
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return !target.contains(top)
    })
    if (covering) await press(page, '.insp-close')
  }
}

const editorStrokes = (page) => page.evaluate(() => window.__glyphEditor.model.glyph.strokes)

async function saveDrawing(page) {
  await press(page, '.ge-head .btn', 'Save')
  await page.waitForFunction(() => !document.querySelector('.ge'), { timeout: 8000 })
  await wait(200)
}

/** Draws from straight lines in the open Library tab, as a person would, and gives it what it is typed as. */
async function drawHere(page, lines, key, expectTitle) {
  await closeSheet(page)
  await press(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.ge-canvas')
  const title = await text(page, '.ge-title h2')
  if (expectTitle) check(`the editor is titled "${expectTitle}"`, title === expectTitle, title)
  await useTool(page, 'line')
  const box = await canvasBox(page)
  for (const [x1, y1, x2, y2] of lines) await drag(page, box, linePoints(x1, y1, x2, y2))
  await saveDrawing(page)
  const toast = await text(page, '.toast')
  await page.waitForSelector('[data-testid=key-input]')
  await press(page, '[data-testid=key-input]')
  await page.type('[data-testid=key-input]', key)
  await page.keyboard.press('Enter')
  await wait(150)
  return toast
}

async function goTo(page, view) {
  await press(page, '.rail-nav button', view)
  await wait(200)
}

async function setSection(page, section) {
  await closeSheet(page)
  await press(page, `[data-testid=section-${section}]`)
  await page.waitForSelector(`[data-testid=section-${section}][aria-selected="true"]`)
}

const tabCount = (page, section) => page.$eval(`[data-testid=section-${section}] .seg-count`, (n) => Number(n.textContent))
const cardKeys = (page) => page.$$eval('.lib-grid .sym-card', (cards) => cards.map((c) => c.querySelector('.key-chip')?.textContent.trim() ?? ''))

/** Every header control inside the screen, the four tabs on one line, nothing scrolling sideways. */
async function headerFits(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth
    const head = document.querySelector('.lib-head').getBoundingClientRect()
    const items = [...document.querySelectorAll('.lib-head > *, .lib-actions > *, .lib-sections .seg-btn')].filter(
      (el) => el.getBoundingClientRect().width > 0,
    )
    const outside = items.filter((el) => {
      const r = el.getBoundingClientRect()
      return r.right > Math.min(vw, head.right) + 0.5 || r.left < head.left - 0.5 || r.height > 44
    })
    const tops = [...document.querySelectorAll('.lib-sections .seg-btn')].map((el) => Math.round(el.getBoundingClientRect().top))
    // Buttons on the same line must not overlap one another.
    const boxes = [...document.querySelectorAll('.lib-actions > *')].map((el) => el.getBoundingClientRect())
    const overlap = boxes.some((a, i) => boxes.some((b, j) => j > i && a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1))
    return {
      overflowX: document.documentElement.scrollWidth - vw,
      outside: outside.map((el) => el.className || el.tagName),
      tabsOneLine: new Set(tops).size === 1 && tops.length === 4,
      overlap,
      height: Math.round(head.height),
    }
  })
}

const fine = (f) => f.overflowX <= 0 && !f.outside.length && f.tabsOneLine && !f.overlap

async function sampleTokens(page) {
  await wait(500)
  const sample = (await readStore(page, 'samples')).filter((s) => !s.deletedAt).at(-1)
  return (sample?.tokens ?? []).map((t) => (t.kind === 'entry' ? t.entryId : t.kind))
}

// ---------- the runs ----------

async function foldedRun(browser) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  await newProject(page, 'Count Script')

  // Two letters first, in the Alphabet: t and o.
  await drawHere(page, [[150, 110, 360, 110], [256, 110, 256, 410]], 't', 'Draw a symbol')
  await drawHere(page, [[170, 170, 340, 170], [340, 170, 340, 340], [340, 340, 170, 340], [170, 340, 170, 170]], 'o')
  const [T, O] = await liveEntries(page)
  check('two letters in the Alphabet, with no library set', !T.library && !O.library && (await tabCount(page, 'alphabet')) === 2)

  // Numbers: empty to begin with, says how to start; Draw there makes a number.
  await setSection(page, 'numbers')
  check('Numbers: empty, says how to start (paper ones: Import image, then Redraw)', (await text(page, '[data-testid=numbers-empty]')).includes('Import image'))
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'lib-numbers-empty-folded.png') })
  const added5 = await drawHere(page, [[180, 120, 330, 120], [180, 120, 180, 250], [180, 250, 330, 330]], '5', 'Draw a number')
  check('the toast says it was added as a number', added5.startsWith('Added number #003'), added5)
  check('its details are headed Number #003, with the Typed as hint for digits', (await text(page, '.insp-head h2')) === 'Number #003' && (await text(page, '[data-testid=typed-as-hint]')).includes('counting order'))
  await drawHere(page, [[180, 140, 330, 140], [330, 140, 180, 380], [180, 380, 340, 380]], '2', 'Draw a number')
  await closeSheet(page)
  let all = await liveEntries(page)
  const five = all.find((e) => e.keys?.[0] === '5')
  const two = all.find((e) => e.keys?.[0] === '2')
  check('both are numbers (library: numbers), the letters untouched', five?.library === 'numbers' && two?.library === 'numbers' && all.filter((e) => !e.library).length === 2)
  check('Numbers are listed in counting order: 2 then 5, though 5 was made first', JSON.stringify(await cardKeys(page)) === '["2","5"]', JSON.stringify(await cardKeys(page)))
  check('the tabs count 2 letters and 2 numbers', (await tabCount(page, 'alphabet')) === 2 && (await tabCount(page, 'numbers')) === 2)
  // Found while building this: the Quick Alphabet ran past the rail and covered the tabs, so a tap
  // on Punctuation landed on a number tile. Each tab must be the thing under a finger at its middle.
  const covered = await page.evaluate(() =>
    [...document.querySelectorAll('.lib-sections .seg-btn')]
      .filter((tab) => {
        const r = tab.getBoundingClientRect()
        return !tab.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })
      .map((tab) => tab.dataset.testid),
  )
  check('folded: nothing covers the Library tabs (the Quick Alphabet stays in the rail)', !covered.length, JSON.stringify(covered))
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'lib-numbers-folded.png') })

  // Punctuation: a full stop, typed as "."
  await setSection(page, 'punctuation')
  check('Punctuation: empty, says how to start', await exists(page, '[data-testid=punctuation-empty]'))
  const addedDot = await drawHere(page, [[246, 380, 266, 400]], '.', 'Draw a mark')
  check('the toast says it was added as a mark, the details say Mark #005', addedDot.startsWith('Added mark #005') && (await text(page, '.insp-head h2')) === 'Mark #005', addedDot)
  await closeSheet(page)
  const dot = (await liveEntries(page)).find((e) => e.keys?.[0] === '.')
  check('the mark is stored with library: punctuation', dot?.library === 'punctuation')
  const options = await page.$$eval('[data-testid=between-words] option', (n) => n.map((o) => o.value))
  check(
    'Between words is on the Punctuation tab: Space to begin with, then Nothing, then each mark',
    (await page.$eval('[data-testid=between-words]', (s) => s.value)) === 'space' && JSON.stringify(options) === JSON.stringify(['space', 'none', `mark:${dot.id}`]),
    JSON.stringify(options),
  )
  const fitsPunct = await headerFits(page)
  check('folded: the Punctuation header fits (tabs on one line, buttons below)', fine(fitsPunct), JSON.stringify(fitsPunct))
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'lib-punctuation-folded.png') })

  // A word from the letters: the picker has the Numbers and Punctuation tabs too.
  await setSection(page, 'dictionary')
  await press(page, '[data-testid=new-word]')
  await page.waitForSelector('[data-testid=word-maker]')
  const pickTabs = await page.$$eval('.maker-tabs .seg-btn', (n) => n.map((b) => b.dataset.tab))
  check('the picker offers Letters, Numbers, Punctuation and Words', JSON.stringify(pickTabs) === '["letters","numbers","punctuation","words"]', JSON.stringify(pickTabs))
  await press(page, '.maker-tabs .seg-btn[data-tab=numbers]')
  check('its Numbers tab lists the numbers in counting order', JSON.stringify(await texts(page, '.maker-tile .pal-key')) === '["2","5"]')
  await press(page, '.maker-tabs .seg-btn[data-tab=letters]')
  const tiles = await page.$$('.maker-tile')
  await press(page, tiles[0])
  await press(page, tiles[1])
  await press(page, '[data-testid=maker-start]')
  await page.waitForSelector('.ge-canvas')
  await saveDrawing(page)
  await page.waitForSelector('[data-testid=key-input]')
  await press(page, '[data-testid=key-input]')
  await page.type('[data-testid=key-input]', 'to')
  await page.keyboard.press('Enter')
  await wait(200)
  await closeSheet(page)
  const word = (await liveEntries(page)).find((e) => e.dictionary)
  check('the word "to" is in the Dictionary, made from t and o', word && JSON.stringify(word.derivedFrom) === JSON.stringify([T.id, O.id]))

  // Canvas: "to." is the word then the full stop; "25" is the 2 then the 5.
  await goTo(page, 'Canvas')
  await page.waitForSelector('.type-bar input')
  await press(page, '.type-bar input')
  await page.type('.type-bar input', 'to.')
  await wait(150)
  check('typing "to." previews the word, then the mark', JSON.stringify(await page.$$eval('.type-preview .preview-token', (n) => n.map((x) => x.className.replace('preview-token ', '')))) === '["mapped word","mapped"]')
  await page.keyboard.press('Space')
  await page.type('.type-bar input', '25')
  await page.keyboard.press('Space')
  let ids = await sampleTokens(page)
  check('"to." → the word and the full stop; "25" → the 2 and the 5', JSON.stringify(ids) === JSON.stringify([word.id, dot.id, 'break', two.id, five.id, 'break']), JSON.stringify(ids))
  check('with Between words on Space, each break is a space', (await count(page, '.script-line .token-break.space')) === 2)

  // The Quick Alphabet: letters, then a Numbers row and a Punctuation row.
  const groups = await page.$$eval('.palette-group', (n) => n.map((g) => `${g.dataset.group}:${g.querySelectorAll('.pal-tile:not(.pal-add)').length}`))
  check('the Quick Alphabet has letters, then Numbers, then Punctuation rows', JSON.stringify(groups) === '["alphabet:2","numbers:2","punctuation:1"]', JSON.stringify(groups))
  check('…headed Numbers and Punctuation, the count is all 5', JSON.stringify(await texts(page, '.palette-sub')) === '["Numbers","Punctuation"]' && (await text(page, '.palette-head .count')) === '5')
  const tapFive = await find(page, '.palette-group[data-group=numbers] .pal-tile', '5')
  await press(page, tapFive)
  ids = await sampleTokens(page)
  check('tapping the 5 tile writes the 5', ids.at(-1) === five.id, JSON.stringify(ids))
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'canvas-space-folded.png') })

  // Between words: the full stop. Every break is now drawn as that mark.
  await goTo(page, 'Library')
  await setSection(page, 'punctuation')
  await page.select('[data-testid=between-words]', `mark:${dot.id}`)
  await wait(300)
  let project = await currentProject(page)
  check('the choice is saved on the project', JSON.stringify(project.betweenWords) === JSON.stringify({ kind: 'mark', entryId: dot.id }), JSON.stringify(project.betweenWords))
  await goTo(page, 'Canvas')
  check('the Canvas draws each break as the full stop', (await count(page, '.script-line .token-break.mark .token-glyph')) === 2)
  check('…while the sample still holds plain word breaks', JSON.stringify((await sampleTokens(page)).filter((t) => t === 'break').length) === '2')
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'canvas-mark-folded.png') })

  // Between words: nothing.
  await goTo(page, 'Library')
  await setSection(page, 'punctuation')
  await page.select('[data-testid=between-words]', 'none')
  await wait(300)
  project = await currentProject(page)
  await goTo(page, 'Canvas')
  check('Nothing: saved, and each break takes almost no room', project.betweenWords?.kind === 'none' && (await count(page, '.script-line .token-break.none')) === 2 &&
    (await page.$eval('.script-line .token-break.none', (n) => n.getBoundingClientRect().width)) <= 8)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'canvas-none-folded.png') })

  // Back to a space for the rest.
  await goTo(page, 'Library')
  await setSection(page, 'punctuation')
  await page.select('[data-testid=between-words]', 'space')
  await wait(200)

  // Made in the wrong tab: move the letter o to Numbers, and back.
  await setSection(page, 'alphabet')
  const oCard = await find(page, '.lib-grid .sym-card', 'o')
  await press(page, oCard)
  await page.waitForSelector('[data-testid=move-section]')
  await page.select('[data-testid=move-section]', 'numbers')
  await wait(300)
  const movedO = (await liveEntries(page)).find((e) => e.id === O.id)
  check('moving o to Numbers: stored as a number, drawing and revision unchanged', movedO.library === 'numbers' && movedO.revision === O.revision && JSON.stringify(movedO.visual) === JSON.stringify(O.visual))
  check('…the Library follows to Numbers, where o comes last (no value yet)', (await exists(page, '[data-testid=section-numbers][aria-selected="true"]')) && JSON.stringify(await cardKeys(page)) === '["2","5","o"]', JSON.stringify(await cardKeys(page)))
  await page.select('[data-testid=move-section]', 'alphabet')
  await wait(300)
  const back = (await liveEntries(page)).find((e) => e.id === O.id)
  check('…and back to the Alphabet: the field is gone again', !('library' in back) && (await exists(page, '[data-testid=section-alphabet][aria-selected="true"]')))
  await closeSheet(page)

  // Duplicate a number: the copy is a number too.
  await setSection(page, 'numbers')
  await press(page, await find(page, '.lib-grid .sym-card', '5'))
  await page.waitForSelector('[data-testid=duplicate]')
  await press(page, '[data-testid=duplicate]')
  await page.waitForFunction(() => document.querySelectorAll('.lib-grid .sym-card').length === 3, { timeout: 8000 })
  const copy = (await liveEntries(page)).at(-1)
  check('Duplicate of the 5: a number, made from the 5', copy.library === 'numbers' && JSON.stringify(copy.derivedFrom) === JSON.stringify([five.id]) && (await text(page, '.insp-head h2')).startsWith('Number #'))
  await closeSheet(page)

  // The Library remembers the tab after a reload.
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.lib-head')
  check('after a reload the Library opens on Numbers again', await exists(page, '[data-testid=section-numbers][aria-selected="true"]'))

  // Reference: its own Numbers and Punctuation sections.
  await goTo(page, 'Reference')
  check('Reference has Numbers and Punctuation sections', (await exists(page, '[data-testid=ref-numbers]')) && (await exists(page, '[data-testid=ref-punctuation]')))
  check('…and counts them: 2 symbols · 3 numbers · 1 mark · 1 word', (await text(page, '.reference-main .lib-head .count')) === '2 symbols · 3 numbers · 1 mark · 1 word', await text(page, '.reference-main .lib-head .count'))
  await context.close()
}

async function laptopRun(browser) {
  const { context, page } = await newPage(browser, { width: 1366, height: 657, touch: false })
  await newProject(page, 'Laptop Count')
  await drawHere(page, [[200, 120, 200, 400]], 'a')
  await drawHere(page, [[160, 260, 340, 260], [250, 170, 250, 350]], 'b')
  await setSection(page, 'numbers')
  await drawHere(page, [[256, 110, 256, 410]], '1', 'Draw a number')
  await setSection(page, 'punctuation')
  await drawHere(page, [[200, 140, 300, 140], [300, 140, 256, 300], [256, 380, 258, 392]], '?', 'Draw a mark')
  const [A, B, ONE, Q] = await liveEntries(page)
  check('laptop: a, b, the number 1 and the mark ?', ONE.library === 'numbers' && Q.library === 'punctuation' && !A.library && !B.library)
  const fits = await headerFits(page)
  check('laptop: the Punctuation header fits', fine(fits), JSON.stringify(fits))
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'lib-punctuation-laptop.png') })

  // Add letters brings in a number too: a new letter made from b and the 1.
  await setSection(page, 'alphabet')
  await press(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.ge-canvas')
  await press(page, '[data-testid=ge-add-letters]')
  await page.waitForSelector('[data-testid=letter-picker]')
  const pickTabs = await page.$$eval('[data-testid=letter-picker] .maker-tabs .seg-btn', (n) => n.map((b) => b.dataset.tab))
  check('laptop: Add letters offers Letters, Numbers, Punctuation and Words', JSON.stringify(pickTabs) === '["letters","numbers","punctuation","words"]', JSON.stringify(pickTabs))
  await page.click('[data-testid=letter-picker] .maker-type input')
  await page.type('[data-testid=letter-picker] .maker-type input', 'b1')
  await page.keyboard.press('Enter')
  await wait(100)
  check('laptop: typing "b1" picks the b and the 1', (await text(page, '[data-testid=picker-add]')) === 'Add 2')
  await press(page, '[data-testid=picker-add]')
  await wait(200)
  check('laptop: both come in, picked', (await editorStrokes(page)).length === 3)
  await saveDrawing(page)
  const made = (await liveEntries(page)).at(-1)
  check('laptop: saved in the Alphabet, made from b and the 1', !made.library && !made.dictionary && JSON.stringify(made.derivedFrom) === JSON.stringify([B.id, ONE.id]))

  // Canvas: no words yet, so "ab?" spells a, b and the mark; Replace with… lists every tab.
  await goTo(page, 'Canvas')
  await page.click('.type-bar input')
  await page.type('.type-bar input', 'ab?1')
  await page.keyboard.press('Enter')
  const ids = await sampleTokens(page)
  check('laptop: "ab?1" → a, b, the ? mark, the 1', JSON.stringify(ids) === JSON.stringify([A.id, B.id, Q.id, ONE.id]), JSON.stringify(ids))
  await page.click('.script-line .token .token-main')
  await press(page, '.selection-bar .btn', 'Replace with')
  await page.waitForSelector('.picker-group-head')
  check('laptop: Replace with… lists Alphabet, Numbers and Punctuation', (await texts(page, '.picker-group-head')).join(',') === 'Alphabet,Numbers,Punctuation', (await texts(page, '.picker-group-head')).join(','))
  await press(page, '.modal .icon-btn')
  await context.close()
}

async function layoutRun(browser) {
  const sizes = [
    { label: 'folded app', width: 475, height: 661, touch: true },
    { label: 'folded Chrome tab', width: 475, height: 605, touch: true },
    { label: 'unfolded app', width: 932, height: 616, touch: true },
    { label: 'unfolded Chrome tab', width: 932, height: 520, touch: true },
    { label: 'unfolded portrait', width: 704, height: 845, touch: true },
    { label: 'laptop', width: 1366, height: 657, touch: false },
  ]
  for (const size of sizes) {
    const { context, page } = await newPage(browser, size)
    await newProject(page, 'Layout')
    const seen = {}
    for (const section of ['alphabet', 'numbers', 'punctuation', 'dictionary']) {
      await setSection(page, section)
      seen[section] = await headerFits(page)
    }
    const bad = Object.entries(seen).filter(([, f]) => !fine(f))
    check(`layout ${size.label} ${size.width}x${size.height}: all four Library headers fit`, !bad.length, JSON.stringify(bad.length ? bad : Object.fromEntries(Object.entries(seen).map(([k, f]) => [k, f.height]))))
    if (SHOTS) {
      await setSection(page, 'punctuation')
      await page.screenshot({ path: path.join(SHOTS, `layout-${size.width}x${size.height}.png`) })
    }
    await context.close()
  }
}

async function main() {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] })
  try {
    // ONLY=foldedRun (comma-separated names) runs just those, while working on one part.
    const only = process.env.ONLY?.split(',')
    for (const run of [layoutRun, foldedRun, laptopRun]) {
      if (!only || only.includes(run.name)) await run(browser)
    }
  } catch (error) {
    check('run finished', false, error.stack ?? String(error))
  } finally {
    await browser.close()
  }
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  process.exit(failed.length ? 1 : 0)
}

main()
