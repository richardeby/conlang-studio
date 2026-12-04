/**
 * Slice 3 acceptance run: the writing canvas.
 *   node tools/verify-slice3.mjs
 * Typing through keys, palette taps bypassing the tokenizer, unmapped/ambiguous
 * flags, transliteration toggle, select → combine, autosave, and bundle round-trip.
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs/promises'
import path from 'node:path'

import { CHROME } from './local.mjs'
const URL = 'http://127.0.0.1:5174'
const DOWNLOADS = path.resolve('shots/downloads-s3')
const results = []

function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function clickText(page, selector, text) {
  const clicked = await page.evaluate(
    (sel, wanted) => {
      const nodes = [...document.querySelectorAll(sel)]
      const node = nodes.find((n) => (n.textContent ?? '').trim().includes(wanted))
      if (!node) return false
      node.click()
      return true
    },
    selector,
    text,
  )
  if (!clicked) throw new Error(`Could not find ${selector} containing "${text}"`)
}

async function text(page, selector) {
  return page.$eval(selector, (n) => (n.textContent ?? '').trim()).catch(() => '')
}

async function drawSymbol(page, offset = 0) {
  await clickText(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.draw-canvas')
  const box = await (await page.$('.draw-canvas')).boundingBox()
  const cx = box.x + box.width / 2 + offset
  const cy = box.y + box.height / 2
  await page.mouse.move(cx - 45, cy)
  await page.mouse.down()
  for (let step = 0; step <= 20; step += 1) {
    const angle = (step / 20) * Math.PI * 1.7
    await page.mouse.move(cx + Math.cos(angle) * 52, cy + Math.sin(angle) * 52)
  }
  await page.mouse.up()
  await clickText(page, '.draw-tools .btn', 'Save symbol')
  await page.waitForFunction(() => !document.querySelector('.modal-draw'))
  await page.waitForSelector('.inspector input[placeholder="Ka"]')
}

async function addKey(page, key) {
  await page.type('input[placeholder="a, sh, ?"]', key)
  await page.keyboard.press('Enter')
  await wait(120)
}

async function typeAndCommit(page, value, terminator) {
  await page.click('.type-bar input')
  await page.type('.type-bar input', value)
  await page.keyboard.press(terminator)
  await wait(200)
}

async function main() {
  await fs.rm(DOWNLOADS, { recursive: true, force: true })
  await fs.mkdir(DOWNLOADS, { recursive: true })

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--hide-scrollbars', '--force-color-profile=srgb'],
  })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('requestfailed', (r) => {
    if (!r.url().startsWith('data:')) errors.push(`request failed: ${r.url()}`)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })

  await page.setViewport({ width: 1376, height: 768 })
  const client = await page.createCDPSession()
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS })

  await page.goto(URL, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.topbar')
  await page.evaluate(async () => {
    localStorage.clear()
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('conlang-studio')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const names = [...db.objectStoreNames]
    await new Promise((resolve, reject) => {
      const tx = db.transaction(names, 'readwrite')
      for (const name of names) tx.objectStore(name).clear()
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  })
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.topbar')

  // --- project and keys -------------------------------------------------
  await page.click('.mini-add')
  await page.waitForSelector('.modal-narrow')
  await page.type('.modal-narrow input.input', 'Canvas Test')
  await page.click('.modal-narrow .btn.primary')
  await page.waitForSelector('.project-row.on')

  await drawSymbol(page)
  await page.type('input[placeholder="Ka"]', 'Sun')
  await addKey(page, 'sa')

  await drawSymbol(page, 25)
  await page.type('input[placeholder="Ka"]', 'Water')
  await addKey(page, 'va')

  // Deliberate duplicate key, to prove ambiguity is reported rather than guessed.
  await clickText(page, '.sym-card', 'Sun')
  await wait(150)
  await addKey(page, 'am')
  await clickText(page, '.sym-card', 'Water')
  await wait(150)
  await addKey(page, 'am')

  // --- canvas ------------------------------------------------------------
  await clickText(page, '.rail-nav button', 'Canvas')
  await page.waitForSelector('.canvas-main')
  check('canvas opens', true)

  await typeAndCommit(page, 'sa', 'Space')
  await typeAndCommit(page, 'va', 'Enter')
  check('typing maps through keys', (await page.$$('.script-line .token')).length === 2)

  await typeAndCommit(page, 'am', 'Enter')
  await typeAndCommit(page, 'zz', 'Enter')
  check('unmapped text is kept and flagged', (await text(page, '.script-line')).includes('[? zz]'))
  check('ambiguous key is flagged', (await page.$$('.token.ambiguous')).length === 1)
  check('flags are visible in literal mode', (await page.$$('.token.flag')).length === 2)

  // Palette taps bypass the tokenizer and insert a specific glyph.
  await page.click('.pal-tile')
  await wait(200)
  check('palette tap inserts a glyph', (await page.$$('.script-line .token')).length === 5)

  // --- transliteration toggle -------------------------------------------
  await clickText(page, '.seg.toggle .seg-btn', 'Transliterated')
  await wait(150)
  const keys = await page.$$eval('.script-line .token-key', (nodes) => nodes.map((n) => n.textContent))
  check('toggle shows transliteration keys', keys.includes('sa') && keys.includes('va'), keys.join(','))
  await clickText(page, '.seg.toggle .seg-btn', 'Literal')
  await wait(150)
  check('literal mode hides keys', (await page.$$('.script-line .token-key')).length === 0)

  // --- select two glyphs and combine ------------------------------------
  const mains = await page.$$('.script-line .token-main')
  await mains[0].click()
  await mains[1].click()
  await wait(200)
  check('selection bar appears', (await page.$$('.selection-bar')).length === 1)

  await clickText(page, '.selection-bar .btn', 'Combine into a symbol')
  await page.waitForSelector('.modal-compose')
  check('composer opens with the selected layers', (await page.$$('.composer-stage .comp-layer')).length === 2)
  await clickText(page, '.modal-compose .btn', 'Save symbol')
  await page.waitForFunction(() => !document.querySelector('.modal-compose'))
  await wait(400)
  check('selection replaced by one glyph', (await page.$$('.script-line .token')).length === 4)
  check(
    'replacement is the new composite',
    await page.evaluate(() => {
      const token = document.querySelector('.script-line .token .composite')
      return Boolean(token && token.querySelectorAll('.comp-layer').length === 2)
    }),
  )

  // --- autosave + label -------------------------------------------------
  await page.type('.sample-fields input', 'Greeting')
  await wait(500)
  check('sample appears in the panel', (await page.$$('.sample-row')).length === 1)
  check('panel label uses the meaning', (await text(page, '.sample-row .sample-label')) === 'Greeting')

  // A reload fired right after typing must not outrun the sample save.
  await page.type('.sample-fields input', '!')
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.topbar')
  await clickText(page, '.rail-nav button', 'Canvas')
  await page.waitForSelector('.sample-row')
  await page.click('.sample-row')
  await wait(300)
  check('sample edits survive an immediate reload', (await page.$eval('.sample-fields input', (n) => n.value)) === 'Greeting!')
  check('sample tokens restored', (await page.$$('.script-line .token')).length === 4)

  await page.screenshot({ path: 'shots/09-canvas.png' })

  // --- export / wipe / import -------------------------------------------
  await clickText(page, '.tb-btn', 'Export')
  const file = path.join(DOWNLOADS, 'canvas-test.conlang.json')
  let bundle = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      bundle = JSON.parse(await fs.readFile(file, 'utf8'))
      break
    } catch {
      await wait(250)
    }
  }
  check('bundle includes the sample', bundle?.samples?.length === 1)
  check('bundle keeps every token', bundle?.samples?.[0]?.tokens?.length === 5)
  check('bundle keeps the meaning', bundle?.samples?.[0]?.meaning === 'Greeting!')
  check(
    'bundle keeps the ambiguity record',
    bundle?.samples?.[0]?.tokens?.some((token) => token.kind === 'ambiguous'),
  )

  await page.evaluate(async () => {
    localStorage.clear()
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('conlang-studio')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const names = [...db.objectStoreNames]
    await new Promise((resolve, reject) => {
      const tx = db.transaction(names, 'readwrite')
      for (const name of names) tx.objectStore(name).clear()
      tx.oncomplete = resolve
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  })
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.empty-state')

  const importInput = await page.$('input[type=file][accept*="json"]')
  await importInput.uploadFile(file)
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 3, { timeout: 8000 })
  await clickText(page, '.rail-nav button', 'Canvas')
  await page.waitForSelector('.sample-row')
  check('import restores the sample', (await page.$$('.sample-row')).length === 1)
  await page.click('.sample-row')
  await wait(400)
  check('import restores the tokens', (await page.$$('.script-line .token')).length === 4)
  check(
    'import remaps the composite token',
    await page.evaluate(() => {
      const token = document.querySelector('.script-line .token .composite')
      return Boolean(token && token.querySelectorAll('.comp-layer').length === 2)
    }),
  )
  await page.screenshot({ path: 'shots/10-canvas-imported.png' })

  // --- phone ------------------------------------------------------------
  // Changing isMobile reloads the page, so re-enter the canvas before measuring.
  await page.setViewport({ width: 673, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await wait(600)
  await clickText(page, '.rail-nav button', 'Canvas')
  await page.waitForSelector('.canvas-main')
  await page.click('.samples-btn')
  await page.waitForFunction(() => document.querySelector('.samples-panel.open'))
  await wait(450)
  const sampleRow = await page.$('.sample-row')
  await sampleRow.tap()
  await wait(400)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  check('phone: canvas does not overflow', overflow <= 1, `${overflow}px`)
  const lineWidth = await page.evaluate(() => {
    const line = document.querySelector('.script-line')
    return line ? line.getBoundingClientRect().width : 0
  })
  check('phone: script line is usable', lineWidth > 300, `${Math.round(lineWidth)}px`)
  await page.screenshot({ path: 'shots/11-canvas-phone.png' })

  await browser.close()

  const failures = results.filter((item) => !item.ok)
  console.log(`\n${results.length - failures.length}/${results.length} passed`)
  if (errors.length) console.log('\npage errors:\n' + [...new Set(errors)].join('\n'))
  if (failures.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
