/**
 * Slice 2 acceptance run: composing a combined symbol.
 *   node tools/verify-slice2.mjs
 * Covers layers, starting layouts, drag + snapping, weight, ancestry, reload,
 * bundle round-trip, and the phone composer.
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs/promises'
import path from 'node:path'

import { CHROME } from './local.mjs'
const URL = 'http://127.0.0.1:5174'
const DOWNLOADS = path.resolve('shots/downloads-s2')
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

async function drawStroke(page, offsetX = 0) {
  await clickText(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.draw-canvas')
  const box = await (await page.$('.draw-canvas')).boundingBox()
  const cx = box.x + box.width / 2 + offsetX
  const cy = box.y + box.height / 2
  await page.mouse.move(cx - 45, cy)
  await page.mouse.down()
  for (let step = 0; step <= 24; step += 1) {
    const angle = (step / 24) * Math.PI * 2
    await page.mouse.move(cx + Math.cos(angle) * 55, cy + Math.sin(angle) * 55)
  }
  await page.mouse.up()
  await clickText(page, '.draw-tools .btn', 'Save symbol')
  await page.waitForFunction(() => !document.querySelector('.modal-draw'))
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

  // --- project + two drawn symbols -------------------------------------
  await page.click('.mini-add')
  await page.waitForSelector('.modal-narrow')
  await page.type('.modal-narrow input.input', 'Compose Test')
  await page.click('.modal-narrow .btn.primary')
  await page.waitForSelector('.project-row.on')

  await drawStroke(page)
  await page.waitForSelector('.sym-card')
  await page.type('input[placeholder="Ka"]', 'Sun')
  await wait(150)

  await drawStroke(page, 30)
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 2)
  await page.type('input[placeholder="Ka"]', 'Water')
  await wait(150)

  // --- composer ---------------------------------------------------------
  await clickText(page, '.lib-head .btn', 'Compose')
  await page.waitForSelector('.modal-compose')
  check('composer opens', true)
  check('picker lists the project symbols', (await page.$$('.picker-tile')).length === 2)

  const picker = await page.$$('.picker-tile')
  await picker[0].click()
  await picker[1].click()
  await wait(250)
  check('two layers added', (await page.$$('.composer-stage .comp-layer')).length === 2)

  await clickText(page, '.compose-presets .btn', 'Side-by-Side')
  await wait(250)
  const lefts = await page.$$eval('.composer-stage .comp-layer', (nodes) =>
    nodes.map((node) => node.style.left),
  )
  check('side-by-side starts the layers apart', lefts[0] !== lefts[1], lefts.join(' / '))

  // Drag the first layer to the centre; it should snap to exactly 50%.
  const layerBox = await (await page.$('.composer-stage .comp-layer')).boundingBox()
  const stageBox = await (await page.$('.composer-stage')).boundingBox()
  await page.mouse.move(layerBox.x + layerBox.width / 2, layerBox.y + layerBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(stageBox.x + stageBox.width / 2 + 2, stageBox.y + stageBox.height / 2)
  await page.mouse.up()
  await wait(200)
  const snappedLeft = await page.$eval('.composer-stage .comp-layer', (node) => node.style.left)
  check('dragging snaps to the em centre', snappedLeft === '50%', snappedLeft)

  // Weight control: only meaningful with drawn strokes.
  check(
    'weight is enabled for drawn layers',
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.slider-row')]
      const weight = rows.find((row) => row.textContent?.startsWith('Weight'))
      const input = weight?.querySelector('input')
      return Boolean(input && !input.disabled)
    }),
  )

  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.slider-row')]
    const weight = rows.find((row) => row.textContent?.startsWith('Weight'))
    const input = weight?.querySelector('input')
    if (!input) return
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, '150')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await wait(300)
  check('weight reads back 1.5x', (await text(page, '.weight .slider-value')) === '1.5×')
  check(
    'composer explains the weight scope',
    (await text(page, '.compose-panel .compose-hint')).includes('drawn strokes only'),
  )

  await page.screenshot({ path: 'shots/06-composer.png' })
  await clickText(page, '.modal-compose .btn', 'Save symbol')
  await page.waitForFunction(() => !document.querySelector('.modal-compose'))
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 3)
  check('composite saved as a new symbol', (await page.$$('.sym-card')).length === 3)

  check(
    'composite renders its layers in the library',
    await page.evaluate(() => {
      const composites = [...document.querySelectorAll('.sym-card .composite')]
      return composites.some((node) => node.querySelectorAll('.comp-layer').length === 2)
    }),
  )

  await page.type('input[placeholder="Ka"]', 'Dawn')
  await wait(150)
  const ancestry = await page.$$eval('.inspector .ancestor-chip', (nodes) =>
    nodes.map((node) => node.textContent?.trim()),
  )
  check('ancestry recorded', ancestry.length === 2, ancestry.join(' + '))

  // --- stale ancestry marker -------------------------------------------
  await clickText(page, '.sym-card', 'Sun')
  await page.waitForSelector('input[placeholder="Ka"]')
  await page.type('input[placeholder="Ka"]', 'light')
  await wait(200)
  await clickText(page, '.sym-card', 'Dawn')
  await wait(250)
  check(
    'a changed component is flagged, not re-embedded',
    (await page.$$('.inspector .stale-dot')).length > 0,
  )

  await page.screenshot({ path: 'shots/07-composite.png' })

  // --- reload -----------------------------------------------------------
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.sym-card')
  check(
    'composite survives reload',
    await page.evaluate(() =>
      [...document.querySelectorAll('.sym-card .composite')].some(
        (node) => node.querySelectorAll('.comp-layer').length === 2,
      ),
    ),
  )

  // --- export / wipe / import -------------------------------------------
  await clickText(page, '.tb-btn', 'Export')
  const file = path.join(DOWNLOADS, 'compose-test.conlang.json')
  let bundle = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      bundle = JSON.parse(await fs.readFile(file, 'utf8'))
      break
    } catch {
      await wait(250)
    }
  }
  check('export produced a bundle', Boolean(bundle))
  const composite = bundle?.entries?.find((entry) => entry.visual?.kind === 'composite')
  check('bundle keeps the composite', Boolean(composite))
  check('bundle keeps both layers', composite?.visual?.components?.length === 2)
  check('bundle keeps the weight', composite?.visual?.strokeWeight === 1.5, String(composite?.visual?.strokeWeight))
  check('bundle keeps ancestry', composite?.ancestry?.length === 2)
  check('bundle keeps derivedFrom', composite?.derivedFrom?.length === 2)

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
  await wait(500)
  check(
    'import remaps layer ids so the composite still draws',
    await page.evaluate(() =>
      [...document.querySelectorAll('.sym-card .composite')].some(
        (node) => node.querySelectorAll('.comp-layer').length === 2,
      ),
    ),
  )
  await clickText(page, '.sym-card', 'Dawn')
  await wait(300)
  check(
    'import keeps ancestry pointing at the right symbols',
    (await page.$$eval(
      '.inspector .ancestor-chip',
      (nodes) => nodes.filter((node) => !(node.textContent ?? '').toLowerCase().includes('removed')).length,
    )) === 2,
  )

  // --- phone ------------------------------------------------------------
  await page.setViewport({ width: 673, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await wait(400)
  await clickText(page, '.lib-head .btn', 'Compose')
  await page.waitForSelector('.modal-compose')
  await wait(400)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  check('phone: composer does not overflow', overflow <= 1, `${overflow}px`)
  const stageWidth = await page.evaluate(() => {
    const stage = document.querySelector('.composer-stage')
    return stage ? stage.getBoundingClientRect().width : 0
  })
  check('phone: em stage is usable', stageWidth > 200, `${Math.round(stageWidth)}px`)
  await page.screenshot({ path: 'shots/08-composer-phone.png' })

  await browser.close()

  const failures = results.filter((item) => !item.ok)
  console.log(`\n${results.length - failures.length}/${results.length} passed`)
  if (errors.length) console.log('\npage errors:\n' + [...new Set(errors)].join('\n'))
  if (failures.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  // Never leave Chrome and Node hanging if an assertion path throws.
  process.exit(1)
})
