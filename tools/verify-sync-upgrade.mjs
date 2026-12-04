/**
 * The upgrade the phone goes through on a deploy: data made in the live build (dist/), then the new
 * build (dist-test/) served on the same address while the old service worker is still installed.
 * It also covers the two builds side by side: a phone still running the old build while the laptop
 * already has the new one (the Draw tool's curves must survive the old build touching the symbol).
 *   npx vite build --outDir dist-test --emptyOutDir && node tools/verify-sync-upgrade.mjs
 * Run it BEFORE deploying, while dist/ is still the old build.
 * (The first version of this file checked the move from the pre-sync build to the sync build.)
 */
import puppeteer from 'puppeteer-core'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CHROME } from './local.mjs'
const PORT = 5197
const URL = `http://127.0.0.1:${PORT}`
const results = []
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

async function startServer(dataDir, dist) {
  const child = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', CONLANG_DATA: dataDir, CONLANG_DIST: dist },
    stdio: 'ignore',
  })
  for (let i = 0; i < 50; i += 1) {
    try {
      if ((await fetch(`${URL}/api/sync/hello`)).ok) return child
    } catch {
      /* not up yet */
    }
    await wait(100)
  }
  child.kill()
  throw new Error('test server did not start')
}

async function clickText(page, selector, text) {
  const ok = await page.evaluate(
    (sel, wanted) => {
      const node = [...document.querySelectorAll(sel)].find((n) => (n.textContent ?? '').includes(wanted))
      node?.click()
      return Boolean(node)
    },
    selector,
    text,
  )
  if (!ok) throw new Error(`Could not find ${selector} containing "${text}"`)
}

const labels = (page) => page.evaluate(() => [...document.querySelectorAll('.sym-label')].map((n) => n.textContent))

/** Which build a page is running: the bundle its index.html loaded. */
const running = (page) => page.evaluate(() => document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? '')

async function scriptOf(dist) {
  const html = await readFile(join(dist, 'index.html'), 'utf8')
  return html.match(/\/assets\/index-[\w-]+\.js/)?.[0] ?? ''
}

/** Tap the chip and wait for a fresh, complete sync. */
async function sync(page) {
  const before = await page.$eval('[data-testid=sync-chip]', (n) => n.dataset.last ?? '')
  await page.click('[data-testid=sync-chip]')
  await page.waitForFunction(
    (prev) => {
      const chip = document.querySelector('[data-testid=sync-chip]')
      return chip && chip.dataset.last && chip.dataset.last !== prev && chip.dataset.state === 'synced' && chip.dataset.pending === '0'
    },
    { timeout: 20000 },
    before,
  )
  await wait(80)
  await page.evaluate(() => document.querySelector('.toast')?.click())
}

async function drawStroke(page, from, to) {
  await page.waitForSelector('.draw-canvas')
  const box = await (await page.$('.draw-canvas')).boundingBox()
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1])
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 12 })
  await page.mouse.up()
  await wait(400)
}

async function selectSymbol(page, label) {
  await page.evaluate((wanted) => {
    const card = [...document.querySelectorAll('.sym-card')].find((c) => c.querySelector('.sym-label')?.textContent === wanted)
    card?.click()
  }, label)
  await page.waitForSelector('.inspector input[placeholder="Ka"]', { visible: true })
}

async function rename(page, from, to) {
  await selectSymbol(page, from)
  await wait(400) // the phone's details sheet slides in
  await page.$eval('.inspector input[placeholder="Ka"]', (input) => {
    input.focus()
    input.select()
  })
  await page.keyboard.press('Backspace')
  await page.type('.inspector input[placeholder="Ka"]', to)
  await wait(400)
}

async function readRecords(dataDir, collection) {
  const folder = join(dataDir, 'records', collection)
  const out = []
  for (const name of await readdir(folder).catch(() => [])) out.push(JSON.parse(await readFile(join(folder, name), 'utf8')).record)
  return out
}

async function main() {
  const dataDir = await mkdtemp(join(tmpdir(), 'conlang-sync-upgrade-'))
  const liveScript = await scriptOf('dist')
  const newScript = await scriptOf('dist-test')
  check('dist/ (live) and dist-test/ (new) are different builds', liveScript && newScript && liveScript !== newScript, `${liveScript} vs ${newScript}`)
  let server = await startServer(dataDir, 'dist')
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new' })
  try {
    const errors = []
    const device = async (name, viewport) => {
      const context = await browser.createBrowserContext()
      const page = await context.newPage()
      page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
      page.on('dialog', (dialog) => void dialog.accept())
      await page.setViewport(viewport)
      return page
    }

    // --- the live build: real data, the way the phone has it today ---------------------------
    const phone = await device('phone', { width: 475, height: 557, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    await phone.goto(URL, { waitUntil: 'networkidle2' })
    await phone.waitForSelector('.topbar')
    await phone.click('.mini-add')
    await phone.waitForSelector('.modal')
    await phone.type('.modal input.input', 'Old Phone Project')
    await phone.click('.modal .btn.primary')
    await phone.waitForSelector('.project-row.on')
    await clickText(phone, '.lib-head .btn', 'Draw')
    await drawStroke(phone, [0.15, 0.15], [0.85, 0.85])
    await clickText(phone, '.draw-tools .btn', 'Save symbol')
    await phone.waitForSelector('.inspector input[placeholder="Ka"]', { visible: true })
    await phone.type('.inspector input[placeholder="Ka"]', 'Elder')
    await wait(400)
    await phone.reload({ waitUntil: 'networkidle2' })
    check('live build: its service worker is in control (like the installed phone app)', await phone.evaluate(() => Boolean(navigator.serviceWorker?.controller)))
    check('live build: data saved', (await labels(phone)).includes('Elder'))
    check('live build: the phone runs the live build', (await running(phone)) === liveScript, await running(phone))
    await phone.waitForSelector('[data-testid=sync-chip]')
    await sync(phone)
    check('live build: the symbol reaches the laptop store', (await readRecords(dataDir, 'entries')).some((e) => e.name === 'Elder'))

    // --- deploy the new build; the phone keeps running the old one in memory ------------------
    server.kill()
    await wait(300)
    server = await startServer(dataDir, 'dist-test')

    const laptop = await device('laptop', { width: 1280, height: 800 })
    await laptop.goto(URL, { waitUntil: 'networkidle2' })
    await laptop.waitForSelector('[data-testid=sync-chip]')
    await sync(laptop)
    await laptop.waitForFunction(() => [...document.querySelectorAll('.sym-label')].some((n) => n.textContent === 'Elder'), { timeout: 10000 }).catch(() => undefined)
    check('new build: sees the old data', (await labels(laptop)).includes('Elder'))
    check('new build: the laptop runs the new build', (await running(laptop)) === newScript, await running(laptop))
    await selectSymbol(laptop, 'Elder')
    const offer = await laptop.$eval('.insp-draw .btn', (b) => b.textContent.trim()).catch(() => '')
    check('new build: the live build\'s drawing opens in the Draw tool', offer === 'Edit drawing' || offer === 'Redraw', offer)

    await clickText(laptop, '.lib-head .btn', 'Draw')
    await drawStroke(laptop, [0.2, 0.5], [0.8, 0.5])
    await drawStroke(laptop, [0.5, 0.2], [0.5, 0.8])
    await clickText(laptop, '.draw-tools .btn', 'Save symbol')
    await laptop.waitForFunction(() => !document.querySelector('.draw-canvas'))
    await laptop.waitForSelector('.inspector input[placeholder="Ka"]', { visible: true })
    await laptop.type('.inspector input[placeholder="Ka"]', 'Cross')
    await wait(400)
    await sync(laptop)
    const crossStored = (await readRecords(dataDir, 'entries')).find((e) => e.name === 'Cross')
    check('new build: a drawing with curves reaches the laptop store', crossStored?.visual?.vector?.strokes?.length === 2)

    // --- the phone, still on the old build, receives it and touches it -----------------------
    await sync(phone)
    await phone.waitForFunction(() => [...document.querySelectorAll('.sym-label')].some((n) => n.textContent === 'Cross'), { timeout: 10000 }).catch(() => undefined)
    const crossImage = await phone.evaluate(() => {
      const card = [...document.querySelectorAll('.sym-card')].find((c) => c.querySelector('.sym-label')?.textContent === 'Cross')
      const img = card?.querySelector('img')
      return Boolean(img && img.complete && img.naturalWidth > 0)
    })
    check('old build: shows the new drawing as a picture', crossImage)
    check('old build: the phone is still running the live build here', (await running(phone)) === liveScript, await running(phone))
    await rename(phone, 'Cross', 'Cross Old')
    await sync(phone)
    const afterOld = (await readRecords(dataDir, 'entries')).find((e) => e.id === crossStored?.id)
    check(
      'old build: renaming it keeps the curves',
      afterOld?.name === 'Cross Old' && afterOld.visual?.vector?.strokes?.length === 2,
      JSON.stringify({ name: afterOld?.name, strokes: afterOld?.visual?.vector?.strokes?.length }),
    )
    await sync(laptop)
    await laptop.waitForFunction(() => [...document.querySelectorAll('.sym-label')].some((n) => n.textContent === 'Cross Old'), { timeout: 10000 }).catch(() => undefined)
    await selectSymbol(laptop, 'Cross Old')
    const stillEditable = await laptop.$eval('.insp-draw .btn', (b) => b.textContent.trim()).catch(() => '')
    check('new build: after the old build touched it, it is still editable', stillEditable === 'Edit drawing', stillEditable)

    // --- the phone reopens and picks up the new build ----------------------------------------
    await phone.reload({ waitUntil: 'networkidle2' })
    await phone.waitForSelector('.topbar')
    if ((await running(phone)) !== newScript) {
      // The old worker may serve the old shell once; a second open picks up the new build.
      await phone.reload({ waitUntil: 'networkidle2' })
      await phone.waitForSelector('.topbar')
    }
    check('phone after reopening: runs the new build', (await running(phone)) === newScript, await running(phone))
    await selectSymbol(phone, 'Cross Old')
    const upgraded = await phone.$eval('.insp-draw .btn', (b) => b.textContent.trim()).catch(() => '')
    check('phone after reopening: the drawing opens in Edit drawing', upgraded === 'Edit drawing', upgraded)
    check('phone after reopening: the old data is still there', (await labels(phone)).includes('Elder'))
    await phone.waitForFunction(() => document.querySelector('[data-testid=sync-chip]')?.dataset.state === 'synced', { timeout: 30000 }).catch(() => undefined)
    check('phone after reopening: syncs', (await phone.$eval('[data-testid=sync-chip]', (n) => n.dataset.state)) === 'synced')
    const assetFiles = (await readdir(join(dataDir, 'assets'))).filter((name) => name.endsWith('.bin'))
    check('laptop store: both pictures are kept as .bin files', assetFiles.length === 2, assetFiles.join(', '))
    check('no page errors', errors.length === 0, errors.join(' | '))
  } finally {
    await browser.close()
    server.kill()
    await rm(dataDir, { recursive: true, force: true })
  }
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
  if (failed.length) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
