/**
 * Slice 1 acceptance run.
 *   node tools/verify-slice1.mjs
 * Exercises the real UI: create projects, import an image, draw a symbol,
 * name it, key it, reload, export, wipe, import, and check the phone layout.
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs/promises'
import path from 'node:path'

import { CHROME } from './local.mjs'
const URL = 'http://127.0.0.1:5174'
const DOWNLOADS = path.resolve('shots/downloads')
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
    if (r.url().startsWith('data:')) return
    errors.push(`request failed: ${r.url()} ${r.failure()?.errorText ?? ''}`)
  })
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text())
  })
  await page.setViewport({ width: 1376, height: 768 })

  const client = await page.createCDPSession()
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS })

  await page.goto(URL, { waitUntil: 'networkidle2' })
  await page.waitForSelector('.topbar')
  // Start from a clean database so runs are repeatable.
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

  // --- project 1 -------------------------------------------------------
  await page.click('.mini-add')
  await page.waitForSelector('.modal')
  await page.type('.modal input.input', 'Test Language')
  await page.click('.modal .btn.primary')
  await page.waitForSelector('.project-row.on')
  check('create project', (await text(page, '.project-row.on')).includes('Test Language'))

  // --- import an image and frame one glyph ------------------------------
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 400
    canvas.height = 400
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#f5f5f5'
    ctx.beginPath()
    ctx.arc(200, 200, 120, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#111'
    ctx.fillRect(185, 90, 30, 220)
    return canvas.toDataURL('image/png')
  })
  const glyphPath = path.resolve('shots/test-glyph.png')
  await fs.writeFile(glyphPath, Buffer.from(dataUrl.split(',')[1], 'base64'))

  const imageInput = await page.$('input[type=file][accept="image/*"]')
  await imageInput.uploadFile(glyphPath)
  await page.waitForSelector('.modal-frame', { timeout: 5000 })
  await page.waitForFunction(() => {
    const img = document.querySelector('.frame-stage img')
    return img && img.complete && img.naturalWidth > 0
  })

  // At 1x the image used to fill the square exactly, so one axis had no slack and
  // the picture would not slide at all. It must now move in both directions.
  const frameStage = await page.$('.frame-stage')
  const frameBox = await frameStage.boundingBox()
  const transformOf = () => page.$eval('.frame-stage img', (img) => img.style.transform)
  const beforeDrag = await transformOf()
  await page.mouse.move(frameBox.x + frameBox.width / 2, frameBox.y + frameBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(frameBox.x + frameBox.width / 2 + 40, frameBox.y + frameBox.height / 2 + 35, {
    steps: 6,
  })
  await page.mouse.up()
  await wait(200)
  const afterDrag = await transformOf()
  check('framing: image slides at 1x without zooming', beforeDrag !== afterDrag, afterDrag)

  await clickText(page, '.draw-tools .btn', 'Center')
  await wait(150)
  check('framing: Center resets the position', (await transformOf()) === beforeDrag)

  await clickText(page, '.modal-frame .btn', 'Add symbol')
  await page.waitForSelector('.sym-card', { timeout: 5000 })
  check('image import creates a symbol', (await page.$$('.sym-card')).length === 1)
  check('glyph number assigned', (await text(page, '.sym-id')) === '#001')

  // --- draw a second symbol --------------------------------------------
  await clickText(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.draw-canvas')
  const box = await (await page.$('.draw-canvas')).boundingBox()
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx - 40, cy - 40)
  await page.mouse.down()
  for (let step = 0; step <= 20; step += 1) {
    const angle = (step / 20) * Math.PI * 1.6
    await page.mouse.move(cx + Math.cos(angle) * 55, cy + Math.sin(angle) * 55)
  }
  await page.mouse.up()
  await clickText(page, '.draw-tools .btn', 'Save symbol')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 2)
  check('drawing creates a symbol', true)

  // --- inspector: name, meaning, key -----------------------------------
  await page.type('input[placeholder="Ka"]', 'Tavi')
  await page.type('input[placeholder="Sun"]', 'First light')
  const keyInput = await page.$('input[placeholder="a, sh, ?"]')
  await keyInput.type('a')
  await page.keyboard.press('Enter')
  await page.waitForSelector('.inspector .key-chip')
  check('key added', (await text(page, '.inspector .key-chip')).startsWith('a'))
  check('palette shows the key', (await text(page, '.pal-tile.on .pal-key')).toLowerCase() === 'a')
  check(
    'name reaches the library',
    await page.evaluate(() => [...document.querySelectorAll('.sym-label')].some((n) => n.textContent === 'Tavi')),
  )

  // --- project 2: documented script ------------------------------------
  await page.click('.mini-add')
  await page.waitForSelector('.modal')
  await page.type('.modal input.input', 'Second Script')
  await clickText(page, '.radio-card', 'Documented script')
  await page.click('.modal .btn.primary')
  await page.waitForFunction(() => document.querySelectorAll('.project-row').length === 2)
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 0)
  check('project isolation', true, 'new project starts empty')

  await clickText(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.draw-canvas')
  const box2 = await (await page.$('.draw-canvas')).boundingBox()
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2)
  await page.mouse.down()
  await page.mouse.move(box2.x + box2.width / 2 + 40, box2.y + box2.height / 2 + 40, { steps: 8 })
  await page.mouse.up()
  await clickText(page, '.draw-tools .btn', 'Save symbol')
  await page.waitForSelector('.sym-card')
  check(
    'documented project defaults to Unknown',
    (await text(page, '.inspector .seg-btn.on')) === 'Unknown',
  )

  // --- switch back and reload ------------------------------------------
  await clickText(page, '.project-row', 'Test Language')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 2)
  check('switch back keeps project symbols', true)

  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.sym-card')
  await wait(400)
  check('reload restores the project', (await text(page, '.project-row.on')).includes('Test Language'))
  check('reload keeps symbols', (await page.$$('.sym-card')).length === 2)
  check(
    'reload keeps the name',
    await page.evaluate(() => [...document.querySelectorAll('.sym-label')].some((n) => n.textContent === 'Tavi')),
  )
  check(
    'image bytes survive reload',
    await page.evaluate(() =>
      [...document.querySelectorAll('img.glyph')].some((img) => img.complete && img.naturalWidth > 0),
    ),
  )

  // A reload fired immediately after a keystroke must not outrun the save.
  await clickText(page, '.sym-card', '#001')
  await page.waitForSelector('input[placeholder="Ka"]')
  await page.type('input[placeholder="Ka"]', 'Urn')
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('.sym-card')
  check(
    'edits survive an immediate reload',
    await page.evaluate(() => [...document.querySelectorAll('.sym-label')].some((n) => n.textContent === 'Urn')),
  )

  await clickText(page, '.sym-card', 'Tavi')
  await wait(300)
  await page.screenshot({ path: 'shots/02-populated.png' })

  // --- export -----------------------------------------------------------
  await clickText(page, '.tb-btn', 'Export')
  const expected = path.join(DOWNLOADS, 'test-language.conlang.json')
  let bundle = null
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      bundle = JSON.parse(await fs.readFile(expected, 'utf8'))
      break
    } catch {
      await wait(250)
    }
  }
  check('export produces a bundle', Boolean(bundle))
  if (bundle) {
    check('bundle format version', bundle.formatVersion === 1, String(bundle.formatVersion))
    check('bundle has both symbols', bundle.entries?.length === 2, String(bundle.entries?.length))
    check('bundle embeds both images', bundle.assets?.length === 2, String(bundle.assets?.length))
    const keyed = bundle.entries?.find((entry) => entry.keys?.includes('a'))
    check('bundle keeps the key', Boolean(keyed))
    check('bundle keeps the name', keyed?.name === 'Tavi')
  }

  // --- wipe -------------------------------------------------------------
  await page.evaluate(async () => {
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
  check('wipe empties the workspace', (await page.$$('.project-row')).length === 0)

  // --- import -----------------------------------------------------------
  const importInput = await page.$('input[type=file][accept*="json"]')
  await importInput.uploadFile(expected)
  await page.waitForSelector('.sym-card', { timeout: 8000 })
  await wait(500)
  check('import restores the project', (await text(page, '.project-row.on')).includes('Test Language'))
  check('import restores both symbols', (await page.$$('.sym-card')).length === 2)
  check(
    'import restores the name',
    await page.evaluate(() => [...document.querySelectorAll('.sym-label')].some((n) => n.textContent === 'Tavi')),
  )
  check(
    'import restores the image',
    await page.evaluate(() =>
      [...document.querySelectorAll('img.glyph')].some((img) => img.complete && img.naturalWidth > 0),
    ),
  )
  check(
    'import restores the key',
    await page.evaluate(() => [...document.querySelectorAll('.key-chip')].some((n) => n.textContent?.includes('a'))),
  )

  // --- phone layout -----------------------------------------------------
  await page.setViewport({ width: 673, height: 800, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await wait(500)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  check('phone: no horizontal overflow', overflow <= 1, `${overflow}px`)
  const railVisible = await page.evaluate(() => {
    const rail = document.querySelector('.rail')
    return Boolean(rail && rail.getBoundingClientRect().width > 100)
  })
  check('phone: rail and palette visible', railVisible)
  await page.screenshot({ path: 'shots/03-phone.png' })

  const firstCard = await page.$('.sym-card')
  await firstCard.tap()
  await wait(350)
  const sheetOpen = await page.evaluate(() => {
    const insp = document.querySelector('.inspector')
    if (!insp) return false
    const rect = insp.getBoundingClientRect()
    return insp.classList.contains('open') && rect.top < window.innerHeight
  })
  check('phone: inspector opens as a sheet', sheetOpen)
  await page.screenshot({ path: 'shots/04-phone-sheet.png' })

  await browser.close()

  const failures = results.filter((item) => !item.ok)
  console.log(`\n${results.length - failures.length}/${results.length} passed`)
  if (errors.length) {
    console.log('\npage errors:\n' + errors.join('\n'))
  }
  if (failures.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  // Never leave Chrome and Node hanging if an assertion path throws.
  process.exit(1)
})
