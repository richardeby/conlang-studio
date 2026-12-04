/**
 * The Dictionary, end to end with real input: a library of words and phrases beside the alphabet.
 * Touch at the folded phone's size, mouse and keys on the laptop, and the layout at every size.
 *   node tools/verify-dictionary.mjs        (needs the dev server: npx vite --port 5174)
 *
 * The rules checked here:
 * - a word is built from copies of its letters, reshaped in the normal drawing editor; changing it
 *   never changes the letters;
 * - meaning, pronunciation, word type, notes and example sentences start blank (nothing filled in);
 * - phrases sit in the same dictionary and are built from dictionary words;
 * - typing a whole word that is in the dictionary puts in the word, anything else the letters.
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

// ---------- helpers (as in verify-glyph-editor: a person's pace, real taps) ----------

async function find(page, selector, text) {
  const handle = await page.evaluateHandle(
    (sel, wanted) => [...document.querySelectorAll(sel)].find((n) => (n.textContent ?? '').trim().includes(wanted)) ?? null,
    selector,
    text,
  )
  const element = handle.asElement()
  if (!element) throw new Error(`Could not find ${selector} containing "${text}"`)
  return element
}

/** Tap (touch) or click (mouse), whichever this page uses, after a human pause. */
async function press(page, selectorOrElement, text) {
  await wait(page.touch ? 350 : 60)
  const element =
    typeof selectorOrElement === 'string'
      ? text
        ? await find(page, selectorOrElement, text)
        : await page.waitForSelector(selectorOrElement, { timeout: 5000 })
      : selectorOrElement
  if (page.touch) await element.tap()
  else await element.click()
  await wait(page.touch ? 250 : 60)
}

const exists = (page, selector) => page.$(selector).then(Boolean)
const count = (page, selector) => page.$$eval(selector, (nodes) => nodes.length)
const text = (page, selector) => page.$eval(selector, (n) => n.textContent.trim()).catch(() => '')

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

async function liveEntries(page) {
  await wait(250) // writes start at once; give the last one a moment to land
  const name = await text(page, '.top-project-name')
  const project = (await readStore(page, 'projects')).find((p) => p.name === name && !p.deletedAt)
  return (await readStore(page, 'entries'))
    .filter((e) => !e.deletedAt && project && e.projectId === project.id)
    .sort((a, b) => a.glyphNumber - b.glyphNumber)
}

const canvasBox = async (page) => (await page.$('.ge-canvas')).boundingBox()
const at = (box, gx, gy) => ({ x: box.x + (gx / 512) * box.width, y: box.y + (gy / 512) * box.height })
const linePoints = (x1, y1, x2, y2, n = 30) => Array.from({ length: n + 1 }, (_, i) => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n])

/** A finger (or mouse) drag through glyph points. */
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

async function editorStrokes(page) {
  return page.evaluate(() => window.__glyphEditor.model.glyph.strokes)
}

async function saveDrawing(page) {
  await press(page, '.ge-head .btn', 'Save')
  await page.waitForFunction(() => !document.querySelector('.ge'), { timeout: 8000 })
  await wait(200)
}

/** Draws a letter from straight lines and gives it a key, as a person would. */
async function drawLetter(page, lines, key) {
  await closeSheet(page)
  await press(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.ge-canvas')
  await useTool(page, 'line')
  const box = await canvasBox(page)
  for (const [x1, y1, x2, y2] of lines) await drag(page, box, linePoints(x1, y1, x2, y2))
  await saveDrawing(page)
  await page.waitForSelector('[data-testid=key-input]')
  await press(page, '[data-testid=key-input]')
  await page.type('[data-testid=key-input]', key)
  await page.keyboard.press('Enter')
  await wait(150)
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

/** Every header control inside the screen, nothing scrolling sideways. */
async function headerFits(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth
    const head = document.querySelector('.lib-head').getBoundingClientRect()
    const items = [...document.querySelectorAll('.lib-head > *')].filter((el) => el.getBoundingClientRect().width > 0)
    const outside = items.filter((el) => {
      const r = el.getBoundingClientRect()
      return r.right > Math.min(vw, head.right) + 0.5 || r.left < head.left - 0.5 || r.height > 44
    })
    return { overflowX: document.documentElement.scrollWidth - vw, outside: outside.map((el) => el.className) }
  })
}

const vectorsOf = (entries) => JSON.stringify(entries.map((e) => ({ id: e.id, vector: e.visual.vector, revision: e.revision, updatedAt: e.updatedAt })))

// ---------- the runs ----------

async function foldedRun(browser) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  await newProject(page, 'Dict Script')

  // Three letters: I (one stroke), S (two strokes), T (two strokes).
  await drawLetter(page, [[256, 100, 256, 412]], 'i')
  await drawLetter(page, [[180, 120, 330, 120], [330, 120, 180, 400]], 's')
  await drawLetter(page, [[150, 110, 360, 110], [256, 110, 256, 410]], 't')
  const letters = await liveEntries(page)
  const [I, S, T] = letters
  check('three letters drawn, keyed i, s, t', letters.length === 3 && letters.map((e) => e.keys?.[0]).join('') === 'ist' && letters.every((e) => !e.dictionary))
  const lettersBefore = vectorsOf(letters)

  // The Dictionary side: empty, with its own buttons.
  await setSection(page, 'dictionary')
  check('Dictionary: empty to start, says how to begin', await exists(page, '[data-testid=dictionary-empty]'))
  check('Dictionary: New word and New phrase, no symbol cards', (await exists(page, '[data-testid=new-word]')) && (await exists(page, '[data-testid=new-phrase]')) && (await count(page, '.sym-card')) === 0)
  const fits = await headerFits(page)
  check('folded: the Dictionary header fits', fits.overflowX <= 0 && !fits.outside.length, JSON.stringify(fits))
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'dict-empty-folded.png') })

  // New word: tap I, S; type t; take the T out again.
  await press(page, '[data-testid=new-word]')
  await page.waitForSelector('[data-testid=word-maker]')
  check('New word: the picker lists the 3 letters; Words is off (none yet)', (await count(page, '.maker-tile')) === 3 && (await page.$eval('.maker-tabs .seg-btn:last-child', (b) => b.disabled)))
  const tiles = await page.$$('.maker-tile')
  await press(page, tiles[0])
  await press(page, tiles[1])
  await press(page, '.maker-type input')
  await page.type('.maker-type input', 't')
  await page.keyboard.press('Enter')
  await wait(150)
  const picked = await page.$$eval('[data-testid=maker-picked] .maker-part .pal-key', (n) => n.map((x) => x.textContent))
  check('picked in order by tapping, and by typing', picked.join('') === 'ist', JSON.stringify(picked))
  const parts = await page.$$('[data-testid=maker-picked] .maker-part')
  await press(page, parts[2])
  check('tapping a picked letter takes it out', (await count(page, '[data-testid=maker-picked] .maker-part')) === 2)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'dict-picker-folded.png') })

  // Start drawing: copies of I and S side by side; S is one piece; Select is on.
  await press(page, '[data-testid=maker-start]')
  await page.waitForSelector('.ge-canvas')
  await wait(200)
  let strokes = await editorStrokes(page)
  const subtitle = await text(page, '.ge-title span')
  check(
    'the editor opens titled New word, made from i · s, saving as a word',
    (await text(page, '.ge-title h2')) === 'New word' && subtitle === 'Made from i · s' && (await text(page, '.ge-head .btn.primary')) === 'Save word',
    subtitle,
  )
  check('it opens on Select, with the letters side by side', (await exists(page, '.ge-tool.on[data-tool="select"]')) && strokes.length === 3 && strokes[0].knots[0].x < strokes[1].knots[0].x)
  check(
    'S is one piece (two strokes), I needs none; same pen width as the letters',
    !strokes[0].piece && strokes[1].piece && strokes[1].piece === strokes[2].piece &&
      strokes.every((s) => s.width.baseWidth === I.visual.vector.strokes[0].width.baseWidth),
    JSON.stringify(strokes.map((s) => [s.piece ?? '-', s.width.baseWidth])),
  )

  // Reshape: pick the S (one tap picks the whole letter) and drag it over the I.
  const box = await canvasBox(page)
  const k = strokes[1].knots
  const sx = (k[0].x + k[k.length - 1].x) / 2
  const sy = (k[0].y + k[k.length - 1].y) / 2
  const tapAt = at(box, sx, sy)
  await wait(350)
  await page.touchscreen.tap(tapAt.x, tapAt.y)
  await wait(300)
  check('one tap on the S picks the whole letter', (await text(page, '[data-testid=ge-picked]')) === 'Piece of 2', await text(page, '[data-testid=ge-picked]'))
  const beforeMove = strokes[1].knots[0].x
  await drag(page, box, linePoints(sx, sy, sx - 70, sy, 12))
  strokes = await editorStrokes(page)
  check('dragging moves the S over toward the I', strokes[1].knots[0].x < beforeMove - 50, `${beforeMove} -> ${strokes[1].knots[0].x}`)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'dict-editor-folded.png') })
  await saveDrawing(page)

  // Saved in the Dictionary, every field blank, made from I and S.
  let all = await liveEntries(page)
  const word = all.find((e) => e.dictionary)
  check('saved as a dictionary word: one card, "No meaning"', (await count(page, '.sym-card[data-word]')) === 1 && (await text(page, '.sym-card .sym-label')) === 'No meaning')
  check(
    'nothing filled in: no meaning, pronunciation, type, typed-as, notes, examples, name',
    word && !word.meaning && !word.pronunciation && !word.wordType && !(word.keys ?? []).length && !word.notes && !word.examples && !word.name,
    JSON.stringify(word && { meaning: word.meaning, keys: word.keys, name: word.name }),
  )
  check('it remembers it was made from I and S', JSON.stringify(word?.derivedFrom) === JSON.stringify([I.id, S.id]))
  check('the letters are exactly as they were (curves, revision, time)', vectorsOf(all.filter((e) => !e.dictionary)) === lettersBefore)
  check('the details say Word #004 and show the word fields only', (await text(page, '.insp-head h2')) === 'Word #004' &&
    (await exists(page, '[data-testid=word-type]')) && (await exists(page, '[data-testid=word-examples]')) &&
    !(await exists(page, '.inspector .seg')) && !(await exists(page, '.tag-add')))
  check('the details show Made from #001 i, #002 s', (await page.$$eval('[data-testid=made-from]', (n) => n.map((x) => x.textContent))).join(',') === '#001 i,#002 s')
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'dict-details-folded.png') })

  // Typed as: is
  await press(page, '[data-testid=key-input]')
  await page.type('[data-testid=key-input]', 'is')
  await page.keyboard.press('Enter')
  await wait(200)
  all = await liveEntries(page)
  check('Typed as "is" is saved on the word only', JSON.stringify(all.find((e) => e.id === word.id).keys) === '["is"]' && vectorsOf(all.filter((e) => !e.dictionary)) === lettersBefore)
  await closeSheet(page)

  // Canvas: whole words become the word; anything else the letters.
  await goTo(page, 'Canvas')
  await page.waitForSelector('.type-bar input')
  await press(page, '.type-bar input')
  await page.type('.type-bar input', 'is')
  await wait(150)
  check('typing "is" previews the word', (await count(page, '.type-preview .preview-token.word')) === 1)
  await page.keyboard.press('Space')
  await page.type('.type-bar input', 'si')
  await page.keyboard.press('Space')
  await page.type('.type-bar input', 'IS')
  await page.keyboard.press('Enter')
  await wait(600)
  let sample = (await readStore(page, 'samples')).filter((s) => !s.deletedAt).at(-1)
  const ids = (sample?.tokens ?? []).map((t) => (t.kind === 'entry' ? t.entryId : t.kind))
  check(
    '"is" → the word, "si" → the letters S and I, "IS" → the word (capitals ignored)',
    JSON.stringify(ids) === JSON.stringify([word.id, 'break', S.id, I.id, 'break', word.id]),
    JSON.stringify(ids),
  )

  // Make word: select the S and I written above; they become one new word in place.
  const tokens = await page.$$('.script-line .token .token-main')
  await press(page, tokens[1])
  await press(page, tokens[2])
  await press(page, '[data-testid=canvas-make-word]')
  await page.waitForSelector('.ge-canvas')
  await wait(200)
  strokes = await editorStrokes(page)
  check('Make word opens the editor with copies of S and I (3 strokes)', strokes.length === 3 && (await text(page, '.ge-title span')) === 'Made from s · i')
  await saveDrawing(page)
  sample = (await readStore(page, 'samples')).filter((s) => !s.deletedAt).at(-1)
  all = await liveEntries(page)
  const second = all.filter((e) => e.dictionary).at(-1)
  const after = (sample?.tokens ?? []).map((t) => (t.kind === 'entry' ? t.entryId : t.kind))
  check('the S and I in the sample became the new word', second && second.id !== word.id && JSON.stringify(after) === JSON.stringify([word.id, 'break', second.id, 'break', word.id]), JSON.stringify(after))
  check('…and it went to the Dictionary, made from S and I', JSON.stringify(second?.derivedFrom) === JSON.stringify([S.id, I.id]))

  // Replace with…: the Dictionary is listed first.
  const tokenNow = await page.$$('.script-line .token .token-main')
  await press(page, tokenNow[0])
  await press(page, '.selection-bar .btn', 'Replace with')
  await page.waitForSelector('.picker-group-head')
  check('Replace with… lists the Dictionary, then the Alphabet', (await page.$$eval('.picker-group-head', (n) => n.map((x) => x.textContent))).join(',') === 'Dictionary,Alphabet')
  await press(page, '.modal .icon-btn')
  await press(page, '.selection-bar .btn', 'Cancel')

  // The Quick Alphabet holds letters only.
  check('the Quick Alphabet shows only the 3 letters', (await count(page, '.palette .pal-tile:not(.pal-add)')) === 3)

  // New phrase from the two words.
  const wordsBefore = vectorsOf((await liveEntries(page)).filter((e) => e.dictionary))
  await goTo(page, 'Library')
  await setSection(page, 'dictionary')
  await press(page, '[data-testid=new-phrase]')
  await page.waitForSelector('[data-testid=word-maker]')
  check('New phrase opens on Words, listing the 2 words', (await text(page, '.maker-tabs .seg-btn.on')).startsWith('Words') && (await count(page, '.maker-tile')) === 2)
  const wordTiles = await page.$$('.maker-tile')
  await press(page, wordTiles[0])
  await press(page, wordTiles[1])
  await press(page, '[data-testid=maker-start]')
  await page.waitForSelector('.ge-canvas')
  await wait(200)
  strokes = await editorStrokes(page)
  const pieces = new Set(strokes.map((s) => s.piece))
  check('the phrase starts as the two words side by side, each one piece', strokes.length === 6 && pieces.size === 2 && !pieces.has(undefined), JSON.stringify([...pieces]))
  await saveDrawing(page)
  all = await liveEntries(page)
  const phrase = all.filter((e) => e.dictionary).at(-1)
  check('the phrase is in the same Dictionary, made from the two words', (await count(page, '.sym-card[data-word]')) === 3 && JSON.stringify(phrase.derivedFrom) === JSON.stringify([word.id, second.id]))
  check('…and the two words are exactly as they were', vectorsOf(all.filter((e) => e.id === word.id || e.id === second.id)) === wordsBefore)

  // Meaning on word #004, then Duplicate: the copy starts blank, made from #004.
  await closeSheet(page)
  const cards = await page.$$('.sym-card[data-word]')
  await press(page, cards[0])
  await page.waitForSelector('.inspector.open')
  await press(page, '.inspector input[placeholder="What it means"]')
  await page.type('.inspector input[placeholder="What it means"]', 'is')
  await wait(200)
  await press(page, '[data-testid=duplicate]')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card[data-word]').length === 4, { timeout: 8000 })
  all = await liveEntries(page)
  const copy = all.filter((e) => e.dictionary).at(-1)
  check('Duplicate of a word: a word, glyph only, meaning and typed-as blank', copy.dictionary && !copy.meaning && !(copy.keys ?? []).length && JSON.stringify(copy.derivedFrom) === JSON.stringify([word.id]))
  check('the card shows the meaning once given', (await page.$$eval('.sym-card[data-word] .sym-label', (n) => n.map((x) => x.textContent)))[0] === 'is')

  // Made-from chip on a word jumps to the letter, and the Library follows to the Alphabet.
  await closeSheet(page)
  const firstWord = (await page.$$('.sym-card[data-word]'))[0]
  await press(page, firstWord)
  await page.waitForSelector('[data-testid=made-from]')
  await press(page, (await page.$$('[data-testid=made-from]'))[0])
  await wait(200)
  check('a Made from chip opens the letter, and the Library shows the Alphabet', (await text(page, '.insp-head h2')) === 'Glyph #001' && (await exists(page, '[data-testid=section-alphabet][aria-selected="true"]')))

  // Reference: letters stay the alphabet; the word with a meaning is vocabulary.
  await closeSheet(page)
  await goTo(page, 'Reference')
  check('Reference counts 3 symbols · 4 words', (await text(page, '.reference-main .lib-head .count')) === '3 symbols · 4 words', await text(page, '.reference-main .lib-head .count'))

  // The Library remembers the Dictionary side after a reload.
  await goTo(page, 'Library')
  await setSection(page, 'dictionary')
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('.lib-head')
  check('after a reload the Library opens on the Dictionary again', await exists(page, '[data-testid=section-dictionary][aria-selected="true"]'))
  check("at the end, the letters are still exactly as drawn", vectorsOf((await liveEntries(page)).filter((e) => !e.dictionary)) === lettersBefore)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'dict-list-folded.png') })
  await context.close()
}

async function laptopRun(browser) {
  const { context, page } = await newPage(browser, { width: 1366, height: 657, touch: false })
  await newProject(page, 'Laptop Words')
  await drawLetter(page, [[200, 120, 200, 400], [200, 120, 320, 260]], 'a')
  await drawLetter(page, [[180, 260, 340, 260]], 'b')
  await setSection(page, 'dictionary')

  // Typed in the picker, then saved without touching the layout: it still saves.
  await press(page, '[data-testid=new-word]')
  await page.waitForSelector('[data-testid=word-maker]')
  await page.click('.maker-type input')
  await page.type('.maker-type input', 'ab')
  await page.keyboard.press('Enter')
  await wait(100)
  check('laptop: typing "ab" in the picker picks a then b', (await count(page, '[data-testid=maker-picked] .maker-part')) === 2)
  await press(page, '[data-testid=maker-start]')
  await page.waitForSelector('.ge-canvas')
  await saveDrawing(page)
  check('laptop: saving the layout untouched still makes the word', (await count(page, '.sym-card[data-word]')) === 1)

  // Closing the editor goes back to the picker with the letters still picked; Cancel makes nothing.
  await press(page, '[data-testid=new-word]')
  await page.waitForSelector('[data-testid=word-maker]')
  await press(page, (await page.$$('.maker-tile'))[1])
  await press(page, '[data-testid=maker-start]')
  await page.waitForSelector('.ge-canvas')
  await press(page, '.ge-x')
  await page.waitForSelector('[data-testid=word-maker]')
  check('laptop: closing the drawing returns to the picker, letters kept', (await count(page, '[data-testid=maker-picked] .maker-part')) === 1)
  await press(page, '.modal-actions .btn', 'Cancel')
  check('laptop: Cancel makes no word', (await count(page, '.sym-card[data-word]')) === 1 && !(await exists(page, '[data-testid=word-maker]')))

  // A word typed as a letter's key: whole word wins only when typed alone.
  await press(page, '.sym-card[data-word]')
  await page.click('[data-testid=key-input]')
  await page.type('[data-testid=key-input]', 'a')
  await page.keyboard.press('Enter')
  await wait(100)
  const hint = await text(page, '[data-testid=typed-as-hint]')
  check('laptop: the Typed as hint explains whole-word typing', hint.startsWith('Type this as a whole word'), hint)
  await goTo(page, 'Canvas')
  await page.click('.type-bar input')
  await page.type('.type-bar input', 'a')
  await page.keyboard.press('Space')
  await page.type('.type-bar input', 'ab')
  await page.keyboard.press('Enter')
  await wait(500)
  const all = await liveEntries(page)
  const sample = (await readStore(page, 'samples')).filter((s) => !s.deletedAt).at(-1)
  const ids = (sample?.tokens ?? []).map((t) => (t.kind === 'entry' ? all.find((e) => e.id === t.entryId)?.dictionary ? 'WORD' : all.find((e) => e.id === t.entryId)?.keys?.[0] : t.kind))
  check('laptop: "a" alone → the word; "ab" → the letters a, b', JSON.stringify(ids) === JSON.stringify(['WORD', 'break', 'a', 'b']), JSON.stringify(ids))
  await context.close()
}

/** Drag a range slider's thumb (finger or mouse) to `fraction` of its track, as a person would. */
async function slide(page, selector, fraction, during) {
  await page.$eval(selector, (n) => n.scrollIntoView({ block: 'center' }))
  await wait(200)
  const box = await (await page.$(selector)).boundingBox()
  const range = await page.$eval(selector, (n) => ({ v: Number(n.value), min: Number(n.min), max: Number(n.max) }))
  const y = box.y + box.height / 2
  const startX = box.x + ((range.v - range.min) / (range.max - range.min)) * box.width
  const endX = box.x + fraction * box.width
  if (page.touch) {
    await wait(350)
    await page.touchscreen.touchStart(startX, y)
    for (let k = 1; k <= 12; k++) {
      await page.touchscreen.touchMove(startX + ((endX - startX) * k) / 12, y)
      if (k === 6 && during) await during()
    }
    await page.touchscreen.touchEnd()
    await wait(450)
  } else {
    await page.mouse.move(startX, y)
    await page.mouse.down()
    for (let k = 1; k <= 12; k++) await page.mouse.move(startX + ((endX - startX) * k) / 12, y)
    await page.mouse.up()
    await wait(120)
  }
}

const undoDepth = (page) => page.evaluate(() => window.__glyphEditor.model.past.length)
/** A stroke's curve points (segment ends). Freshly drawn strokes keep no separate knots list. */
const pointsOf = (stroke) => (stroke.segments ?? []).flatMap((seg) => [seg.start, seg.end])
const sizeOf = (strokes) => {
  const ps = strokes.flatMap(pointsOf)
  const xs = ps.map((p) => p.x)
  const ys = ps.map((p) => p.y)
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
}
const knotsOf = (strokes) => JSON.stringify(strokes.map((s) => pointsOf(s).map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100])))
const middleOf = (stroke) => {
  const ps = pointsOf(stroke)
  return { x: (ps[0].x + ps[ps.length - 1].x) / 2, y: (ps[0].y + ps[ps.length - 1].y) / 2 }
}

/**
 * Add letters inside the editor: duplicate "E" to make the suffix "ED", then bring the "D" in while
 * editing it. The letters come in full size on top, already picked, from the same picker, and the
 * copy is Made from E · D. Sliders set size and rotation.
 */
async function addLettersFoldedRun(browser) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  await newProject(page, 'Suffix Script')
  await drawLetter(page, [[200, 110, 200, 400], [200, 110, 320, 110], [200, 400, 320, 400]], 'e')
  await drawLetter(page, [[200, 110, 200, 400], [200, 110, 320, 255]], 'd')
  await drawLetter(page, [[300, 120, 210, 390]], 's')
  const letters = await liveEntries(page)
  const [E, D, S] = letters
  const lettersBefore = vectorsOf(letters)

  // Duplicate E, then Edit drawing on the copy.
  await closeSheet(page)
  await press(page, (await page.$$('.sym-card'))[0])
  await page.waitForSelector('[data-testid=duplicate]')
  await press(page, '[data-testid=duplicate]')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 4, { timeout: 8000 })
  await press(page, '.insp-draw .btn', 'Edit drawing')
  await page.waitForSelector('.ge-canvas')
  await wait(200)
  check('the copy of E opens in the editor (3 strokes)', (await editorStrokes(page)).length === 3 && (await text(page, '.ge-title span')).startsWith('Glyph #004'))

  // Select tool, nothing picked: "+ Add letters" right there. Pick D, Add.
  await useTool(page, 'select')
  check('Select with nothing picked offers + Add letters', await exists(page, '[data-testid=ge-add-letters-row]'))
  await press(page, '[data-testid=ge-add-letters-row]')
  await page.waitForSelector('[data-testid=letter-picker]')
  check('Add letters opens the same picker, on Letters (E, D, S and the copy), Add off until something is picked', (await count(page, '[data-testid=letter-picker] .maker-tile')) === 4 && (await page.$eval('[data-testid=picker-add]', (b) => b.disabled)))
  await press(page, (await page.$$('[data-testid=letter-picker] .maker-tile'))[1])
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'addletters-picker-folded.png') })
  await press(page, '[data-testid=picker-add]')
  await page.waitForFunction(() => !document.querySelector('[data-testid=letter-picker]'))
  await wait(200)
  let strokes = await editorStrokes(page)
  check('D comes in: 3 + 2 strokes', strokes.length === 5)
  check('full size, exactly where D was drawn (on top)', knotsOf(strokes.slice(3)) === knotsOf(D.visual.vector.strokes), knotsOf(strokes.slice(3)).slice(0, 80))
  check('E is untouched in the drawing', knotsOf(strokes.slice(0, 3)) === knotsOf(E.visual.vector.strokes))
  check('…already picked as one piece, on Select', (await text(page, '[data-testid=ge-picked]')) === 'Piece of 2' && (await exists(page, '.ge-tool.on[data-tool="select"]')), await text(page, '[data-testid=ge-picked]'))

  // Drag it into place.
  const box = await canvasBox(page)
  const { x: gx, y: gy } = middleOf(strokes[3])
  await drag(page, box, linePoints(gx, gy, gx + 90, gy + 60, 12))
  strokes = await editorStrokes(page)
  check('dragging moves the D', middleOf(strokes[3]).x > gx + 60 && knotsOf(strokes.slice(0, 3)) === knotsOf(E.visual.vector.strokes))

  // The Size slider (in More on the folded phone): 100% to about 50%, live, one undo step.
  await press(page, '.ge-more-btn')
  await page.waitForSelector('[data-testid=ge-picked-size]', { visible: true })
  const sizeLabel = () => page.$eval('[data-testid=ge-picked-size]', (n) => n.closest('label').querySelector('output').textContent)
  check('the Size slider starts at 100%, Rotate at 0°', (await sizeLabel()) === '100%' && (await page.$eval('[data-testid=ge-picked-rotate]', (n) => n.closest('label').querySelector('output').textContent)) === '0°')
  const beforeSize = sizeOf(strokes.slice(3))
  const depth = await undoDepth(page)
  // Halfway through the slide, finger still down: the panel steps aside so the D can be seen shrinking.
  let mid = null
  await slide(page, '[data-testid=ge-picked-size]', 0.375, async () => {
    mid = await page.evaluate(() => ({
      sliding: document.querySelector('.ge').classList.contains('sliding'),
      panel: getComputedStyle(document.querySelector('.ge-settings')).visibility,
      slider: getComputedStyle(document.querySelector('[data-testid=ge-picked-size]').closest('label')).visibility,
    }))
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'addletters-sliding-folded.png') })
  }) // log2 -0.5: about 71%
  check('folded: while sliding, the More panel steps aside and only the slider shows over the drawing', mid?.sliding && mid.panel === 'hidden' && mid.slider === 'visible', JSON.stringify(mid))
  check('…and the panel is back when the finger lifts', !(await exists(page, '.ge.sliding')) && (await page.$eval('.ge-settings', (n) => getComputedStyle(n).visibility)) === 'visible')
  strokes = await editorStrokes(page)
  const afterSize = sizeOf(strokes.slice(3))
  const shown = await sizeLabel()
  const factor = afterSize.h / beforeSize.h
  check('sliding Size shrinks the picked D, and the label says how much', factor < 0.9 && Math.abs(factor * 100 - parseInt(shown)) <= 3, `${shown}, measured ${Math.round(factor * 100)}%`)
  check('…as one undo step, with E untouched', (await undoDepth(page)) === depth + 1 && knotsOf(strokes.slice(0, 3)) === knotsOf(E.visual.vector.strokes))
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'addletters-slider-folded.png') })
  if (process.env.DEBUG_SLIDER) {
    await page.evaluate(() => {
      const input = document.querySelector('[data-testid=ge-picked-size]')
      window.__sizeLog = []
      for (const type of ['input', 'change', 'pointerdown', 'pointerup', 'blur', 'focus']) {
        input.addEventListener(type, () => window.__sizeLog.push(`${type}:${input.value}`), true)
      }
    })
  }

  // Rotate slider: to about +90°.
  const beforeTurn = sizeOf(strokes.slice(3))
  await slide(page, '[data-testid=ge-picked-rotate]', 0.75)
  strokes = await editorStrokes(page)
  const turned = sizeOf(strokes.slice(3))
  const angle = parseInt(await page.$eval('[data-testid=ge-picked-rotate]', (n) => n.closest('label').querySelector('output').textContent))
  check('sliding Rotate turns the D (about 90°: tall becomes wide)', angle > 60 && angle < 120 && turned.w > beforeTurn.w && turned.h < beforeTurn.h, `${angle}° ${JSON.stringify({ beforeTurn, turned })}`)

  check('…and the panel is back after the Rotate slide too', !(await exists(page, '.ge.sliding')))

  // The buttons move the sliders too.
  const sizeBefore = parseInt(await sizeLabel())
  const smallerState = await page.evaluate(() => {
    const chip = [...document.querySelectorAll('.ge-settings .ge-chip')].find((n) => n.textContent.includes('Smaller'))
    chip.scrollIntoView({ block: 'center' })
    const r = chip.getBoundingClientRect()
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return { ge: document.querySelector('.ge').className, onTop: top === chip, top: top?.className ?? null, y: Math.round(r.y), h: innerHeight }
  })
  await page.evaluate(() => {
    window.__smallerClicks = 0
    document.addEventListener('click', (e) => { if (e.target.closest?.('.ge-chip')?.textContent.includes('Smaller')) window.__smallerClicks++ }, true)
  })
  const depthBeforeSmaller = await undoDepth(page)
  await press(page, '.ge-settings .ge-chip', 'Smaller')
  const sizeAfter = parseInt(await sizeLabel())
  const smallerResult = {
    clicks: await page.evaluate(() => window.__smallerClicks),
    undoSteps: (await undoDepth(page)) - depthBeforeSmaller,
    ...(process.env.DEBUG_SLIDER
      ? {
          sizeLog: await page.evaluate(() => window.__sizeLog),
          domValue: await page.$eval('[data-testid=ge-picked-size]', (n) => n.value),
          react: await page.$eval('[data-testid=ge-picked-size]', (n) => {
            let fiber = n[Object.keys(n).find((k) => k.startsWith('__reactFiber'))]
            while (fiber && fiber.type?.name !== 'CommitRange') fiber = fiber.return
            return fiber ? { draft: fiber.memoizedState?.next?.memoizedState ?? null, value: fiber.memoizedProps?.value ?? null } : "no fiber"
          }),
        }
      : {}),
  }
  check('Smaller moves the Size slider with it', Math.abs(sizeAfter - Math.round(sizeBefore / 1.1)) <= 1, `${sizeBefore}% → ${sizeAfter}% ${JSON.stringify({ ...smallerState, ...smallerResult })}`)

  // Add S from More, then Undo it: it must not be in Made from.
  await press(page, '[data-testid=ge-add-letters]')
  await page.waitForSelector('[data-testid=letter-picker]')
  await press(page, (await page.$$('[data-testid=letter-picker] .maker-tile'))[2])
  await press(page, '[data-testid=picker-add]')
  await page.waitForFunction(() => !document.querySelector('[data-testid=letter-picker]'))
  await wait(200)
  check('S comes in from More too', (await editorStrokes(page)).length === 6)
  if (await exists(page, '.ge.more-open')) await press(page, '.ge-more-btn')
  await press(page, '.ge-tool[aria-label="Undo"]')
  await wait(200)
  check('Undo takes the S out again', (await editorStrokes(page)).length === 5)

  // A new pick starts the sliders at 100% / 0° again.
  if (await exists(page, '.ge.more-open')) await press(page, '.ge-more-btn')
  const e0 = middleOf((await editorStrokes(page))[0])
  const eTap = at(await canvasBox(page), e0.x, e0.y)
  await wait(350)
  await page.touchscreen.tap(eTap.x, eTap.y) // takes E's first stroke into the pick
  await wait(300)
  await press(page, '.ge-more-btn')
  await page.waitForSelector('[data-testid=ge-picked-size]', { visible: true })
  check('a different pick starts the sliders at 100% and 0° again', (await sizeLabel()) === '100%')
  await press(page, '.ge-more-btn')

  await saveDrawing(page)
  const all = await liveEntries(page)
  const copy = all.find((e) => e.glyphNumber === 4)
  check('the saved copy is made from E and D (Made from E · D), not the undone S', JSON.stringify(copy.derivedFrom) === JSON.stringify([E.id, D.id]), JSON.stringify(copy.derivedFrom))
  check('the stored drawing carries no editing tags', !JSON.stringify(copy.visual.vector).includes('"added"') && copy.visual.vector.strokes.length === 5)
  check('Made from shows #001 e and #002 d', (await page.$$eval('[data-testid=made-from]', (n) => n.map((x) => x.textContent))).join(',') === '#001 e,#002 d')
  check('E, D and S themselves are exactly as drawn', vectorsOf(all.filter((e) => e.glyphNumber <= 3)) === lettersBefore && !all.find((e) => e.id === S.id).derivedFrom)
  await context.close()
}

async function addLettersLaptopRun(browser) {
  const { context, page } = await newPage(browser, { width: 1366, height: 657, touch: false })
  await newProject(page, 'Laptop Suffix')
  await drawLetter(page, [[200, 120, 200, 400]], 'a')
  await drawLetter(page, [[160, 260, 340, 260], [250, 170, 250, 350]], 'b')
  const [A, B] = await liveEntries(page)

  // A new symbol from Draw: Add letters is in the side panel; type "ab".
  await press(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.ge-canvas')
  await press(page, '[data-testid=ge-add-letters]')
  await page.waitForSelector('[data-testid=letter-picker]')
  await page.click('[data-testid=letter-picker] .maker-type input')
  await page.type('[data-testid=letter-picker] .maker-type input', 'ab')
  await page.keyboard.press('Enter')
  await wait(100)
  check('laptop: typing "ab" picks both; the button says Add 2', (await text(page, '[data-testid=picker-add]')) === 'Add 2')

  // Escape closes the picker only; the editor stays.
  await page.keyboard.press('Escape')
  await wait(150)
  check('laptop: Escape closes the picker, the drawing stays open', !(await exists(page, '[data-testid=letter-picker]')) && (await exists(page, '.ge-canvas')))
  await press(page, '[data-testid=ge-add-letters]')
  await page.waitForSelector('[data-testid=letter-picker]')
  await page.click('[data-testid=letter-picker] .maker-type input')
  await page.type('[data-testid=letter-picker] .maker-type input', 'ab')
  await page.keyboard.press('Enter')
  await press(page, '[data-testid=picker-add]')
  await wait(200)
  const strokes = await editorStrokes(page)
  check('laptop: a and b come in side by side, all picked', strokes.length === 3 && (await text(page, '[data-testid=ge-picked]')) === '3 picked' && sizeOf(strokes.slice(0, 1)).w < 20)

  // Rotate with the mouse on the slider, then save: a new letter made from a and b.
  const depth = await undoDepth(page)
  await slide(page, '[data-testid=ge-picked-rotate]', 0.25)
  check('laptop: the Rotate slider turns them, one undo step', (await undoDepth(page)) === depth + 1 && parseInt(await page.$eval('[data-testid=ge-picked-rotate]', (n) => n.closest('label').querySelector('output').textContent)) < -60)
  await saveDrawing(page)
  const made = (await liveEntries(page)).at(-1)
  check('laptop: the new symbol is in the Alphabet, made from a and b', !made.dictionary && JSON.stringify(made.derivedFrom) === JSON.stringify([A.id, B.id]))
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
    const alphabet = await headerFits(page)
    await setSection(page, 'dictionary')
    const dictionary = await headerFits(page)
    check(`layout ${size.label} ${size.width}x${size.height}: both Library headers fit`, alphabet.overflowX <= 0 && !alphabet.outside.length && dictionary.overflowX <= 0 && !dictionary.outside.length, JSON.stringify({ alphabet, dictionary }))
    await press(page, '[data-testid=new-word]')
    await page.waitForSelector('[data-testid=word-maker]')
    const modal = await page.evaluate(() => {
      const r = document.querySelector('[data-testid=word-maker]').getBoundingClientRect()
      const start = document.querySelector('[data-testid=maker-start]').getBoundingClientRect()
      return { inside: r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5, startVisible: start.bottom <= innerHeight && start.height > 0 }
    })
    check(`layout ${size.label}: the picker fits, Start drawing on screen`, modal.inside && modal.startVisible, JSON.stringify(modal))
    await context.close()
  }
}

async function main() {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] })
  try {
    // ONLY=addLettersFoldedRun (comma-separated names) runs just those, while working on one part.
    const only = process.env.ONLY?.split(',')
    for (const run of [layoutRun, foldedRun, laptopRun, addLettersFoldedRun, addLettersLaptopRun]) {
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
