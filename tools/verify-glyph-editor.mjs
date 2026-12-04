/**
 * The Draw tool (Glyph Pad's editor inside ConLang), end to end with real input:
 * touch at the phone's real sizes, mouse and keys on the laptop.
 *   node tools/verify-glyph-editor.mjs        (needs the dev server: npm run dev)
 *
 * Covers: layout at every size, drawing, lines, shapes, edit (select, add point,
 * fill, move), erase, undo/redo, pinch zoom, two drawings back to back, saving
 * curves + picture, Edit drawing (no-change save, real change, discard),
 * Redraw over an old picture, Glyph Pad backup import (and re-import),
 * project export/import keeping the curves, and a damaged curve being dropped.
 */
import puppeteer from 'puppeteer-core'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fitStroke } from '../src/glyph/engine/geometry.mjs'
import { backupText, blankState } from '../src/glyph/engine/library.mjs'
import { phoneCircle, phoneL, phoneLine } from './glyph-engine-tests/strokes.mjs'

import { CHROME } from './local.mjs'
const URL = process.env.CONLANG_URL ?? 'http://127.0.0.1:5174'
const results = []
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== '' ? ` — ${detail}` : ''}`)
}

// ---------- page helpers ----------

async function clickText(page, selector, text) {
  const handle = await page.evaluateHandle(
    (sel, wanted) => [...document.querySelectorAll(sel)].find((n) => (n.textContent ?? '').trim().includes(wanted)) ?? null,
    selector,
    text,
  )
  const element = handle.asElement()
  if (!element) throw new Error(`Could not find ${selector} containing "${text}"`)
  await element.click()
}

async function tapText(page, selector, text) {
  const handle = await page.evaluateHandle(
    (sel, wanted) => [...document.querySelectorAll(sel)].find((n) => (n.textContent ?? '').trim().includes(wanted)) ?? null,
    selector,
    text,
  )
  const element = handle.asElement()
  if (!element) throw new Error(`Could not find ${selector} containing "${text}"`)
  await element.tap()
}

const exists = (page, selector) => page.$(selector).then(Boolean)

/** A finger tap at a person's pace (Chrome's touch emulation drops taps that come too fast). */
async function tap(page, selector) {
  await wait(350)
  await page.tap(selector)
}

async function tapCard(page, index) {
  await closeSheet(page, index)
  // A person waits for a message that covers the card to go first. Since the Numbers and
  // Punctuation tabs (2026-11-22) the folded Library header is two lines, so the first row of cards
  // sits where messages show.
  await page.waitForFunction(
    (n) => {
      const card = document.querySelectorAll('.sym-card')[n]
      if (!card) return true
      const r = card.getBoundingClientRect()
      return !document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.toast')
    },
    { timeout: 8000 },
    index,
  )
  const cards = await page.$$('.sym-card')
  await wait(350)
  await cards[index].tap()
  await page.waitForSelector('.insp-draw .btn')
  await wait(200)
}

/** On the phone the symbol details are a sheet over the library; close it as a person would. */
async function closeSheet(page, index = 0) {
  const covering = await page.evaluate((n) => {
    const card = document.querySelectorAll('.sym-card')[n] ?? document.querySelector('.lib-head .btn')
    if (!card) return false
    const r = card.getBoundingClientRect()
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return !card.contains(top)
  }, index)
  if (covering && (await exists(page, '.insp-close'))) {
    await wait(350)
    await page.tap('.insp-close')
    await wait(300)
  }
}

/** Same drawing within 2.5 %: reading pixels moves Chrome's canvas to CPU drawing, which shifts edge smoothing slightly. */
const same = (a, b) => Math.abs(a - b) <= Math.max(60, Math.max(a, b) * 0.025)

/** A tap on the header title: outside the More sheet, and not a button. */
async function tapTitle(page) {
  const box = await (await page.$('.ge-title h2')).boundingBox()
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
}

async function ink(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('.ge-canvas')
    if (!canvas) return -1
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let i = 3; i < data.length; i += 4) if (data[i] > 128) count++
    return count
  })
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
  const projectName = await page.$eval('.top-project-name', (n) => n.textContent.trim()).catch(() => '')
  const projects = await readStore(page, 'projects')
  const project = projects.find((p) => p.name === projectName && !p.deletedAt)
  const entries = await readStore(page, 'entries')
  return entries.filter((e) => !e.deletedAt && project && e.projectId === project.id).sort((a, b) => a.glyphNumber - b.glyphNumber)
}

async function canvasBox(page) {
  return (await page.$('.ge-canvas')).boundingBox()
}

/** Glyph units (0-512) to page CSS pixels, at the default view. */
function at(box, gx, gy) {
  return { x: box.x + (gx / 512) * box.width, y: box.y + (gy / 512) * box.height }
}

async function fingerStroke(page, points) {
  await page.touchscreen.touchStart(points[0].x, points[0].y)
  for (const p of points.slice(1)) await page.touchscreen.touchMove(p.x, p.y)
  await page.touchscreen.touchEnd()
  // A person lifts and reaches for the next control in well over 300 ms. Chrome's touch
  // emulation drops a tap that lands within ~100 ms of a drag, so the checks keep a human pace.
  await wait(450)
}

async function mouseStroke(page, points) {
  await page.mouse.move(points[0].x, points[0].y)
  await page.mouse.down()
  for (const p of points.slice(1)) await page.mouse.move(p.x, p.y)
  await page.mouse.up()
  await wait(60)
}

/** A shaky finger-like path through glyph points. */
function trail(box, glyphPoints) {
  let seed = 7
  const jitter = () => {
    seed = (seed * 16807) % 2147483647
    return (seed / 2147483647 - 0.5) * 1.2
  }
  return glyphPoints.map(([gx, gy]) => {
    const p = at(box, gx, gy)
    return { x: p.x + jitter(), y: p.y + jitter() }
  })
}

const circlePoints = (cx, cy, r, n = 90) =>
  Array.from({ length: n + 1 }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2) * r, cy + Math.sin((i / n) * Math.PI * 2) * r])
const linePoints = (x1, y1, x2, y2, n = 40) => Array.from({ length: n + 1 }, (_, i) => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n])

async function pinch(page, box) {
  await wait(450)
  const client = await page.createCDPSession()
  const c = at(box, 256, 256)
  const send = (type, d) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: c.x - d, y: c.y, id: 1 }, { x: c.x + d, y: c.y, id: 2 }],
    })
  await send('touchStart', 40)
  for (let d = 44; d <= 120; d += 8) await send('touchMove', d)
  await send('touchEnd', 120)
  await client.detach()
  await wait(120)
}

/** Every visible editor control sits inside the viewport, and the canvas overlaps none of them. */
async function layoutReport(page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth
    const vh = innerHeight
    const rect = (el) => el.getBoundingClientRect()
    const visible = (el) => {
      const r = rect(el)
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
    }
    const stage = rect(document.querySelector('.ge-stage'))
    const controls = [...document.querySelectorAll('.ge-head button, .ge-tools button, .ge-context button, .ge-context .seg')].filter(visible)
    const outside = controls.filter((el) => {
      const r = rect(el)
      return r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5
    })
    const panelBits = [...document.querySelectorAll('.ge-tools, .ge-context')].filter(visible)
    const overlapping = panelBits.filter((el) => {
      const r = rect(el)
      return r.left < stage.right - 0.5 && r.right > stage.left + 0.5 && r.top < stage.bottom - 0.5 && r.bottom > stage.top + 0.5
    })
    const smallTargets = [...document.querySelectorAll('.ge-tools button')].filter(visible).filter((el) => rect(el).height < 44)
    return {
      layout: document.querySelector('.ge')?.getAttribute('data-layout'),
      side: Math.round(stage.width),
      overflowX: document.documentElement.scrollWidth - vw,
      outside: outside.map((el) => el.textContent.trim() || el.getAttribute('aria-label')),
      overlapping: overlapping.map((el) => el.className),
      smallTargets: smallTargets.length,
    }
  })
}

async function newProject(page, name) {
  await page.click('.mini-add')
  await page.waitForSelector('.modal input.input')
  await page.type('.modal input.input', name)
  await page.click('.modal .btn.primary')
  await page.waitForFunction((n) => document.querySelector('.top-project-name')?.textContent.trim() === n, {}, name)
}

async function openDraw(page) {
  // On the phone the new symbol's details open as a sheet over the library; close it first, as a person would.
  const covered = await page.evaluate(() => {
    const button = [...document.querySelectorAll('.lib-head .btn')].find((n) => n.textContent.includes('Draw'))
    if (!button) return false
    const r = button.getBoundingClientRect()
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return !button.contains(top)
  })
  if (covered && (await exists(page, '.insp-close'))) {
    await page.click('.insp-close')
    await wait(300)
  }
  await clickText(page, '.lib-head .btn', 'Draw')
  await page.waitForSelector('.ge-canvas')
  await wait(150)
}

async function saveSymbol(page) {
  await clickText(page, '.ge .draw-tools .btn', 'Save symbol')
  await page.waitForFunction(() => !document.querySelector('.ge'), { timeout: 8000 })
  await wait(150)
}

async function newPage(browser, size) {
  // Downloads only land in a folder for the browser's default profile, so the export run uses it.
  const context = size.downloads ? { close: async () => undefined } : await browser.createBrowserContext()
  const page = size.downloads ? await browser.newPage() : await context.newPage()
  if (size.downloads) {
    const client = await page.createCDPSession()
    await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: size.downloads })
  }
  await page.setViewport({ width: size.width, height: size.height, deviceScaleFactor: 2, hasTouch: !!size.touch, isMobile: false })
  page.on('pageerror', (error) => check(`no page errors (${size.width}x${size.height})`, false, error.message))
  await page.goto(URL, { waitUntil: 'networkidle0' })
  await page.waitForSelector('.app')
  return { context, page }
}

// ---------- the runs ----------

async function layoutAtAllSizes(browser) {
  const sizes = [
    { label: 'folded app', width: 475, height: 661, touch: true, layout: 'narrow', min: 440 },
    { label: 'folded Chrome tab', width: 475, height: 605, touch: true, layout: 'narrow', min: 420 },
    { label: 'unfolded app', width: 932, height: 616, touch: true, layout: 'wide', min: 520 },
    { label: 'unfolded Chrome tab', width: 932, height: 520, touch: true, layout: 'wide', min: 440 },
    { label: 'unfolded portrait', width: 704, height: 845, touch: true, layout: 'narrow', min: 640 },
    { label: 'laptop', width: 1366, height: 657, touch: false, layout: 'wide', min: 560 },
  ]
  for (const size of sizes) {
    const { context, page } = await newPage(browser, size)
    await newProject(page, 'Layout')
    await openDraw(page)
    for (const tool of ['draw', 'shapes', 'edit']) {
      await page.click(`.ge-tool[data-tool="${tool}"]`)
      await wait(80)
      const report = await layoutReport(page)
      const ok =
        report.layout === size.layout &&
        report.side >= size.min &&
        report.overflowX <= 0 &&
        !report.outside.length &&
        !report.overlapping.length &&
        (!size.touch || report.smallTargets === 0)
      check(`layout ${size.label} ${size.width}x${size.height}, ${tool}`, ok, JSON.stringify(report))
    }
    if (size.layout === 'narrow') {
      await page.click('.ge-more-btn')
      await wait(120)
      const sheet = await page.evaluate(() => {
        const r = document.querySelector('.ge-settings').getBoundingClientRect()
        const head = document.querySelector('.ge-head').getBoundingClientRect()
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, headBottom: head.bottom, vw: innerWidth, height: r.height }
      })
      check(
        `More sheet fits on screen (${size.label})`,
        sheet.height > 100 && sheet.top >= sheet.headBottom - 1 && sheet.left >= 0 && sheet.right <= sheet.vw,
        JSON.stringify(sheet),
      )
      await tapTitle(page)
      await wait(120)
      check(`More sheet closes on an outside tap (${size.label})`, !(await page.$eval('.ge', (n) => n.classList.contains('more-open'))))
    }
    await context.close()
  }
}

async function foldedTouchRun(browser) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  await newProject(page, 'Sample Script Test')
  await openDraw(page)
  let box = await canvasBox(page)
  check('folded: Save is off until something is drawn', await page.$eval('.ge .btn.primary', (b) => b.disabled))

  await fingerStroke(page, trail(box, circlePoints(256, 256, 140)))
  const afterCircle = await ink(page)
  check('folded: a finger stroke draws', afterCircle > 1000, `${afterCircle} ink pixels`)

  await tap(page, '.ge-tool[data-tool="line"]')
  await fingerStroke(page, trail(box, linePoints(150, 380, 360, 300)))
  const afterLine = await ink(page)
  check('folded: Line adds a straight stroke', afterLine > afterCircle, `${afterCircle} -> ${afterLine}`)

  await tap(page, '.ge-tool[aria-label="Undo"]')
  await wait(80)
  const undone = await ink(page)
  await tap(page, '.ge-tool[aria-label="Redo"]')
  await wait(80)
  const redone = await ink(page)
  check('folded: Undo and Redo', same(undone, afterCircle) && same(redone, afterLine), `${afterCircle}/${afterLine} -> ${undone} / ${redone}`)

  await tap(page, '.ge-tool[data-tool="shapes"]')
  await tapText(page, '.ge-context .ge-chip', 'Square')
  const keepEven = await page.$eval('.ge-context [role="switch"]', (n) => n.getAttribute('aria-checked'))
  if (keepEven !== 'true') await tapText(page, '.ge-context .ge-chip', 'Keep even')
  await fingerStroke(page, trail(box, linePoints(60, 60, 170, 150, 20)))
  const afterSquare = await ink(page)
  check('folded: Shapes draws a square', afterSquare > afterLine + 500, `${afterLine} -> ${afterSquare}`)

  // two fingers move and zoom; they never draw
  await tap(page, '.ge-tool[data-tool="draw"]')
  await pinch(page, box)
  check('folded: pinch zooms (Reset zoom appears)', await exists(page, '.ge-fit'))
  await tap(page, '.ge-fit')
  await wait(100)
  const afterPinch = await ink(page)
  check('folded: two fingers never draw, Reset zoom restores the view', !(await exists(page, '.ge-fit')) && same(afterPinch, afterSquare), `${afterSquare} -> ${afterPinch}`)

  // edit: select the square on its left edge, fill it
  await tap(page, '.ge-tool[data-tool="edit"]')
  const squareEdge = at(box, 60, 110)
  await page.touchscreen.tap(squareEdge.x, squareEdge.y)
  await wait(120)
  const fillReady = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.ge-context .ge-chip')].find((n) => n.textContent.trim() === 'Fill')
    return b ? !b.disabled : false
  })
  check('folded: tapping a closed shape selects it (Fill offered)', fillReady)
  await tapText(page, '.ge-context .ge-chip', 'Fill')
  await wait(100)
  const filled = await ink(page)
  check('folded: Fill fills the closed shape', filled > afterSquare + 5000, `${afterSquare} -> ${filled}`)

  // select the circle, then a segment, then add a point
  const circleRight = at(box, 396, 256)
  await page.touchscreen.tap(circleRight.x, circleRight.y)
  await wait(100)
  // A second tap on the selected stroke, between its points, picks that segment.
  const addOffered = () =>
    page.evaluate(() => {
      const b = [...document.querySelectorAll('.ge-context .ge-chip')].find((n) => n.textContent.trim() === 'Add point')
      return b ? !b.disabled : false
    })
  let addReady = false
  for (const degrees of [35, 125, 215, 305, 70, 160]) {
    const a = (degrees * Math.PI) / 180
    const spot = at(box, 256 + Math.cos(a) * 140, 256 + Math.sin(a) * 140)
    await page.touchscreen.tap(spot.x, spot.y)
    await wait(400)
    if ((addReady = await addOffered())) break
  }
  check('folded: tapping the selected stroke picks a segment (Add point offered)', addReady)
  const undoBefore = await page.$eval('.ge-tool[aria-label="Undo"]', (b) => b.disabled)
  await tapText(page, '.ge-context .ge-chip', 'Add point')
  await wait(100)
  const removeReady = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.ge-context .ge-chip')].find((n) => n.textContent.trim() === 'Remove point')
    return b ? !b.disabled : false
  })
  check('folded: Add point adds a removable point', !undoBefore && removeReady)

  // More sheet: move the selected stroke right twice
  await tap(page, '.ge-more-btn')
  await wait(120)
  const beforeMove = await ink(page)
  await tap(page, '.ge-settings [aria-label="Move right"]')
  await tap(page, '.ge-settings [aria-label="Move right"]')
  await wait(100)
  const afterMove = await ink(page)
  check('folded: Move right works from the More sheet', afterMove > 0 && Math.abs(afterMove - beforeMove) < beforeMove * 0.2, `${beforeMove} -> ${afterMove}`)
  await tapTitle(page)
  await wait(100)

  // erase the line
  await tap(page, '.ge-tool[data-tool="erase"]')
  const lineMid = at(box, 255, 340)
  await page.touchscreen.tap(lineMid.x, lineMid.y)
  await wait(120)
  const erased = await ink(page)
  check('folded: Erase removes the tapped stroke', erased < afterMove - 300, `${afterMove} -> ${erased}`)

  const savedInk = erased
  await saveSymbol(page)
  let entries = await liveEntries(page)
  const first = entries[0]
  check('folded: saving makes Glyph #001', entries.length === 1 && first.glyphNumber === 1)
  check('folded: the symbol keeps its curves (circle + square)', first?.visual?.kind === 'stroke' && first.visual.vector?.strokes?.length === 2, JSON.stringify(first?.visual?.vector?.strokes?.map((s) => s.closed)))
  check('folded: stored curves are compact (no raw capture)', first.visual.vector.strokes.every((s) => !('source' in s)) && JSON.stringify(first.visual.vector).length < 60000, `${JSON.stringify(first.visual.vector).length} chars`)
  check('folded: the filled square is saved filled', first.visual.vector.strokes.some((s) => s.fill === true))
  const assets = await readStore(page, 'assets')
  check('folded: its picture is stored', assets.some((a) => a.hash === first.visual.assetId && a.width === 512 && a.height === 512))
  check('folded: the library tile shows it', await exists(page, '.sym-card img[data-visual="stroke"]'))

  // second drawing straight after: the editor starts clean
  await openDraw(page)
  check('folded: a second Draw starts empty with the Draw tool', (await ink(page)) === 0 && (await page.$eval('.ge-tool.on', (b) => b.dataset.tool)) === 'draw')
  box = await canvasBox(page)
  await fingerStroke(page, trail(box, linePoints(100, 100, 400, 400)))
  await fingerStroke(page, trail(box, linePoints(400, 100, 100, 400)))
  await saveSymbol(page)
  entries = await liveEntries(page)
  check('folded: second symbol saved as Glyph #002', entries.length === 2 && entries[1].glyphNumber === 2 && entries[1].visual.vector.strokes.length === 2)

  // Edit drawing: reopens the same curves
  await tapCard(page, 0)
  const label = await page.$eval('.insp-draw .btn', (b) => b.textContent.trim())
  check('folded: the inspector offers Edit drawing', label === 'Edit drawing', label)
  await tap(page, '.insp-draw .btn')
  await page.waitForSelector('.ge-canvas')
  await wait(200)
  const title = await page.$eval('.ge-title', (n) => n.textContent)
  check('folded: Edit drawing names the symbol', title.includes('Edit drawing') && title.includes('#001'), title)
  const reopenedInk = await ink(page)
  check('folded: the reopened drawing matches what was saved', same(reopenedInk, savedInk), `${savedInk} vs ${reopenedInk}`)

  // no change: Save closes without a new revision
  await clickText(page, '.ge .draw-tools .btn', 'Save symbol')
  await page.waitForFunction(() => !document.querySelector('.ge'))
  entries = await liveEntries(page)
  check('folded: saving an unchanged drawing changes nothing', entries[0].revision === 1 && entries[0].visual.assetId === first.visual.assetId)

  // discard: Close with changes asks first
  await tap(page, '.insp-draw .btn')
  await page.waitForSelector('.ge-canvas')
  box = await canvasBox(page)
  await fingerStroke(page, trail(box, linePoints(40, 470, 470, 470)))
  const dialogs = []
  const keep = (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  }
  page.once('dialog', keep)
  await tap(page, '.ge-x')
  await wait(200)
  check('folded: closing with changes asks first, and No keeps you drawing', dialogs[0]?.includes('Discard your changes') && (await exists(page, '.ge')), dialogs[0])
  page.once('dialog', (dialog) => void dialog.accept())
  await tap(page, '.ge-x')
  await page.waitForFunction(() => !document.querySelector('.ge'))
  entries = await liveEntries(page)
  check('folded: discarding leaves the symbol as it was', entries[0].revision === 1 && entries[0].visual.vector.strokes.length === 2)

  // a real change: new revision, new picture, same glyph number
  await tap(page, '.insp-draw .btn')
  await page.waitForSelector('.ge-canvas')
  box = await canvasBox(page)
  await fingerStroke(page, trail(box, linePoints(40, 470, 470, 470)))
  await saveSymbol(page)
  entries = await liveEntries(page)
  check(
    'folded: an edited drawing saves as a new revision with a new picture',
    entries[0].revision === 2 && entries[0].glyphNumber === 1 && entries[0].visual.vector.strokes.length === 3 && entries[0].visual.assetId !== first.visual.assetId,
  )
  await context.close()
}

async function laptopMouseRun(browser) {
  const { context, page } = await newPage(browser, { width: 1366, height: 657, touch: false })
  await newProject(page, 'Laptop Test')
  await openDraw(page)
  const box = await canvasBox(page)
  await mouseStroke(page, trail(box, circlePoints(256, 256, 120, 60)))
  const one = await ink(page)
  await mouseStroke(page, trail(box, linePoints(100, 256, 412, 256)))
  const two = await ink(page)
  await page.keyboard.down('Control')
  await page.keyboard.press('z')
  await page.keyboard.up('Control')
  await wait(80)
  const undone = await ink(page)
  await page.keyboard.down('Control')
  await page.keyboard.press('y')
  await page.keyboard.up('Control')
  await wait(80)
  const redone = await ink(page)
  check('laptop: mouse draws; Ctrl+Z and Ctrl+Y undo and redo', one > 1000 && two > one && same(undone, one) && same(redone, two), `${one} ${two} ${undone} ${redone}`)

  // Escape cancels a stroke in progress
  const start = at(box, 60, 460)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + 80, start.y - 10, { steps: 6 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await wait(80)
  check('laptop: Escape cancels the stroke being drawn', same(await ink(page), two))

  // dragging the colour picker is one undo step, not one per tick
  const pastBefore = await page.evaluate(() => window.__glyphEditor.model.past.length)
  await page.$eval('[data-testid="ge-colour"]', (element) => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    for (const colour of ['#ff0000', '#ee2200', '#dd4400', '#cc6600']) {
      setValue.call(element, colour)
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await wait(80)
  const picked = await page.evaluate(() => ({ past: window.__glyphEditor.model.past.length, colour: window.__glyphEditor.model.glyph.colour }))
  await page.keyboard.down('Control')
  await page.keyboard.press('z')
  await page.keyboard.up('Control')
  await wait(80)
  const afterUndo = await page.evaluate(() => window.__glyphEditor.model.glyph.colour)
  check(
    'laptop: a colour pick is one undo step, and Undo restores the colour',
    picked.past === pastBefore + 1 && picked.colour === '#cc6600' && afterUndo === '#f1f1f5',
    `${pastBefore} -> ${picked.past}, ${picked.colour}, undo -> ${afterUndo}`,
  )
  await page.keyboard.down('Control')
  await page.keyboard.press('y')
  await page.keyboard.up('Control')
  await wait(80)

  // brush width is remembered for the next drawing
  const width = await page.$('[data-testid="ge-width"]')
  const wbox = await width.boundingBox()
  await page.mouse.click(wbox.x + wbox.width * 0.75, wbox.y + wbox.height / 2)
  await wait(80)
  const chosen = await page.$eval('[data-testid="ge-width"]', (n) => Number(n.value))
  await saveSymbol(page)
  await openDraw(page)
  const remembered = await page.$eval('[data-testid="ge-width"]', (n) => Number(n.value))
  check('laptop: the brush width is remembered for the next drawing', chosen > 30 && remembered === chosen, `${chosen} -> ${remembered}`)
  await page.click('.ge-cancel')
  await page.waitForFunction(() => !document.querySelector('.ge'))
  const entries = await liveEntries(page)
  check('laptop: symbol saved with both strokes', entries.length === 1 && entries[0].visual.vector.strokes.length === 2)
  await context.close()
}

async function makePng(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 512
    const ctx = canvas.getContext('2d')
    ctx.strokeStyle = '#f1f1f5'
    ctx.lineWidth = 18
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(120, 400)
    ctx.lineTo(256, 100)
    ctx.lineTo(392, 400)
    ctx.stroke()
    return canvas.toDataURL('image/png').split(',')[1]
  })
}

async function importsRun(browser, temp) {
  const { context, page } = await newPage(browser, { width: 932, height: 616, touch: true, downloads: temp })

  // A ConLang bundle with an old picture-only drawing, a damaged curve and a good curve.
  const png = await makePng(page)
  const hash = createHash('sha256').update(Buffer.from(png, 'base64')).digest('hex')
  const width = { baseWidth: 16, preset: 'Even', cap: 'round' }
  const good = { colour: '#f1f1f5', strokes: [{ ...fitStroke(phoneCircle, { smoothing: 'Normal' }), width }] }
  delete good.strokes[0].source
  const damaged = structuredClone(good)
  damaged.strokes[0].points[0].x = 'oops'
  const now = new Date().toISOString()
  const entry = (n, visual) => ({ id: `sym_old${n}`, projectId: 'prj_old', glyphNumber: n, visual, status: 'known', tags: [], revision: 1, createdAt: now, updatedAt: now })
  const bundle = {
    formatVersion: 1,
    kind: 'conlang-project-bundle',
    exportedAt: now,
    project: { id: 'prj_old', name: 'Old Script', kind: 'invented', seedDimensions: [], nextGlyphNumber: 4, createdAt: now, updatedAt: now },
    entries: [entry(1, { kind: 'stroke', assetId: hash }), entry(2, { kind: 'stroke', assetId: hash, vector: damaged }), entry(3, { kind: 'stroke', assetId: hash, vector: good })],
    samples: [],
    rules: [],
    assets: [{ hash, mime: 'image/png', width: 512, height: 512, dataBase64: png }],
  }
  const bundlePath = path.join(temp, 'crafted-old-bundle.json')
  await fs.writeFile(bundlePath, JSON.stringify(bundle))
  const input = await page.$('.topbar input[type="file"]')
  await input.uploadFile(bundlePath)
  await page.waitForFunction(() => document.querySelector('.top-project-name')?.textContent.trim() === 'Old Script', { timeout: 8000 })
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 3)
  let entries = await liveEntries(page)
  check('import: an old picture-only drawing stays a picture', !entries[0].visual.vector)
  check('import: a damaged curve is dropped and the picture kept', !entries[1].visual.vector && entries[1].visual.assetId === hash)
  check('import: good curves arrive intact', entries[2].visual.vector?.strokes?.length === 1)

  // Redraw: the old picture shows faintly underneath
  await tapCard(page, 0)
  const label = await page.$eval('.insp-draw .btn', (b) => b.textContent.trim())
  check('redraw: an old drawing offers Redraw with a note', label === 'Redraw' && (await exists(page, '.insp-draw-note')), label)
  await tap(page, '.insp-draw .btn')
  await page.waitForSelector('.ge-canvas')
  const trace = await page.$eval('.ge-trace', (img) => ({ src: img.src.slice(0, 5), loaded: img.complete && img.naturalWidth > 0 })).catch(() => null)
  check('redraw: the old picture shows underneath to trace', trace?.src === 'blob:' && trace.loaded, JSON.stringify(trace))
  const box = await canvasBox(page)
  await fingerStroke(page, trail(box, linePoints(120, 400, 256, 100)))
  await fingerStroke(page, trail(box, linePoints(256, 100, 392, 400)))
  check('redraw: the tracing picture is not drawn into the canvas', (await ink(page)) < 60000)
  await saveSymbol(page)
  entries = await liveEntries(page)
  check('redraw: the symbol now has curves, same number, new revision', entries[0].glyphNumber === 1 && entries[0].revision === 2 && entries[0].visual.vector?.strokes?.length === 2)

  // Glyph Pad backup into this project
  const minute = (n) => Date.UTC(2026, 10, 1, 12, n)
  const fitted = (points) => ({ ...fitStroke(points, { smoothing: 'Normal' }), width: { baseWidth: 8, preset: 'Even', cap: 'round' } })
  const a = blankState('Sample A', minute(1))
  a.glyph.strokes = [fitted(phoneL)]
  const b = blankState('Untitled glyph', minute(2))
  b.glyph.strokes = [fitted(phoneLine), fitted(phoneCircle)]
  const gone = blankState('Gone', minute(3))
  gone.glyph.strokes = [fitted(phoneLine)]
  gone.deletedAt = minute(4)
  const backupPath = path.join(temp, 'glyph-pad-backup.json')
  await fs.writeFile(backupPath, backupText([b, gone, a]))
  await input.uploadFile(backupPath)
  await page.waitForSelector('.modal-gp', { timeout: 15000 })
  const review = await page.evaluate(() => ({
    matches: document.querySelectorAll('[data-testid=gp-match]').length,
    fresh: [...document.querySelectorAll('[data-testid=gp-new] input')].map((box) => box.checked),
    note: document.querySelector('.gp-left')?.textContent ?? '',
    button: document.querySelector('.modal-gp .btn.primary')?.textContent ?? '',
  }))
  check(
    'glyph pad: shows what it will do before doing it, and what is left out',
    review.matches === 0 && review.fresh.length === 2 && review.fresh.every(Boolean) && review.note.includes('1 deleted in Glyph Pad') && review.button === 'Add 2 new symbols',
    JSON.stringify(review),
  )
  await tap(page, '.modal-gp .btn.primary')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 5, { timeout: 8000 })
  entries = await liveEntries(page)
  check(
    'glyph pad: glyphs become symbols #004 and #005 with curves, oldest first, names kept',
    entries[3].glyphNumber === 4 && entries[3].name === 'Sample A' && entries[4].glyphNumber === 5 && !entries[4].name && entries[4].visual.vector.strokes.length === 2,
    entries.slice(3).map((e) => `${e.glyphNumber}:${e.name ?? '-'}`).join(' '),
  )
  await input.uploadFile(backupPath)
  await page.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('Nothing new'), { timeout: 8000 })
  check('glyph pad: importing the same backup again adds nothing', (await liveEntries(page)).length === 5 && !(await exists(page, '.modal-gp')))

  await tapCard(page, 3)
  check('glyph pad: imported glyphs open in Edit drawing', (await page.$eval('.insp-draw .btn', (b) => b.textContent.trim())) === 'Edit drawing')

  // Export keeps the curves, and importing that export keeps them too
  await clickText(page, '.topbar .tb-btn', 'Export')
  const exportPath = path.join(temp, 'old-script.conlang.json')
  let exported = null
  for (let i = 0; i < 40 && !exported; i++) {
    await wait(150)
    exported = await fs
      .readFile(exportPath, 'utf8')
      .then((text) => JSON.parse(text))
      .catch(() => null)
    if (exported && exported.exportedAt === now) exported = null
  }
  const withCurves = exported?.entries?.filter((e) => e.visual?.vector) ?? []
  const toast = await page.$eval('.toast', (n) => n.textContent).catch(() => '')
  check(
    'export: curves travel in the project bundle',
    withCurves.length === 4,
    `${withCurves.length} of ${exported?.entries?.length}; folder: ${(await fs.readdir(temp)).join(', ')}; toast: ${toast}`,
  )
  if (!exported) return context.close()

  // Picking the export of a project you already have asks first; No changes nothing.
  const samePath = path.join(temp, 'same.conlang.json')
  await fs.writeFile(samePath, JSON.stringify(exported))
  const liveProjects = async () => (await readStore(page, 'projects')).filter((p) => !p.deletedAt).length
  const projectsBefore = await liveProjects()
  let asked = ''
  page.once('dialog', (dialog) => {
    asked = dialog.message()
    void dialog.dismiss()
  })
  await input.uploadFile(samePath)
  await wait(1500)
  check(
    'import: a project you already have asks before making a second copy, and No changes nothing',
    asked.includes('which you already have') && asked.includes('glyph-pad-backup.json') && (await liveProjects()) === projectsBefore,
    asked.slice(0, 90),
  )

  // Yes makes the copy (renamed here so it is easy to find; it is still a copy of the same project).
  page.once('dialog', (dialog) => void dialog.accept())
  await fs.writeFile(path.join(temp, 'again.conlang.json'), JSON.stringify({ ...exported, project: { ...exported.project, name: 'Round Trip' } }))
  await input.uploadFile(path.join(temp, 'again.conlang.json'))
  await page.waitForFunction(() => document.querySelector('.top-project-name')?.textContent.trim() === 'Round Trip', { timeout: 8000 })
  entries = await liveEntries(page)
  check('export: re-importing keeps every curve', entries.filter((e) => e.visual.vector).length === 4 && entries.length === 5)
  await context.close()
}

/** Glyphs that came in as pictures: Glyph Pad PNGs through Import image. Those must offer Redraw too. */
async function importedPictureRun(browser, temp) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  await newProject(page, 'Picture Script')
  const pngPath = path.join(temp, 'glyph-pad-export.png')
  await fs.writeFile(pngPath, Buffer.from(await makePng(page), 'base64'))
  await (await page.$('input[type=file][accept="image/*"]')).uploadFile(pngPath)
  await page.waitForSelector('.modal-frame', { timeout: 5000 })
  await clickText(page, '.modal-frame .btn', 'Add symbol')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 1)
  let entries = await liveEntries(page)
  check('picture: Import image makes an image symbol', entries.length === 1 && entries[0].visual.kind === 'image')
  await page.waitForSelector('.inspector input[placeholder="Ka"]', { visible: true })
  await wait(400)
  await page.$eval('.inspector input[placeholder="Ka"]', (input) => input.focus())
  await page.keyboard.type('A')
  await wait(500)
  await closeSheet(page)
  await tapCard(page, 0)
  const offer = await page.evaluate(() => {
    const button = document.querySelector('.insp-draw .btn')
    if (!button) return null
    const r = button.getBoundingClientRect()
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    return {
      label: button.textContent.trim(),
      note: document.querySelector('.insp-draw-note')?.textContent ?? '',
      onTop: button.contains(top),
      inView: r.top >= 0 && r.bottom <= innerHeight,
    }
  })
  check(
    'picture: its details offer Redraw, visible at the top of the sheet',
    offer?.label === 'Redraw' && offer.note.includes('imported picture') && offer.onTop && offer.inView,
    JSON.stringify(offer),
  )
  await tap(page, '.insp-draw .btn')
  await page.waitForSelector('.ge-canvas')
  const trace = await page.$eval('.ge-trace', (img) => img.complete && img.naturalWidth > 0).catch(() => false)
  check('picture: Redraw shows the picture underneath to trace', trace)
  const box = await canvasBox(page)
  await fingerStroke(page, trail(box, linePoints(120, 400, 256, 100)))
  await fingerStroke(page, trail(box, linePoints(256, 100, 392, 400)))
  await saveSymbol(page)
  entries = await liveEntries(page)
  const after = entries[0]
  check(
    'picture: after Redraw it is a drawing with curves, same number and name',
    entries.length === 1 && after.visual.kind === 'stroke' && after.visual.vector?.strokes?.length === 2 && after.glyphNumber === 1 && after.name === 'A' && after.revision >= 2,
    JSON.stringify({ kind: after?.visual?.kind, strokes: after?.visual?.vector?.strokes?.length, number: after?.glyphNumber, name: after?.name, revision: after?.revision }),
  )
  await tapCard(page, 0)
  check('picture: from then on it offers Edit drawing', (await page.$eval('.insp-draw .btn', (b) => b.textContent.trim())) === 'Edit drawing')
  await context.close()
}

/**
 * Glyphs drawn in Glyph Pad that reached ConLang as pictures (PNG through Import image).
 * Importing the Glyph Pad backup gives those pictures their original curves, near-twins included,
 * keeping every symbol's picture, number, name, keys and revision.
 */
async function glyphPadCurvesRun(browser, temp) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  await newProject(page, 'Sample Script Copy')
  const width = { baseWidth: 8, preset: 'Even', cap: 'round' }
  const along = (...corners) => {
    const out = []
    for (let i = 1; i < corners.length; i++) {
      const [ax, ay] = corners[i - 1]
      const [bx, by] = corners[i]
      const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / 4))
      for (let k = i === 1 ? 0 : 1; k <= n; k++) out.push({ x: ax + ((bx - ax) * k) / n, y: ay + ((by - ay) * k) / n })
    }
    return out
  }
  const stroke = (points) => ({ ...fitStroke(points, { smoothing: 'Normal' }), width: { ...width } })
  const diamond = () => stroke(along([256, 70], [440, 256], [256, 440], [72, 256], [256, 70]))
  const caret = () => stroke(along([70, 450], [256, 62], [450, 450]))
  const drawings = {
    A: [diamond()],
    G: [diamond(), stroke([{ x: 256, y: 256 }])],
    E: [caret()],
    F: [caret(), stroke(along([256, 62], [350, 62]))],
  }
  const extra = [stroke(along([60, 300], [160, 200], [260, 300], [360, 200], [460, 300]))]

  // Glyph Pad's PNG export of each drawing, made by Glyph Pad's own renderer.
  const pngs = await page.evaluate(async (all) => {
    const { exportPNG } = await import('/src/glyph/engine/renderer.mjs')
    const out = {}
    for (const [name, strokes] of Object.entries(all)) {
      const blob = await exportPNG({ id: name, colour: '#f1f1f5', strokes })
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      out[name] = btoa(binary)
    }
    return out
  }, drawings)

  // Bring each in through Import image, framing (G zoomed in), Add symbol, then a name.
  for (const name of ['A', 'G', 'E', 'F']) {
    const file = path.join(temp, `glyph-${name}.png`)
    await fs.writeFile(file, Buffer.from(pngs[name], 'base64'))
    await (await page.$('input[type=file][accept="image/*"]')).uploadFile(file)
    await page.waitForSelector('.modal-frame', { timeout: 5000 })
    if (name === 'G') {
      await page.$eval('.modal-frame input[type=range]', (input) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '112')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await wait(200)
    }
    await clickText(page, '.modal-frame .btn', 'Add symbol')
    await page.waitForFunction(() => !document.querySelector('.modal-frame'))
    await page.waitForSelector('.inspector input[placeholder="Ka"]', { visible: true })
    await wait(400)
    await page.$eval('.inspector input[placeholder="Ka"]', (input) => input.focus())
    await page.keyboard.type(name)
    await wait(500)
    await closeSheet(page)
  }
  const before = await liveEntries(page)
  check('curves: four pictures, brought in through Import image', before.length === 4 && before.every((e) => e.visual.kind === 'image'))

  // The backup: those four drawings plus one that is in no picture, and one deleted.
  const minute = (n) => Date.UTC(2026, 10, 2, 9, n)
  const states = Object.entries(drawings).map(([name, strokes], i) => {
    const state = blankState(`Glyph ${name}`, minute(i))
    state.glyph.strokes = strokes
    return state
  })
  const loose = blankState('Zigzag', minute(9))
  loose.glyph.strokes = extra
  const gone = blankState('Old try', minute(10))
  gone.glyph.strokes = [caret()]
  gone.deletedAt = minute(11)
  const backupPath = path.join(temp, 'sample-glyph-pad-backup.json')
  await fs.writeFile(backupPath, backupText([states[3], loose, states[0], gone, states[2], states[1]]))
  await (await page.$('.topbar input[type="file"]')).uploadFile(backupPath)
  await page.waitForSelector('.modal-gp', { timeout: 20000 })
  await wait(400)
  const review = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-testid=gp-match]')].map((row) => ({
      label: row.querySelector('strong')?.textContent ?? '',
      note: row.querySelector('small')?.textContent ?? '',
      ticked: row.querySelector('input').checked,
    }))
    const modal = document.querySelector('.modal-gp').getBoundingClientRect()
    const button = document.querySelector('.modal-gp .btn.primary').getBoundingClientRect()
    return {
      rows,
      fresh: [...document.querySelectorAll('[data-testid=gp-new]')].map((row) => ({ label: row.querySelector('strong')?.textContent, ticked: row.querySelector('input').checked })),
      note: document.querySelector('.gp-left')?.textContent ?? '',
      button: document.querySelector('.modal-gp .btn.primary')?.textContent ?? '',
      fits: modal.top >= 0 && modal.bottom <= innerHeight && button.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth,
    }
  })
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'gp-review-folded.png') })
  check(
    'curves: each picture is matched with its own drawing, near-twins included',
    JSON.stringify(review.rows.map((r) => r.label)) === JSON.stringify(['#001 · A', '#002 · G', '#003 · E', '#004 · F']) &&
      review.rows.every((r) => r.ticked && r.note.startsWith('Same drawing')),
    JSON.stringify(review.rows),
  )
  check(
    'curves: the drawing in no picture is offered unticked; the deleted one is left out',
    review.fresh.length === 1 && review.fresh[0].label === 'Zigzag' && !review.fresh[0].ticked && review.note.includes('1 deleted in Glyph Pad'),
    JSON.stringify(review.fresh),
  )
  check('curves: the review fits the folded screen', review.fits && review.button === 'Add curves to 4 symbols', review.button)

  // Untick F, keep the rest.
  const rowF = (await page.$$('[data-testid=gp-match]'))[3]
  await wait(350)
  await rowF.tap()
  await wait(200)
  const label = await page.$eval('.modal-gp .btn.primary', (b) => b.textContent)
  check('curves: unticking one changes what will happen', label === 'Add curves to 3 symbols', label)
  await tap(page, '.modal-gp .btn.primary')
  await page.waitForFunction(() => !document.querySelector('.modal-gp'), { timeout: 10000 })
  await wait(500)
  const after = await liveEntries(page)
  const byName = (list, name) => list.find((e) => e.name === name)
  const kept = ['A', 'G', 'E'].every((name) => {
    const was = byName(before, name)
    const now = byName(after, name)
    return now.visual.kind === 'stroke' && now.visual.vector?.strokes?.length === drawings[name].length && now.visual.assetId === was.visual.assetId && now.glyphNumber === was.glyphNumber && now.revision === was.revision
  })
  check('curves: A, G and E now have their curves; picture, number, name and revision unchanged', kept)
  check('curves: unticked F is untouched', byName(after, 'F').visual.kind === 'image' && !byName(after, 'F').visual.vector)
  check('curves: nothing new was added', after.length === 4)

  // G was zoomed during framing: its curves must sit on its picture.
  await tapCard(page, 1)
  const pictureSrc = await page.$eval('.insp-glyph', (img) => img.src)
  check('curves: G now offers Edit drawing', (await page.$eval('.insp-draw .btn', (b) => b.textContent.trim())) === 'Edit drawing')
  await tap(page, '.insp-draw .btn')
  await page.waitForSelector('.ge-canvas')
  await wait(400)
  const agreement = await page.evaluate(async (src) => {
    const canvas = document.querySelector('.ge-canvas')
    const w = canvas.width
    const h = canvas.height
    const curves = canvas.getContext('2d').getImageData(0, 0, w, h).data
    const image = new Image()
    image.src = src
    await image.decode()
    const other = document.createElement('canvas')
    other.width = w
    other.height = h
    const ctx = other.getContext('2d')
    ctx.drawImage(image, 0, 0, w, h)
    const picture = ctx.getImageData(0, 0, w, h).data
    let both = 0
    let either = 0
    for (let i = 3; i < curves.length; i += 4) {
      const a = curves[i] > 128
      const b = picture[i] > 128
      if (a && b) both++
      if (a || b) either++
    }
    return either ? both / either : 0
  }, pictureSrc)
  check('curves: in Edit drawing, the zoomed glyph\'s curves cover its picture', agreement > 0.8, agreement.toFixed(3))
  await page.click('.ge-cancel').catch(async () => tap(page, '.ge-x'))
  await page.waitForFunction(() => !document.querySelector('.ge'), { timeout: 5000 }).catch(() => undefined)

  // Importing again: only F (still a picture) and the zigzag are offered; the rest are already here.
  await (await page.$('.topbar input[type="file"]')).uploadFile(backupPath)
  await page.waitForSelector('.modal-gp', { timeout: 20000 })
  await wait(300)
  const again = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('[data-testid=gp-match] strong')].map((n) => n.textContent),
    fresh: document.querySelectorAll('[data-testid=gp-new]').length,
    note: document.querySelector('.gp-left')?.textContent ?? '',
  }))
  check('curves: a second import offers only what is still missing', JSON.stringify(again.rows) === '["#004 · F"]' && again.fresh === 1 && again.note.includes('3 already in'), JSON.stringify(again))
  await tap(page, '.modal-gp .btn.ghost')
  await page.waitForFunction(() => !document.querySelector('.modal-gp'))
  check('curves: Cancel changes nothing', JSON.stringify((await liveEntries(page)).map((e) => [e.name, e.visual.kind])) === JSON.stringify(after.map((e) => [e.name, e.visual.kind])))
  await context.close()
}

/**
 * Two glyphs, A and B, after their first import: drawn bigger in Glyph Pad than in their pictures, at the
 * same pen width, and attached before line weight was matched (lines thinned to about 5.4).
 * Re-importing the backup offers a better fit, which restores pen width 8 and changes nothing else.
 */
async function repairRun(browser, temp) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  const width = { baseWidth: 8, preset: 'Even', cap: 'round' }
  const ring = (r) => Array.from({ length: 145 }, (_, i) => ({ x: 256 + Math.cos((i / 144) * Math.PI * 2) * r, y: 256 + Math.sin((i / 144) * Math.PI * 2) * r }))
  const big = [{ ...fitStroke(ring(170), { smoothing: 'Normal' }), width: { ...width } }]
  const small = [{ ...fitStroke(ring(115), { smoothing: 'Normal' }), width: { ...width } }]
  const cross = [
    { ...fitStroke(Array.from({ length: 80 }, (_, i) => ({ x: 100 + i * 4, y: 256 })), { smoothing: 'Normal' }), width: { ...width } },
    { ...fitStroke(Array.from({ length: 80 }, (_, i) => ({ x: 256, y: 100 + i * 4 })), { smoothing: 'Normal' }), width: { ...width } },
  ]
  const made = await page.evaluate(async (big, small, cross) => {
    const match = await import('/src/glyph/match.ts')
    const { exportPNG } = await import('/src/glyph/engine/renderer.mjs')
    const { compactGlyph } = await import('/src/glyph/vector.ts')
    const b64 = async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      return btoa(binary)
    }
    const bigVector = compactGlyph({ colour: '#f1f1f5', strokes: big })
    const smallPng = await exportPNG({ colour: '#f1f1f5', strokes: small })
    const picture = await match.pictureMask(smallPng)
    const place = match.placementFor(picture.box, match.curvesMask(bigVector).box)
    // The first version of the import scaled the line width with the drawing.
    const thinned = match.placeGlyph(bigVector, place, true)
    const crossVector = compactGlyph({ colour: '#f1f1f5', strokes: cross })
    return {
      smallPng: await b64(smallPng),
      crossPng: await b64(await exportPNG(crossVector)),
      thinned,
      crossVector,
      before: Math.round(match.compare(picture, match.curvesMask(thinned)).overlap * 1000) / 1000,
    }
  }, big, small, cross)
  const hash = (b64) => createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex')
  const now = new Date().toISOString()
  const entry = (n, name, png, vector) => ({ id: `sym_r${n}`, projectId: 'prj_r', glyphNumber: n, visual: { kind: 'stroke', assetId: hash(png), vector }, name, keys: [name.toLowerCase()], status: 'known', tags: [], revision: 3, createdAt: now, updatedAt: now })
  const bundle = {
    formatVersion: 1,
    kind: 'conlang-project-bundle',
    exportedAt: now,
    project: { id: 'prj_r', name: 'Repair Script', kind: 'invented', seedDimensions: [], nextGlyphNumber: 3, createdAt: now, updatedAt: now },
    entries: [entry(1, 'A', made.smallPng, made.thinned), entry(2, 'X', made.crossPng, made.crossVector)],
    samples: [],
    rules: [],
    assets: [made.smallPng, made.crossPng].map((b64) => ({ hash: hash(b64), mime: 'image/png', width: 512, height: 512, dataBase64: b64 })),
  }
  const bundlePath = path.join(temp, 'repair-script.json')
  await fs.writeFile(bundlePath, JSON.stringify(bundle))
  await (await page.$('.topbar input[type="file"]')).uploadFile(bundlePath)
  await page.waitForFunction(() => document.querySelector('.top-project-name')?.textContent.trim() === 'Repair Script', { timeout: 8000 })
  const before = await liveEntries(page)
  check('repair: A starts with thinned curves', before[0].visual.vector.strokes[0].width.baseWidth < 6 && made.before < 0.8, `width ${before[0].visual.vector.strokes[0].width.baseWidth}, covers its picture ${made.before}`)

  // The Glyph Pad backup: the big drawing, and X exactly as attached.
  const a = blankState('Glyph A', Date.UTC(2026, 10, 3, 9, 0))
  a.glyph.strokes = big
  const x = blankState('Glyph X', Date.UTC(2026, 10, 3, 9, 1))
  x.glyph.strokes = cross
  const backupPath = path.join(temp, 'repair-glyph-pad-backup.json')
  await fs.writeFile(backupPath, backupText([a, x]))
  await (await page.$('.topbar input[type="file"]')).uploadFile(backupPath)
  await page.waitForSelector('.modal-gp', { timeout: 20000 })
  await wait(300)
  const review = await page.evaluate(() => ({
    title: document.querySelector('.gp-section h3')?.textContent ?? '',
    rows: [...document.querySelectorAll('[data-testid=gp-match]')].map((row) => ({
      label: row.querySelector('strong')?.textContent,
      note: row.querySelector('small')?.textContent,
      ticked: row.querySelector('input').checked,
    })),
    fresh: document.querySelectorAll('[data-testid=gp-new]').length,
    left: document.querySelector('.gp-left')?.textContent ?? '',
  }))
  check(
    'repair: re-importing offers A a better fit, ticked; X is already here',
    review.rows.length === 1 && review.rows[0].label === '#001 · A' && review.rows[0].note.startsWith('Better fit') && review.rows[0].ticked && review.fresh === 0 && review.left.includes('1 already in Repair Script') && review.title.includes('Better curves'),
    JSON.stringify(review),
  )
  await tap(page, '.modal-gp .btn.primary')
  await page.waitForFunction(() => !document.querySelector('.modal-gp'), { timeout: 10000 })
  await wait(500)
  const after = await liveEntries(page)
  const fixed = after[0]
  const cover = await page.evaluate(async (vector, png) => {
    const match = await import('/src/glyph/match.ts')
    const blob = await (await fetch(`data:image/png;base64,${png}`)).blob()
    return Math.round(match.compare(await match.pictureMask(blob), match.curvesMask(vector)).overlap * 1000) / 1000
  }, fixed.visual.vector, made.smallPng)
  check(
    'repair: A now has pen width 8 and covers its picture; picture, revision, name and keys unchanged',
    fixed.visual.vector.strokes.every((s) => s.width.baseWidth === 8) && cover >= 0.9 && fixed.visual.assetId === before[0].visual.assetId && fixed.revision === before[0].revision && fixed.name === 'A' && fixed.keys[0] === 'a',
    `width ${fixed.visual.vector.strokes[0].width.baseWidth}, covers ${cover}`,
  )
  check('repair: X is untouched', JSON.stringify(after[1].visual) === JSON.stringify(before[1].visual))
  await (await page.$('.topbar input[type="file"]')).uploadFile(backupPath)
  await page.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('Nothing new'), { timeout: 15000 }).catch(() => undefined)
  check('repair: importing once more finds nothing left to do', !(await exists(page, '.modal-gp')) && (await page.$eval('.toast', (n) => n.textContent).catch(() => '')).includes('Nothing new'))
  await context.close()
}

/**
 * Two glyphs, A and B, before the first import: pictures of an older drawing, while Glyph Pad holds a
 * newer one (bigger, thinner line). The review must offer Glyph Pad's version unticked and never
 * add it as a new symbol; ticking it updates the symbol, picture and all.
 */
async function changedRun(browser, temp) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  const along = (...corners) => {
    const out = []
    for (let i = 1; i < corners.length; i++) {
      const [ax, ay] = corners[i - 1]
      const [bx, by] = corners[i]
      const n = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / 4))
      for (let k = i === 1 ? 0 : 1; k <= n; k++) out.push({ x: ax + ((bx - ax) * k) / n, y: ay + ((by - ay) * k) / n })
    }
    return out
  }
  const stroke = (points, baseWidth) => ({ ...fitStroke(points, { smoothing: 'Normal' }), width: { baseWidth, preset: 'Even', cap: 'round' } })
  const oldA = [stroke(along([256, 70], [440, 256], [256, 440], [72, 256], [256, 70]), 8)]
  const newA = [stroke(along([256, 52], [460, 256], [256, 460], [52, 256], [256, 52]), 6)]
  const caret = [stroke(along([70, 450], [256, 62], [450, 450]), 8)]
  const made = await page.evaluate(async (oldA, caret) => {
    const { exportPNG } = await import('/src/glyph/engine/renderer.mjs')
    const b64 = async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      return btoa(binary)
    }
    return {
      oldA: await b64(await exportPNG({ colour: '#f1f1f5', strokes: oldA })),
      caret: await b64(await exportPNG({ colour: '#f1f1f5', strokes: caret })),
    }
  }, oldA, caret)
  const hash = (b64) => createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex')
  const now = new Date().toISOString()
  const entry = (n, name, png) => ({ id: `sym_c${n}`, projectId: 'prj_c', glyphNumber: n, visual: { kind: 'image', assetId: hash(png) }, name, keys: [name.toLowerCase()], status: 'known', tags: [], revision: 2, createdAt: now, updatedAt: now })
  const bundle = {
    formatVersion: 1,
    kind: 'conlang-project-bundle',
    exportedAt: now,
    project: { id: 'prj_c', name: 'Changed Script', kind: 'invented', seedDimensions: [], nextGlyphNumber: 3, createdAt: now, updatedAt: now },
    entries: [entry(1, 'A', made.oldA), entry(2, 'E', made.caret)],
    samples: [],
    rules: [],
    assets: [made.oldA, made.caret].map((b64) => ({ hash: hash(b64), mime: 'image/png', width: 512, height: 512, dataBase64: b64 })),
  }
  const bundlePath = path.join(temp, 'changed-script.json')
  await fs.writeFile(bundlePath, JSON.stringify(bundle))
  await (await page.$('.topbar input[type="file"]')).uploadFile(bundlePath)
  await page.waitForFunction(() => document.querySelector('.top-project-name')?.textContent.trim() === 'Changed Script', { timeout: 8000 })
  const before = await liveEntries(page)

  const a = blankState('A', Date.UTC(2026, 10, 4, 9, 0))
  a.glyph.strokes = newA
  const e = blankState('E', Date.UTC(2026, 10, 4, 9, 1))
  e.glyph.strokes = caret
  const backupPath = path.join(temp, 'changed-glyph-pad-backup.json')
  await fs.writeFile(backupPath, backupText([a, e]))
  await (await page.$('.topbar input[type="file"]')).uploadFile(backupPath)
  await page.waitForSelector('.modal-gp', { timeout: 20000 })
  await wait(300)
  const review = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('[data-testid=gp-match]')].map((row) => ({
      label: row.querySelector('strong')?.textContent,
      note: row.querySelector('small')?.textContent,
      ticked: row.querySelector('input').checked,
    })),
    fresh: document.querySelectorAll('[data-testid=gp-new]').length,
    button: document.querySelector('.modal-gp .btn.primary')?.textContent ?? '',
  }))
  check(
    'changed: a drawing changed in Glyph Pad is offered unticked, never as a new symbol',
    review.fresh === 0 &&
      review.rows.length === 2 &&
      review.rows[0].label === '#001 · A' && review.rows[0].note.startsWith('Changed in Glyph Pad') && !review.rows[0].ticked &&
      review.rows[1].label === '#002 · E' && review.rows[1].note.startsWith('Same drawing') && review.rows[1].ticked,
    JSON.stringify(review),
  )
  const rowA = (await page.$$('[data-testid=gp-match]'))[0]
  await wait(350)
  await rowA.tap()
  await wait(200)
  const label = await page.$eval('.modal-gp .btn.primary', (b) => b.textContent)
  check('changed: ticking it says it will update', label === 'Add curves to 1 · update 1', label)
  await tap(page, '.modal-gp .btn.primary')
  await page.waitForFunction(() => !document.querySelector('.modal-gp'), { timeout: 10000 })
  await wait(500)
  const after = await liveEntries(page)
  const [A, E] = after
  check(
    "changed: A now has Glyph Pad's version, curves and picture, as a new revision; name and keys kept",
    after.length === 2 && A.visual.kind === 'stroke' && A.visual.vector.strokes[0].width.baseWidth === 6 && A.visual.assetId !== before[0].visual.assetId && A.revision === before[0].revision + 1 && A.name === 'A' && A.keys[0] === 'a',
    JSON.stringify({ kind: A.visual.kind, width: A.visual.vector?.strokes?.[0]?.width?.baseWidth, revision: A.revision }),
  )
  check('changed: E got its curves and kept its picture and revision', E.visual.kind === 'stroke' && E.visual.assetId === before[1].visual.assetId && E.revision === before[1].revision)
  await (await page.$('.topbar input[type="file"]')).uploadFile(backupPath)
  await page.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('Nothing new'), { timeout: 15000 }).catch(() => undefined)
  check('changed: importing again changes nothing and adds nothing', !(await exists(page, '.modal-gp')) && (await liveEntries(page)).length === 2)
  await context.close()
}

/**
 * Duplicate: a new symbol with the same name and glyph, the same library screen showing the copy,
 * and a history for word and phrase symbols later. E becomes F, the way F can be made from E.
 */
async function duplicateRun(browser, temp) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  await newProject(page, 'Dup Script')
  await openDraw(page)
  let box = await canvasBox(page)
  await fingerStroke(page, trail(box, linePoints(70, 450, 256, 62)))
  await fingerStroke(page, trail(box, linePoints(256, 62, 450, 450)))
  await saveSymbol(page)
  const fill = async (placeholder, value, enter = false) => {
    await page.waitForSelector(`.inspector input[placeholder="${placeholder}"]`, { visible: true })
    await page.$eval(`.inspector input[placeholder="${placeholder}"]`, (input) => {
      input.focus()
      input.select()
    })
    await page.keyboard.press('Backspace')
    await page.keyboard.type(value)
    if (enter) await page.keyboard.press('Enter')
    await wait(400)
  }
  await wait(400)
  await fill('Ka', 'E')
  await fill('Sun', 'east')
  await fill('a, sh, ?', 'e', true)
  const [E] = await liveEntries(page)
  check('duplicate: E has a name, meaning, key and curves', E.name === 'E' && E.meaning === 'east' && E.keys?.[0] === 'e' && E.visual.vector?.strokes?.length === 2)

  await tap(page, '[data-testid=duplicate]')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 2, { timeout: 8000 })
  await wait(400)
  const toast = await page.$eval('.toast', (n) => n.textContent).catch(() => '')
  const head = await page.$eval('.insp-head h2', (n) => n.textContent)
  let entries = await liveEntries(page)
  const copy = entries[1]
  check(
    'duplicate: stays on the library with the copy selected, and says what it did',
    head === 'Glyph #002' && toast === 'Copied E (#001) as Glyph #002' && Boolean(await page.$('.sym-card + .sym-card')),
    `${head} / ${toast}`,
  )
  check(
    'duplicate: the copy brings the name and the glyph, and nothing else',
    copy.name === 'E' && JSON.stringify(copy.visual) === JSON.stringify(E.visual) && !copy.meaning && !(copy.keys ?? []).length && copy.tags.length === 0 && copy.revision === 1 && copy.status === 'known',
    JSON.stringify({ name: copy.name, meaning: copy.meaning, keys: copy.keys, revision: copy.revision }),
  )
  check('duplicate: the copy remembers it was made from E', JSON.stringify(copy.derivedFrom) === JSON.stringify([E.id]))
  const chip = await page.$eval('[data-testid=made-from]', (n) => n.textContent).catch(() => '')
  check('duplicate: its details say "Made from #001 E"', chip === '#001 E', chip)
  await tap(page, '[data-testid=made-from]')
  await wait(300)
  check('duplicate: tapping "Made from" opens E', (await page.$eval('.insp-head h2', (n) => n.textContent)) === 'Glyph #001')

  // Change the copy into F: one more line, a new name. E stays as it was.
  await tapCard(page, 1)
  await tap(page, '.insp-draw .btn')
  await page.waitForSelector('.ge-canvas')
  box = await canvasBox(page)
  await fingerStroke(page, trail(box, linePoints(256, 62, 360, 62)))
  await saveSymbol(page)
  await tapCard(page, 1)
  await fill('Ka', 'F')
  entries = await liveEntries(page)
  const [E2, F] = entries
  check(
    'duplicate: the copy is drawn on and renamed F; E is untouched',
    F.name === 'F' && F.visual.vector.strokes.length === 3 && F.visual.assetId !== E.visual.assetId && E2.name === 'E' && E2.meaning === 'east' && JSON.stringify(E2.visual) === JSON.stringify(E.visual),
  )

  // A copy of a copy: the history chains back.
  await tap(page, '[data-testid=duplicate]')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 3, { timeout: 8000 })
  await wait(400)
  entries = await liveEntries(page)
  const F2 = entries[2]
  check('duplicate: a copy of F is made from F, which is made from E', F2.name === 'F' && JSON.stringify(F2.derivedFrom) === JSON.stringify([F.id]) && JSON.stringify(F.derivedFrom) === JSON.stringify([E.id]))

  // A picture duplicates too.
  await closeSheet(page)
  const pngPath = path.join(temp, 'dup-picture.png')
  await fs.writeFile(pngPath, Buffer.from(await makePng(page), 'base64'))
  await (await page.$('input[type=file][accept="image/*"]')).uploadFile(pngPath)
  await page.waitForSelector('.modal-frame', { timeout: 5000 })
  await clickText(page, '.modal-frame .btn', 'Add symbol')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 4)
  await wait(400)
  await tap(page, '[data-testid=duplicate]')
  await page.waitForFunction(() => document.querySelectorAll('.sym-card').length === 5, { timeout: 8000 })
  entries = await liveEntries(page)
  check('duplicate: an imported picture duplicates too', entries[4].visual.kind === 'image' && entries[4].visual.assetId === entries[3].visual.assetId && JSON.stringify(entries[4].derivedFrom) === JSON.stringify([entries[3].id]))
  const fits = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('.insp-draw-buttons .btn')].map((b) => b.getBoundingClientRect())
    return buttons.length === 2 && buttons.every((r) => r.left >= 0 && r.right <= innerWidth && r.height >= 30)
  })
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'duplicate-folded.png') })
  check('duplicate: the buttons fit the folded sheet', fits)
  await context.close()
}

/**
 * The Select tool (pick by tapping and by a box; merged strokes stay a "piece"; move, resize,
 * rotate, flip, copy, delete, line width; buttons for now). Folded phone, real taps.
 */
async function selectRun(browser) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  await newProject(page, 'Select Script')
  await openDraw(page)
  const box = await canvasBox(page)
  await fingerStroke(page, trail(box, circlePoints(150, 180, 70)))
  await fingerStroke(page, trail(box, linePoints(360, 100, 360, 300)))
  await fingerStroke(page, trail(box, linePoints(100, 440, 420, 440)))
  const engine = () =>
    page.evaluate(() => {
      const e = window.__glyphEditor
      return { strokes: e.model.glyph.strokes, past: e.model.past.length }
    })
  const pickedLabel = () => page.$eval('[data-testid=ge-picked]', (n) => n.textContent).catch(() => '')
  const tapGlyph = async (gx, gy) => {
    const at1 = at(box, gx, gy)
    await wait(350)
    await page.touchscreen.tap(at1.x, at1.y)
    await wait(250)
  }

  await tap(page, '.ge-tool[data-tool="select"]')
  const toolbar = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('.ge-tools button')].filter((b) => b.getBoundingClientRect().width > 0)
    return {
      count: buttons.length,
      fits: buttons.every((b) => b.getBoundingClientRect().right <= innerWidth && b.getBoundingClientRect().height >= 44),
      clipped: buttons.filter((b) => b.querySelector('span') && b.querySelector('span').scrollWidth > b.clientWidth).map((b) => b.textContent),
    }
  })
  check('select: the toolbar with Select fits the folded screen', toolbar.count === 9 && toolbar.fits && !toolbar.clipped.length, JSON.stringify(toolbar))
  check('select: with nothing picked it says how to pick', (await page.$eval('.ge-context', (n) => n.textContent)).includes('drag a box'))

  await tapGlyph(220, 180)
  check('select: a tap picks a stroke', (await pickedLabel()) === '1 picked', await pickedLabel())
  await tapGlyph(360, 200)
  check('select: another tap adds one more', (await pickedLabel()) === '2 picked', await pickedLabel())
  await tapGlyph(220, 180)
  check('select: tapping a picked stroke again unpicks it', (await pickedLabel()) === '1 picked', await pickedLabel())
  await tapGlyph(40, 40)
  check('select: tapping empty space unpicks everything', !(await page.$('[data-testid=ge-picked]')))

  await fingerStroke(page, trail(box, linePoints(60, 60, 400, 330, 20)))
  check('select: dragging a box picks what it touches', (await pickedLabel()) === '2 picked', await pickedLabel())

  await tapText(page, '.ge-context .ge-chip', 'Merge')
  await wait(200)
  let state = await engine()
  check('select: Merge makes the circle and the line one piece', (await pickedLabel()) === 'Piece of 2' && state.strokes[0].piece && state.strokes[0].piece === state.strokes[1].piece && !state.strokes[2].piece)
  await tapGlyph(40, 40)
  await tapGlyph(220, 180)
  check('select: tapping any part of a piece picks the whole piece', (await pickedLabel()) === 'Piece of 2', await pickedLabel())

  // Rotate: one undo step, around the piece's centre; Undo puts it back exactly.
  const beforeRotate = await engine()
  await tap(page, '.ge-more-btn')
  await wait(200)
  await tapText(page, '.ge-settings .ge-chip', 'Rotate +15°')
  await wait(200)
  state = await engine()
  const centre = (strokes) =>
    page.evaluate(async (list) => {
      const { boundsOf, centreOf } = await import('/src/glyph/arrange.ts')
      return centreOf(boundsOf(list, [0, 1]))
    }, strokes)
  const c0 = await centre(beforeRotate.strokes)
  // Every point turns 15° around the centre of the piece's box (the box itself changes shape).
  const turned = (p) => {
    const a = Math.PI / 12
    const x = p.x - c0.x
    const y = p.y - c0.y
    return { x: c0.x + x * Math.cos(a) - y * Math.sin(a), y: c0.y + x * Math.sin(a) + y * Math.cos(a) }
  }
  const drift = [0, 1].map((index) => {
    const expected = turned(beforeRotate.strokes[index].segments[0].start)
    const got = state.strokes[index].segments[0].start
    return Math.hypot(got.x - expected.x, got.y - expected.y)
  })
  check(
    'select: Rotate turns the piece around its own centre, as one undo step',
    state.past === beforeRotate.past + 1 && JSON.stringify(state.strokes[2]) === JSON.stringify(beforeRotate.strokes[2]) && drift.every((d) => d < 0.5),
    JSON.stringify({ c0, drift }),
  )
  await tapTitle(page)
  await tap(page, '.ge-tool[aria-label="Undo"]')
  await wait(200)
  state = await engine()
  check('select: Undo puts it back', JSON.stringify(state.strokes) === JSON.stringify(beforeRotate.strokes))

  // Flip, copy and delete.
  await tapGlyph(220, 180)
  await tap(page, '.ge-more-btn')
  await wait(200)
  await tapText(page, '.ge-settings .ge-chip', 'Flip ↔')
  await wait(200)
  state = await engine()
  const flippedCentre = await centre(state.strokes)
  const circleRight = (strokes) => Math.max(...strokes[0].segments.flatMap((s) => [s.start.x, s.end.x]))
  check(
    'select: Flip mirrors the piece left to right, in place',
    Math.hypot(flippedCentre.x - c0.x, flippedCentre.y - c0.y) < 3 && circleRight(state.strokes) > circleRight(beforeRotate.strokes) + 100,
  )
  await tapTitle(page)
  await tapText(page, '.ge-context .ge-chip', 'Copy')
  await wait(200)
  state = await engine()
  check(
    'select: Copy adds a copy of the piece as a piece of its own, picked',
    state.strokes.length === 5 && state.strokes[3].piece && state.strokes[3].piece === state.strokes[4].piece && state.strokes[3].piece !== state.strokes[0].piece && (await pickedLabel()) === 'Piece of 2',
  )
  await tapText(page, '.ge-context .ge-chip', 'Delete')
  await wait(200)
  state = await engine()
  check('select: Delete removes what is picked', state.strokes.length === 3 && !(await page.$('[data-testid=ge-picked]')))

  // Drag the piece with a finger: it moves, as one undo step.
  await tapGlyph(220, 180)
  const beforeDrag = await engine()
  const cBefore = await centre(beforeDrag.strokes)
  const from = at(box, 360, 200)
  await page.touchscreen.touchStart(from.x, from.y)
  for (let k = 1; k <= 12; k++) await page.touchscreen.touchMove(from.x + (k * 40) / 12, from.y + (k * 30) / 12)
  await page.touchscreen.touchEnd()
  await wait(450)
  state = await engine()
  const cAfter = await centre(state.strokes)
  const expected = { x: (40 * 512) / box.width, y: (30 * 512) / box.width }
  check(
    'select: dragging the picked piece moves it, as one undo step',
    state.past === beforeDrag.past + 1 && Math.abs(cAfter.x - cBefore.x - expected.x) < 3 && Math.abs(cAfter.y - cBefore.y - expected.y) < 3,
    JSON.stringify({ moved: { x: cAfter.x - cBefore.x, y: cAfter.y - cBefore.y }, expected }),
  )

  // One line width for everything picked.
  await tap(page, '.ge-more-btn')
  await wait(200)
  await page.$eval('[data-testid="ge-picked-width"]', (input) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '28')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await wait(200)
  state = await engine()
  check('select: one line width for all picked strokes', state.strokes[0].width.baseWidth === 28 && state.strokes[1].width.baseWidth === 28 && state.strokes[2].width.baseWidth !== 28)
  await tapTitle(page)

  // Split, and merge again so the piece is saved. (The piece has moved: tap where its strokes are now.)
  const tapStroke = async (index) => {
    const { strokes } = await engine()
    const p = strokes[index].segments[0].start
    await tapGlyph(p.x, p.y)
  }
  await tapText(page, '.ge-context .ge-chip', 'Split')
  await wait(200)
  await tapGlyph(40, 40)
  await tapStroke(0)
  check('select: after Split, a tap picks just that stroke', (await pickedLabel()) === '1 picked', await pickedLabel())
  await tapStroke(1)
  await tapText(page, '.ge-context .ge-chip', 'Merge')
  await wait(200)
  await saveSymbol(page)
  const [saved] = await liveEntries(page)
  check('select: the piece is saved with the drawing', saved.visual.vector.strokes[0].piece && saved.visual.vector.strokes[0].piece === saved.visual.vector.strokes[1].piece)
  await tapCard(page, 0)
  await tap(page, '.insp-draw .btn')
  await page.waitForSelector('.ge-canvas')
  await wait(500)
  await tap(page, '.ge-tool[data-tool="select"]')
  await page.waitForSelector('.ge-tool.on[data-tool="select"]', { timeout: 3000 }).catch(async () => tap(page, '.ge-tool[data-tool="select"]'))
  await page.waitForSelector('.ge-tool.on[data-tool="select"]', { timeout: 3000 })
  await tapStroke(1)
  const reopened = await page.evaluate(() => {
    const e = window.__glyphEditor
    return {
      tool: e.input.tool,
      strokes: e.model.glyph.strokes.length,
      pieces: e.model.glyph.strokes.map((s) => s.piece ?? '-'),
      start: e.model.glyph.strokes[1]?.segments[0]?.start,
      canvas: (() => {
        const r = document.querySelector('.ge-canvas').getBoundingClientRect()
        return [r.x, r.y, r.width]
      })(),
    }
  })
  check('select: reopened, the piece still picks together', (await pickedLabel()) === 'Piece of 2', `${await pickedLabel()} ${JSON.stringify(reopened)} box ${JSON.stringify([box.x, box.y, box.width])}`)
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'select-folded.png') })
  await context.close()

  // Laptop keys: Delete removes what is picked, Escape unpicks.
  const laptop = await newPage(browser, { width: 1366, height: 657, touch: false })
  await newProject(laptop.page, 'Keys Script')
  await openDraw(laptop.page)
  const lbox = await (await laptop.page.$('.ge-canvas')).boundingBox()
  const lat = (gx, gy) => ({ x: lbox.x + (gx / 512) * lbox.width, y: lbox.y + (gy / 512) * lbox.height })
  await mouseStroke(laptop.page, trail(lbox, linePoints(100, 100, 400, 100)))
  await mouseStroke(laptop.page, trail(lbox, linePoints(100, 300, 400, 300)))
  await laptop.page.click('.ge-tool[data-tool="select"]')
  const p1 = lat(250, 100)
  await laptop.page.mouse.click(p1.x, p1.y)
  await wait(150)
  await laptop.page.keyboard.press('Escape')
  await wait(150)
  const unpicked = !(await laptop.page.$('[data-testid=ge-picked]'))
  await laptop.page.mouse.click(p1.x, p1.y)
  await wait(150)
  await laptop.page.keyboard.press('Delete')
  await wait(150)
  const left = await laptop.page.evaluate(() => window.__glyphEditor.model.glyph.strokes.length)
  check('select: on the laptop, Escape unpicks and Delete removes', unpicked && left === 1, JSON.stringify({ unpicked, left }))
  await laptop.context.close()
}

/**
 * Break: pick two points and delete whatever is between them; the ends then become selectable and
 * editable. The example: a small section out of one side of a triangle.
 */
async function breakRun(browser) {
  const { context, page } = await newPage(browser, { width: 475, height: 661, touch: true })
  await newProject(page, 'Break Script')
  await openDraw(page)
  const box = await canvasBox(page)
  const engine = () => page.evaluate(() => window.__glyphEditor.model.glyph.strokes)
  const tapGlyph = async (gx, gy) => {
    const p = at(box, gx, gy)
    await wait(350)
    await page.touchscreen.tap(p.x, p.y)
    await wait(250)
  }
  const hint = () => page.$eval('[data-testid=ge-cut-hint]', (n) => n.textContent).catch(() => '')
  const useTool = async (name) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      await tap(page, `.ge-tool[data-tool="${name}"]`)
      if (await page.waitForSelector(`.ge-tool.on[data-tool="${name}"]`, { timeout: 1500 }).catch(() => null)) return
    }
    throw new Error(`could not switch to ${name}`)
  }

  // A triangle (Shapes) and a line (Line).
  await useTool('shapes')
  await tapText(page, '.ge-context .ge-chip', 'Triangle')
  const keepEven = await page.$eval('.ge-context [role="switch"]', (n) => n.getAttribute('aria-checked'))
  if (keepEven === 'true') await tapText(page, '.ge-context .ge-chip', 'Keep even')
  await fingerStroke(page, trail(box, linePoints(100, 100, 400, 400, 24)))
  await useTool('line')
  await fingerStroke(page, trail(box, linePoints(100, 470, 420, 470)))
  let strokes = await engine()
  check('break: a closed triangle and a line to cut', strokes.length === 2 && strokes[0].closed === true && strokes[1].closed === false)

  // Edit: select the triangle, Break, two taps on the base, Delete section.
  await useTool('edit')
  await tapGlyph(250, 400)
  // Chrome's touch emulation sometimes drops a tap right after a tool change; a person would tap again.
  if (!(await page.waitForSelector('[data-testid=ge-break]', { timeout: 2000 }).catch(() => null))) await tapGlyph(250, 400)
  await page.waitForSelector('[data-testid=ge-break]', { timeout: 3000 })
  await tap(page, '[data-testid=ge-break]')
  check('break: it asks where the cut starts', (await hint()) === 'Tap the stroke where the cut starts.', await hint())
  await tapGlyph(250, 300)
  check('break: a tap off the stroke is caught', (await hint()) === 'Tap on the stroke itself.', await hint())
  await tapGlyph(220, 400)
  check('break: then where it ends', (await hint()) === 'Now tap where the cut ends.', await hint())
  // A second tap on the start spot (a double tap) is not taken as the end.
  await tapGlyph(220, 400)
  await tapGlyph(280, 400)
  const offered = await page.evaluate(() => [...document.querySelectorAll('.ge-context .ge-chip')].map((b) => b.textContent))
  check(
    'break: both spots marked (a repeat tap on the start is ignored): Delete section, and Other side for a closed shape',
    offered.includes('Delete section') && offered.includes('Other side'),
    JSON.stringify(offered),
  )
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'break-preview-folded.png') })
  const inkAt = (gx, gy) =>
    page.evaluate(
      ([x, y]) => {
        const canvas = document.querySelector('.ge-canvas')
        const data = canvas.getContext('2d').getImageData(Math.round((x / 512) * canvas.width), Math.round((y / 512) * canvas.height), 1, 1).data
        return data[3]
      },
      [gx, gy],
    )
  check('break: the section to go shows (red) before anything is cut', (await inkAt(250, 400)) > 128)
  await tap(page, '[data-testid=ge-cut-delete]')
  await wait(200)
  strokes = await engine()
  const rest = strokes[0]
  const ends = (s) => {
    const ns = s.knots
    return [ns[0], ns[ns.length - 1]]
  }
  const [start, end] = ends(rest)
  const endXs = [start.x, end.x].sort((a, b) => a - b)
  check(
    'break: the triangle is one open stroke now, its ends at the cut spots',
    strokes.length === 2 && rest.closed === false && Math.abs(endXs[0] - 220) < 4 && Math.abs(endXs[1] - 280) < 4 && Math.abs(start.y - 400) < 4 && Math.abs(end.y - 400) < 4,
    JSON.stringify({ closed: rest.closed, start, end }),
  )
  check('break: the gap is empty', (await inkAt(250, 400)) === 0 && (await inkAt(150, 400)) > 128)
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'break-cut-folded.png') })

  // The new end is a point: drag it in Edit.
  const endOnScreen = at(box, start.x, start.y)
  await wait(350)
  await page.touchscreen.touchStart(endOnScreen.x, endOnScreen.y)
  for (let k = 1; k <= 10; k++) await page.touchscreen.touchMove(endOnScreen.x + k * 2, endOnScreen.y - k * 3)
  await page.touchscreen.touchEnd()
  await wait(450)
  strokes = await engine()
  const moved = ends(strokes[0])[0]
  check('break: the new end can be dragged like any point', Math.hypot(moved.x - start.x, moved.y - start.y) > 15 && strokes[0].knots.length === rest.knots.length, JSON.stringify(moved))
  await tap(page, '.ge-tool[aria-label="Undo"]')
  await tap(page, '.ge-tool[aria-label="Undo"]')
  await wait(200)
  strokes = await engine()
  check('break: Undo brings the whole triangle back', strokes.length === 2 && strokes[0].closed === true)

  // A line breaks into two lines.
  await tapGlyph(150, 470)
  await tap(page, '[data-testid=ge-break]')
  await tapGlyph(220, 470)
  await tapGlyph(300, 470)
  const lineOffers = await page.evaluate(() => [...document.querySelectorAll('.ge-context .ge-chip')].map((b) => b.textContent))
  await tap(page, '[data-testid=ge-cut-delete]')
  await wait(200)
  strokes = await engine()
  check(
    'break: a line becomes two lines (no Other side for an open line)',
    strokes.length === 3 && !lineOffers.includes('Other side') && strokes.slice(1).every((s) => !s.closed),
    JSON.stringify(lineOffers),
  )

  // The parts are separate strokes in Select.
  await useTool('select')
  await tapGlyph(130, 470)
  const label = await page.$eval('[data-testid=ge-picked]', (n) => n.textContent).catch(() => '')
  check('break: each part can be picked on its own', label === '1 picked', label)
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'break-folded.png') })
  await context.close()
}

async function main() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ge-verify-'))
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-first-run'] })
  try {
    await layoutAtAllSizes(browser)
    await foldedTouchRun(browser)
    await laptopMouseRun(browser)
    await importsRun(browser, temp)
    await importedPictureRun(browser, temp)
    await glyphPadCurvesRun(browser, temp)
    await repairRun(browser, temp)
    await changedRun(browser, temp)
    await duplicateRun(browser, temp)
    await selectRun(browser)
    await breakRun(browser)
  } catch (error) {
    check('run finished', false, error.stack ?? String(error))
  } finally {
    await browser.close()
    await fs.rm(temp, { recursive: true, force: true })
  }
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  process.exit(failed.length ? 1 : 0)
}

main()
