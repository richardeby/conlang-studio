/**
 * Sync acceptance run: two devices against a throwaway laptop store.
 *   npx vite build --outDir dist-test --emptyOutDir && node tools/verify-sync.mjs
 *
 * Starts server.mjs on a test port with a temp data folder and the dist-test build (never the live
 * data or the live dist), opens a "phone" (475 x 557, touch) and a "laptop" (1280 x 800) in separate
 * browser profiles, and drives the real UI: create, draw, rename, offline edits on both, a glyph
 * number clash, deletes, a reload before the sync timer fires, and an offline launch.
 */
import puppeteer from 'puppeteer-core'
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CHROME } from './local.mjs'
const PORT = 5196
const URL = `http://127.0.0.1:${PORT}`
const results = []
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

async function startServer(dataDir) {
  const child = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', CONLANG_DATA: dataDir, CONLANG_DIST: 'dist-test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (chunk) => (log += chunk))
  child.stderr.on('data', (chunk) => (log += chunk))
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`${URL}/api/sync/hello`)
      if (res.ok) return child
    } catch {
      /* not up yet */
    }
    await wait(100)
  }
  child.kill()
  throw new Error(`test server did not start:\n${log}`)
}

async function clickText(page, selector, text) {
  const clicked = await page.evaluate(
    (sel, wanted) => {
      const node = [...document.querySelectorAll(sel)].find((n) => (n.textContent ?? '').includes(wanted))
      if (!node) return false
      node.click()
      return true
    },
    selector,
    text,
  )
  if (!clicked) throw new Error(`Could not find ${selector} containing "${text}"`)
}

/** Tap the sync chip like a person, then wait for a fresh, complete sync. */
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
  await dismissToast(page)
}

async function dismissToast(page) {
  await wait(80)
  await page.evaluate(() => document.querySelector('.toast')?.click())
}

async function draw(page) {
  await clickText(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.draw-canvas')
  const box = await (await page.$('.draw-canvas')).boundingBox()
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx - 30, cy - 30)
  await page.mouse.down()
  await page.mouse.move(cx + 30, cy + 30, { steps: 10 })
  await page.mouse.up()
  await clickText(page, '.draw-tools .btn', 'Save symbol')
  await page.waitForFunction(() => !document.querySelector('.draw-canvas'))
  await dismissToast(page)
}

async function rename(page, glyphLabel, name) {
  // glyphLabel is the "#00N" id shown on the card
  await page.evaluate((label) => {
    const card = [...document.querySelectorAll('.sym-card')].find((c) => c.querySelector('.sym-id')?.textContent === label)
    card?.click()
  }, glyphLabel)
  await page.waitForSelector('.inspector input[placeholder="Ka"]', { visible: true })
  await page.click('.inspector input[placeholder="Ka"]')
  await page.keyboard.down('Control')
  await page.keyboard.press('KeyA')
  await page.keyboard.up('Control')
  await page.keyboard.press('Backspace')
  await page.type('.inspector input[placeholder="Ka"]', name)
  await wait(300)
}

const symbols = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.sym-card')].map((card) => ({
      id: card.querySelector('.sym-id')?.textContent ?? '',
      label: card.querySelector('.sym-label')?.textContent ?? '',
      img: (() => {
        const img = card.querySelector('img')
        return img ? img.complete && img.naturalWidth > 0 : null
      })(),
    })),
  )

/** Live symbols as the device stored them (IndexedDB), oldest glyph number first. */
const storedEntries = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('conlang-studio')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const request = open.result.transaction('entries').objectStore('entries').getAll()
          request.onsuccess = () => {
            open.result.close()
            resolve(request.result.filter((e) => !e.deletedAt).sort((a, b) => a.glyphNumber - b.glyphNumber))
          }
          request.onerror = () => reject(request.error)
        }
      }),
  )

const projects = (page) =>
  page.evaluate(() => [...document.querySelectorAll('.project-row')].map((row) => (row.textContent ?? '').trim()))

async function main() {
  const dataDir = await mkdtemp(join(tmpdir(), 'conlang-sync-e2e-'))
  const server = await startServer(dataDir)
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--hide-scrollbars'] })
  const errors = []

  async function device(name, viewport) {
    const context = await browser.createBrowserContext()
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`))
    page.on('dialog', (dialog) => void dialog.accept())
    await page.setViewport(viewport)
    await page.goto(URL, { waitUntil: 'networkidle2' })
    await page.waitForSelector('[data-testid=sync-chip]')
    return page
  }

  try {
    const phone = await device('phone', { width: 475, height: 557, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    const laptop = await device('laptop', { width: 1280, height: 800 })

    // --- 1. the phone makes a project and a symbol, and sends them ---------------------------
    await phone.click('.mini-add')
    await phone.waitForSelector('.modal')
    await phone.type('.modal input.input', 'Sync Test')
    await phone.click('.modal .btn.primary')
    await phone.waitForSelector('.project-row.on')
    await dismissToast(phone)
    await draw(phone)
    await sync(phone)
    check('phone: chip says synced with nothing waiting', true)

    // --- 2. the laptop receives them, picture included ---------------------------------------
    await sync(laptop)
    await laptop.waitForFunction(() => document.querySelectorAll('.sym-card').length === 1, { timeout: 10000 })
    const onLaptop = await symbols(laptop)
    check('laptop: the phone project arrives', (await projects(laptop)).some((p) => p.includes('Sync Test')))
    check('laptop: the symbol arrives with its number', onLaptop.length === 1 && onLaptop[0].id === '#001', JSON.stringify(onLaptop))
    await laptop.waitForFunction(() => {
      const img = document.querySelector('.sym-card img')
      return img && img.complete && img.naturalWidth > 0
    }, { timeout: 10000 }).catch(() => undefined)
    check('laptop: the drawn picture shows', (await symbols(laptop))[0]?.img === true)

    // --- 2b. the drawing's curves travel; a drawing edited on the laptop reaches the phone -------
    const laptopFirst = (await storedEntries(laptop))[0]
    check('laptop: the symbol arrives with its curves', laptopFirst?.visual?.vector?.strokes?.length === 1)
    const onDisk = await readFile(join(dataDir, 'records', 'entries', `${laptopFirst?.id}.json`), 'utf8').catch(() => '')
    check('laptop store: the record file holds the curves', onDisk.includes('"vector"') && onDisk.includes('"segments"'))
    await laptop.evaluate(() => [...document.querySelectorAll('.sym-card')].find((c) => c.querySelector('.sym-id')?.textContent === '#001')?.click())
    await laptop.waitForSelector('.insp-draw .btn', { visible: true })
    check('laptop: the synced drawing offers Edit drawing', (await laptop.$eval('.insp-draw .btn', (b) => b.textContent.trim())) === 'Edit drawing')
    await laptop.click('.insp-draw .btn')
    await laptop.waitForSelector('.draw-canvas')
    {
      const box = await (await laptop.$('.draw-canvas')).boundingBox()
      await laptop.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.8)
      await laptop.mouse.down()
      await laptop.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8, { steps: 12 })
      await laptop.mouse.up()
    }
    await clickText(laptop, '.draw-tools .btn', 'Save symbol')
    await laptop.waitForFunction(() => !document.querySelector('.draw-canvas'))
    await dismissToast(laptop)
    await sync(laptop)
    await sync(phone)
    await phone.waitForFunction(
      () => new Promise((resolve) => {
        const open = indexedDB.open('conlang-studio')
        open.onsuccess = () => {
          const request = open.result.transaction('entries').objectStore('entries').getAll()
          request.onsuccess = () => {
            open.result.close()
            resolve(request.result.some((e) => !e.deletedAt && e.visual?.vector?.strokes?.length === 2))
          }
        }
      }),
      { timeout: 10000 },
    ).catch(() => undefined)
    const phoneFirst = (await storedEntries(phone))[0]
    check(
      'phone: the drawing edited on the laptop arrives, curves and new picture',
      phoneFirst?.visual?.vector?.strokes?.length === 2 && phoneFirst.visual.assetId === (await storedEntries(laptop))[0]?.visual?.assetId && phoneFirst.visual.assetId !== laptopFirst?.visual?.assetId,
    )
    await phone.waitForFunction(() => {
      const img = document.querySelector('.sym-card img')
      return img && img.complete && img.naturalWidth > 0
    }, { timeout: 10000 }).catch(() => undefined)
    check('phone: the new picture shows', (await symbols(phone))[0]?.img === true)

    // --- 3. an edit on the laptop reaches the phone ------------------------------------------
    await rename(laptop, '#001', 'Kessa')
    await sync(laptop)
    await sync(phone)
    await phone.waitForFunction(() => [...document.querySelectorAll('.sym-label')].some((n) => n.textContent === 'Kessa'), { timeout: 10000 }).catch(() => undefined)
    check('phone: the laptop rename shows up', (await symbols(phone)).some((s) => s.label === 'Kessa'))

    // --- 4. both offline, both rename the same symbol: newest wins, the other is kept --------
    await phone.setOfflineMode(true)
    await laptop.setOfflineMode(true)
    await rename(phone, '#001', 'PhoneName')
    await wait(1200)
    await rename(laptop, '#001', 'LaptopName')
    await wait(3200) // the edit timer fires and finds no connection
    const offlineChip = await phone.$eval('[data-testid=sync-chip]', (n) => ({ state: n.dataset.state, pending: Number(n.dataset.pending) }))
    check('phone offline: chip shows changes waiting', offlineChip.state === 'waiting' && offlineChip.pending > 0, JSON.stringify(offlineChip))
    await phone.setOfflineMode(false)
    await laptop.setOfflineMode(false)
    await sync(phone)
    await sync(laptop)
    await sync(phone)
    const phoneNames = (await symbols(phone)).map((s) => s.label)
    const laptopNames = (await symbols(laptop)).map((s) => s.label)
    check('conflict: the newer laptop edit wins on both', phoneNames.includes('LaptopName') && laptopNames.includes('LaptopName') && !phoneNames.includes('PhoneName'), `phone ${phoneNames} / laptop ${laptopNames}`)
    const entryHistory = join(dataDir, 'history', 'entries')
    let phoneVersionKept = false
    for (const id of await readdir(entryHistory).catch(() => [])) {
      for (const file of await readdir(join(entryHistory, id))) {
        if ((await readFile(join(entryHistory, id, file), 'utf8')).includes('PhoneName')) phoneVersionKept = true
      }
    }
    check('conflict: the losing phone edit is kept on the laptop', phoneVersionKept)

    // --- 5. both offline, both add a symbol: numbers are settled, nothing is lost ------------
    await phone.setOfflineMode(true)
    await laptop.setOfflineMode(true)
    await draw(phone)
    await draw(laptop)
    await phone.setOfflineMode(false)
    await laptop.setOfflineMode(false)
    await sync(phone)
    await sync(laptop)
    await sync(phone)
    const phoneIds = (await symbols(phone)).map((s) => s.id).sort()
    const laptopIds = (await symbols(laptop)).map((s) => s.id).sort()
    check('number clash: three symbols, numbered 1 to 3, on both', JSON.stringify(phoneIds) === '["#001","#002","#003"]' && JSON.stringify(laptopIds) === JSON.stringify(phoneIds), `phone ${phoneIds} / laptop ${laptopIds}`)

    // --- 6. deletes travel -------------------------------------------------------------------
    await laptop.evaluate(() => [...document.querySelectorAll('.sym-card')].find((c) => c.querySelector('.sym-id')?.textContent === '#003')?.click())
    await laptop.waitForSelector('.insp-foot .btn.danger', { visible: true })
    await laptop.click('.insp-foot .btn.danger')
    await laptop.waitForFunction(() => document.querySelectorAll('.sym-card').length === 2)
    await sync(laptop)
    await sync(phone)
    await phone.waitForFunction(() => document.querySelectorAll('.sym-card').length === 2, { timeout: 10000 }).catch(() => undefined)
    check('delete: a symbol removed on the laptop leaves the phone', (await symbols(phone)).length === 2)

    // --- 7. an edit right before a reload still gets there -----------------------------------
    await phone.click('.mini-add')
    await phone.waitForSelector('.modal')
    await phone.type('.modal input.input', 'Second Script')
    await phone.click('.modal .btn.primary')
    await phone.waitForFunction(() => [...document.querySelectorAll('.project-row')].some((r) => r.textContent.includes('Second Script')))
    await phone.reload({ waitUntil: 'networkidle2' }) // before the sync timer fires
    await phone.waitForSelector('[data-testid=sync-chip][data-state=synced]', { timeout: 20000 })
    await sync(laptop)
    check('reload: a project made just before a reload reaches the laptop', (await projects(laptop)).some((p) => p.includes('Second Script')))

    // --- 8. a project deleted on the laptop disappears from the phone ------------------------
    await laptop.evaluate(() => {
      const row = [...document.querySelectorAll('.project-row')].find((r) => r.textContent.includes('Sync Test'))
      row?.querySelector('.project-del')?.click()
    })
    await laptop.waitForFunction(() => ![...document.querySelectorAll('.project-row')].some((r) => r.textContent.includes('Sync Test')))
    await sync(laptop)
    await sync(phone)
    check('delete: the deleted project is gone from the phone', !(await projects(phone)).some((p) => p.includes('Sync Test')), JSON.stringify(await projects(phone)))

    // --- 9. offline launch: the app still opens, with its data, and says it is waiting --------
    await phone.setOfflineMode(true)
    await phone.reload({ waitUntil: 'domcontentloaded' })
    await phone.waitForSelector('[data-testid=sync-chip]', { timeout: 15000 })
    await phone.waitForFunction(() => document.querySelector('[data-testid=sync-chip]')?.dataset.state === 'waiting', { timeout: 15000 }).catch(() => undefined)
    const offlineLaunch = await phone.$eval('[data-testid=sync-chip]', (n) => n.dataset.state)
    check('offline launch: opens and says it is offline', offlineLaunch === 'waiting', offlineLaunch)
    check('offline launch: the projects are still there', (await projects(phone)).some((p) => p.includes('Second Script')))
    await phone.setOfflineMode(false)
    const backOnline = await phone
      .waitForFunction(() => document.querySelector('[data-testid=sync-chip]')?.dataset.state === 'synced', { timeout: 15000 })
      .then(() => true)
      .catch(() => false)
    check('back online: it goes green again on its own, no tap needed', backOnline)

    // --- 9b. a word made on the phone reaches the laptop's Dictionary (2026-11-21) -------------
    await phone.evaluate(() => [...document.querySelectorAll('.project-row')].find((r) => r.textContent.includes('Second Script'))?.click())
    await phone.waitForFunction(() => document.querySelector('.top-project-name')?.textContent.includes('Second Script'))
    await draw(phone) // a letter
    // The new letter's details open as a sheet over the library on the phone: close it, as a person would.
    await phone.evaluate(() => document.querySelector('.inspector.open .insp-close')?.click())
    await phone.waitForFunction(() => !document.querySelector('.inspector.open'))
    await phone.click('[data-testid=section-dictionary]')
    await phone.waitForSelector('[data-testid=new-word]')
    await phone.click('[data-testid=new-word]')
    await phone.waitForSelector('.maker-tile')
    await phone.click('.maker-tile')
    await phone.click('[data-testid=maker-start]')
    await phone.waitForSelector('.ge-canvas')
    await clickText(phone, '.ge-head .btn', 'Save word')
    await phone.waitForFunction(() => !document.querySelector('.ge'))
    await dismissToast(phone)
    await sync(phone)
    await sync(laptop)
    await laptop.evaluate(() => [...document.querySelectorAll('.project-row')].find((r) => r.textContent.includes('Second Script'))?.click())
    await laptop.waitForFunction(() => document.querySelector('.top-project-name')?.textContent.includes('Second Script'))
    await laptop.click('[data-testid=section-dictionary]')
    const wordArrived = await laptop
      .waitForFunction(() => document.querySelectorAll('.sym-card[data-word]').length === 1, { timeout: 10000 })
      .then(() => true)
      .catch(() => false)
    const laptopStored = await storedEntries(laptop)
    const syncedWord = laptopStored.find((e) => e.dictionary)
    const itsLetters = laptopStored.filter((e) => !e.dictionary && e.projectId === syncedWord?.projectId)
    check(
      'dictionary: a word made on the phone arrives in the laptop’s Dictionary, with its curves and letters',
      wordArrived && syncedWord?.visual?.vector?.strokes?.length === 1 && JSON.stringify(syncedWord.derivedFrom) === JSON.stringify(itsLetters.map((e) => e.id)),
      JSON.stringify({ wordArrived, derivedFrom: syncedWord?.derivedFrom }),
    )
    // Back to the Alphabet on both, for the header checks below (the new word's sheet is open on the phone).
    await phone.evaluate(() => document.querySelector('.inspector.open .insp-close')?.click())
    await phone.waitForFunction(() => !document.querySelector('.inspector.open'))
    await phone.click('[data-testid=section-alphabet]')
    await phone.waitForFunction(() => document.querySelector('[data-testid=section-alphabet]')?.getAttribute('aria-selected') === 'true')
    await laptop.click('[data-testid=section-alphabet]')
    await laptop.waitForFunction(() => document.querySelector('[data-testid=section-alphabet]')?.getAttribute('aria-selected') === 'true')
    check('dictionary: the laptop’s Alphabet still holds just the letter', (await laptop.$$('.sym-card')).length === 1 && !(await laptop.$('.sym-card[data-word]')))

    // --- the folded library header: labels hidden, buttons do not overlap ---------------------
    const header = await phone.evaluate(() => {
      const buttons = [...document.querySelectorAll('.lib-head .btn')].map((b) => b.getBoundingClientRect())
      const overlap = buttons.some((a, i) => buttons.some((b, j) => j > i && a.right > b.left + 1 && b.right > a.left + 1))
      const visibleLabels = [...document.querySelectorAll('.lib-head .btn span')].filter((s) => getComputedStyle(s).display !== 'none').length
      return { overlap, visibleLabels }
    })
    check('folded: library buttons are icons that do not overlap', !header.overlap && header.visibleLabels === 0, JSON.stringify(header))

    // --- 10. the folded layout still fits with the chip ---------------------------------------
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    check('phone layout: no sideways scrolling with the chip', overflow <= 0, `overflow ${overflow}px`)
    await phone.screenshot({ path: 'shots/sync-phone.png' })
    await laptop.screenshot({ path: 'shots/sync-laptop.png' })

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
