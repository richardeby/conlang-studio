/**
 * Slice 4 acceptance run: word breaks, stale flags, library filters, reference view.
 *   node tools/verify-slice4.mjs
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs/promises'
import path from 'node:path'

import { CHROME } from './local.mjs'
const URL = 'http://127.0.0.1:5174'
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

async function drawSymbol(page, offset = 0) {
  await clickText(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.draw-canvas')
  const box = await (await page.$('.draw-canvas')).boundingBox()
  const cx = box.x + box.width / 2 + offset
  const cy = box.y + box.height / 2
  await page.mouse.move(cx - 40, cy)
  await page.mouse.down()
  for (let step = 0; step <= 16; step += 1) {
    const angle = (step / 16) * Math.PI * 1.5
    await page.mouse.move(cx + Math.cos(angle) * 46, cy + Math.sin(angle) * 46)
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

async function addTag(page, label) {
  await page.type('.tag-add input[placeholder="nature"]', label)
  await page.keyboard.press('Enter')
  await wait(150)
}

async function main() {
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

  // --- project with three symbols ---------------------------------------
  await page.click('.mini-add')
  await page.waitForSelector('.modal-narrow')
  await page.type('.modal-narrow input.input', 'Slice Four')
  await page.click('.modal-narrow .btn.primary')
  await page.waitForSelector('.project-row.on')

  await drawSymbol(page)
  await page.type('input[placeholder="Ka"]', 'Sun')
  await page.type('input[placeholder="Sun"]', 'Sun')
  await addKey(page, 's')
  await addTag(page, 'nature')

  await drawSymbol(page, 25)
  await page.type('input[placeholder="Ka"]', 'Water')
  await page.type('input[placeholder="Sun"]', 'Water')
  await addKey(page, 'w')
  await addTag(page, 'nature')

  await drawSymbol(page, -25)
  await page.type('input[placeholder="Ka"]', 'Mask')
  await addKey(page, 'm')
  await addTag(page, 'place')
  await clickText(page, '.inspector .seg-btn', 'Unknown')
  await wait(200)

  // --- word breaks -------------------------------------------------------
  await clickText(page, '.rail-nav button', 'Canvas')
  await page.waitForSelector('.canvas-main')

  await page.click('.type-bar input')
  await page.type('.type-bar input', 's')
  await page.keyboard.press('Space')
  await wait(200)
  check('space commits and inserts a word break', (await page.$$('.token-break')).length === 1)
  check('word break is not a glyph', (await page.$$('.script-line .token')).length === 1)

  await page.click('.type-bar input')
  await page.type('.type-bar input', 'w')
  await page.keyboard.press('Enter')
  await wait(200)
  check('two glyphs and one break', (await page.$$('.script-line .token')).length === 2)
  check('no duplicate trailing break', (await page.$$('.token-break')).length === 1)

  await page.type('.sample-fields input', 'Morning')
  await wait(400)
  check('sample saves', (await page.$$('.sample-row')).length === 1)

  // --- stale flag --------------------------------------------------------
  await clickText(page, '.rail-nav button', 'Library')
  await clickText(page, '.sym-card', 'Sun')
  await wait(200)
  const nameInput = await page.$('input[placeholder="Ka"]')
  await nameInput.click()
  await page.keyboard.down('Control')
  await page.keyboard.press('A')
  await page.keyboard.up('Control')
  await page.type('input[placeholder="Ka"]', 'Sunlight')
  await wait(400)

  await clickText(page, '.rail-nav button', 'Canvas')
  await wait(400)
  check('canvas flags the changed glyph', (await page.$$('.stale-banner')).length === 1)
  check('token carries the stale marker', (await page.$$('.script-line .token-stale')).length === 1)
  check('sample list shows a review badge', (await page.$$('.sample-row .sample-review')).length === 1)

  await clickText(page, '.stale-banner .btn', 'Mark reviewed')
  await wait(500)
  check('mark reviewed clears the banner', (await page.$$('.stale-banner')).length === 0)
  check('mark reviewed clears the list badge', (await page.$$('.sample-review')).length === 0)

  // --- library filters ---------------------------------------------------
  await clickText(page, '.rail-nav button', 'Library')
  await page.waitForSelector('.filter-bar')
  await page.type('.filter-search', 'water')
  await wait(250)
  check('text filter narrows the library', (await page.$$('.sym-card')).length === 1)
  check('filter reports the count', (await page.$$eval('.filter-bar .count', (n) => n[0]?.textContent?.trim())) === '1 of 3')

  await clickText(page, '.filter-bar .btn', 'Clear')
  await wait(200)
  check('clear restores every symbol', (await page.$$('.sym-card')).length === 3)

  await clickText(page, '.filter-chip', 'nature')
  await wait(250)
  check('tag filter narrows to the tagged symbols', (await page.$$('.sym-card')).length === 2)
  await clickText(page, '.filter-bar .btn', 'Clear')
  await wait(200)

  // --- reference view ----------------------------------------------------
  await clickText(page, '.rail-nav button', 'Reference')
  await page.waitForSelector('.reference-main')
  check('reference has no inspector column', (await page.$$('.workspace.no-insp')).length === 1)

  const studyNames = await page.$$eval('.ref-name', (nodes) => nodes.map((n) => n.textContent?.trim()))
  check('study mode hides the unread name', !studyNames.some((name) => name?.includes('Mask')), studyNames.join(','))
  check(
    'study mode leaves known names visible',
    studyNames.some((name) => name?.includes('Sunlight')) && studyNames.some((name) => name?.includes('Water')),
  )

  await clickText(page, '.tb-btn', 'Show meanings')
  await wait(250)
  const revealed = await page.$$eval('.ref-name', (nodes) => nodes.map((n) => n.textContent?.trim()))
  check('reveal shows the unread name', revealed.some((name) => name?.includes('Mask')))
  check('vocabulary table lists known meanings', (await page.$$('.ref-table tbody tr')).length === 2)

  await clickText(page, '.tb-btn', 'Hide meanings')
  await wait(250)
  const hiddenAgain = await page.$$eval('.ref-name', (nodes) => nodes.map((n) => n.textContent?.trim()))
  check('study mode can be switched back on', !hiddenAgain.some((name) => name?.includes('Mask')))

  await page.screenshot({ path: 'shots/12-reference.png' })

  // --- phone -------------------------------------------------------------
  await page.setViewport({ width: 673, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await wait(600)
  await clickText(page, '.rail-nav button', 'Reference')
  await page.waitForSelector('.reference-main')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  check('phone: reference does not overflow', overflow <= 1, `${overflow}px`)
  const alphabetCols = await page.evaluate(
    () => getComputedStyle(document.querySelector('.ref-grid')).gridTemplateColumns.split(' ').length,
  )
  check('phone: alphabet grid stays multi-column', alphabetCols >= 2, `${alphabetCols} cols`)
  await page.screenshot({ path: 'shots/13-reference-phone.png' })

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
