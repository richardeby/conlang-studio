/**
 * Slice 5 acceptance run: grammar cards and printable reference.
 *   node tools/verify-slice5.mjs
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs/promises'
import path from 'node:path'

import { CHROME } from './local.mjs'
const URL = 'http://127.0.0.1:5174'
const DOWNLOADS = path.resolve('shots/downloads-s5')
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

  // --- project and two symbols -----------------------------------------
  await page.click('.mini-add')
  await page.waitForSelector('.modal-narrow')
  await page.type('.modal-narrow input.input', 'Grammar Test')
  await page.click('.modal-narrow .btn.primary')
  await page.waitForSelector('.project-row.on')

  await drawSymbol(page)
  await page.type('input[placeholder="Ka"]', 'Sun')
  await page.type('input[placeholder="Sun"]', 'Sun')
  await page.type('input[placeholder="a, sh, ?"]', 's')
  await page.keyboard.press('Enter')

  await drawSymbol(page, 25)
  await page.type('input[placeholder="Ka"]', 'Water')
  await page.type('input[placeholder="Sun"]', 'Water')
  await page.type('input[placeholder="a, sh, ?"]', 'w')
  await page.keyboard.press('Enter')
  await wait(200)

  // --- grammar ----------------------------------------------------------
  await clickText(page, '.rail-nav button', 'Grammar')
  await page.waitForSelector('.grammar-main')
  check('grammar view opens', (await page.$$('.rule-card')).length === 0)

  await clickText(page, '.lib-head .btn', 'New rule')
  await page.waitForSelector('.modal-rule')
  check('editor marks the rule as reference only', (await text(page, '.modal-rule .rule-badge')) === 'Reference only')

  await page.type('input[placeholder="Question marker"]', 'Question marker')
  await page.type('.rule-form input[placeholder="Marker"]', 'Marker')
  await page.type('input[placeholder="Prefix before the noun phrase"]', 'Prefix before the noun phrase')
  await page.type('.rule-form textarea', 'Not used with the formal register.')
  await page.type('input[placeholder="ka ta"]', 'am sa')
  await page.type('input[placeholder="the sun rises"]', 'is it sun?')

  const pickerTile = await page.$('.rule-picker .picker-tile')
  await pickerTile.click()
  await wait(150)
  check(
    'linked symbol is selected in the editor',
    (await page.$$('.rule-picker .picker-tile.on')).length === 1,
  )

  await clickText(page, '.modal-rule .btn', 'Save rule')
  await page.waitForFunction(() => document.querySelectorAll('.rule-card').length === 1)
  await wait(250)

  check('rule card renders', (await text(page, '.rule-card .rule-head h3')) === 'Question marker')
  check('kind is shown as a chip', (await text(page, '.rule-card .kind-chip')) === 'Marker')
  check('card carries the reference-only badge', (await text(page, '.rule-card .rule-badge')) === 'Reference only')
  check('summary renders', (await text(page, '.rule-card .rule-summary')) === 'Prefix before the noun phrase')
  check('example renders', (await text(page, '.rule-examples li')).includes('am sa'))
  check('linked symbol renders', (await text(page, '.rule-links .ancestor-chip')).includes('Sun'))

  await page.screenshot({ path: 'shots/15-grammar.png' })

  // --- two-way link -----------------------------------------------------
  await clickText(page, '.rail-nav button', 'Library')
  await clickText(page, '.sym-card', 'Sun')
  await page.waitForSelector('.inspector .rule-chip')
  check('inspector lists the rule that mentions this symbol', (await text(page, '.inspector .rule-chip')).includes('Question marker'))

  await page.click('.inspector .rule-chip')
  await page.waitForSelector('.grammar-main')
  check('clicking the rule opens Grammar with it selected', (await page.$$('.rule-card.on')).length === 1)

  // --- edit -------------------------------------------------------------
  await clickText(page, '.rule-card .btn', 'Edit')
  await page.waitForSelector('.modal-rule')
  const summaryInput = await page.$('input[placeholder="Prefix before the noun phrase"]')
  await summaryInput.click()
  await page.keyboard.down('Control')
  await page.keyboard.press('A')
  await page.keyboard.up('Control')
  await page.type('input[placeholder="Prefix before the noun phrase"]', 'Prefix a question')
  await clickText(page, '.modal-rule .btn', 'Save rule')
  await wait(400)
  check('edit updates the card', (await text(page, '.rule-card .rule-summary')) === 'Prefix a question')

  // --- round trip -------------------------------------------------------
  await clickText(page, '.tb-btn', 'Export')
  const file = path.join(DOWNLOADS, 'grammar-test.conlang.json')
  let bundle = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      bundle = JSON.parse(await fs.readFile(file, 'utf8'))
      break
    } catch {
      await wait(250)
    }
  }
  check('bundle includes the rule', bundle?.rules?.length === 1)
  check('bundle keeps the rule header', bundle?.rules?.[0]?.kind === 'Marker')
  check('bundle keeps the link', bundle?.rules?.[0]?.entryIds?.length === 1)
  check('bundle keeps the example', bundle?.rules?.[0]?.examples?.[0]?.text === 'am sa')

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
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 2, { timeout: 8000 })
  await clickText(page, '.rail-nav button', 'Grammar')
  await page.waitForSelector('.rule-card')
  check('import restores the rule', (await text(page, '.rule-card .rule-head h3')) === 'Question marker')
  check(
    'import remaps the linked symbol',
    (await text(page, '.rule-links .ancestor-chip')).includes('Sun'),
  )

  // --- print ------------------------------------------------------------
  await clickText(page, '.rail-nav button', 'Reference')
  await page.waitForSelector('.reference-main')
  await page.emulateMediaType('print')
  await wait(400)
  const printState = await page.evaluate(() => {
    const topbar = document.querySelector('.topbar')
    const rail = document.querySelector('.rail')
    return {
      topbar: topbar ? getComputedStyle(topbar).display : 'missing',
      rail: rail ? getComputedStyle(rail).display : 'missing',
      body: getComputedStyle(document.body).backgroundColor,
    }
  })
  check('print hides the top bar', printState.topbar === 'none', printState.topbar)
  check('print hides the rail', printState.rail === 'none', printState.rail)
  check('print uses a white page', printState.body === 'rgb(255, 255, 255)', printState.body)
  await page.screenshot({ path: 'shots/16-print.png', fullPage: true })
  await page.emulateMediaType(null)
  check('print view keeps the vocabulary', (await page.$$('.ref-table tbody tr')).length === 2)

  // --- phone ------------------------------------------------------------
  await page.setViewport({ width: 673, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await wait(600)
  await clickText(page, '.rail-nav button', 'Grammar')
  await page.waitForSelector('.grammar-main')
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  check('phone: grammar does not overflow', overflow <= 1, `${overflow}px`)
  await page.screenshot({ path: 'shots/17-grammar-phone.png' })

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
