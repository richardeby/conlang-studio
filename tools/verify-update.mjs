/**
 * New versions reach the installed app: the Update button, a slow link, and offline afterwards.
 *   node tools/verify-update.mjs
 * Builds three throwaway copies of the app (A, B, C) in a temp folder and serves them in turn from a
 * test server with its own data folder. Never touches dist/ or a real data folder.
 */
import puppeteer from 'puppeteer-core'
import { spawn, spawnSync } from 'node:child_process'
import http from 'node:http'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CHROME } from './local.mjs'
const FRONT = 5199 // what the phone talks to (a proxy that can slow the laptop down)
const BACK = 5200 // the real test server
const URL = `http://127.0.0.1:${FRONT}`
const results = []
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

function build(outDir) {
  const run = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], { encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`build failed: ${run.stderr}`)
}

async function scriptOf(dist) {
  const html = await readFile(join(dist, 'index.html'), 'utf8')
  return html.match(/\/assets\/index-[\w-]+\.js/)[0]
}

let server = null
async function serve(dataDir, dist) {
  if (server) {
    server.kill()
    await wait(300)
  }
  server = spawn(process.execPath, ['server.mjs'], {
    env: { ...process.env, PORT: String(BACK), HOST: '127.0.0.1', CONLANG_DATA: dataDir, CONLANG_DIST: dist },
    stdio: 'ignore',
  })
  for (let i = 0; i < 50; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${BACK}/api/sync/hello`)).ok) return
    } catch {
      /* starting */
    }
    await wait(100)
  }
  throw new Error('test server did not start')
}

/** Forwards to the test server; when `slow` is on, page loads (not the rest) wait 3 s, like a poor link. */
const proxy = { slow: false }
const front = http.createServer((req, res) => {
  const forward = () => {
    const upstream = http.request({ host: '127.0.0.1', port: BACK, path: req.url, method: req.method, headers: req.headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    })
    upstream.on('error', () => {
      res.writeHead(502)
      res.end()
    })
    req.pipe(upstream)
  }
  const page = req.url === '/' || req.url.startsWith('/index.html') || req.url.startsWith('/?')
  if (proxy.slow && page) setTimeout(forward, 3000)
  else forward()
})

const running = (page) => page.evaluate(() => document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') ?? '')

async function backToApp(page) {
  // What the phone does when you switch back to the app: the page becomes visible again.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}

async function main() {
  const temp = await mkdtemp(join(tmpdir(), 'conlang-update-'))
  const dataDir = join(temp, 'data')
  const [a, b, c] = ['a', 'b', 'c'].map((name) => join(temp, name))
  for (const dist of [a, b, c]) {
    build(dist)
    await wait(20) // a new build id each time
  }
  const [scriptA, scriptB, scriptC] = await Promise.all([a, b, c].map(scriptOf))
  check('three different builds were made', new Set([scriptA, scriptB, scriptC]).size === 3, `${scriptA} ${scriptB} ${scriptC}`)

  await new Promise((resolve) => front.listen(FRONT, '127.0.0.1', resolve))
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new' })
  const errors = []
  try {
    await serve(dataDir, a)
    const context = await browser.createBrowserContext()
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setViewport({ width: 475, height: 661, deviceScaleFactor: 2, hasTouch: true, isMobile: false })
    await page.goto(URL, { waitUntil: 'networkidle2' })
    await page.waitForFunction(() => navigator.serviceWorker?.controller, { timeout: 15000 }).catch(() => undefined)
    await page.reload({ waitUntil: 'networkidle2' })
    check('build A is running, its service worker in control', (await running(page)) === scriptA && (await page.evaluate(() => Boolean(navigator.serviceWorker?.controller))))

    await page.click('.mini-add')
    await page.waitForSelector('.modal input.input')
    await page.type('.modal input.input', 'Kept Through Updates')
    await page.click('.modal .btn.primary')
    await page.waitForSelector('.project-row.on')
    await wait(3000)
    check('no Update button while the build is current', !(await page.$('[data-testid=update-chip]')))

    // --- deploy B; the app was left open in the background -----------------------------------
    await serve(dataDir, b)
    await backToApp(page)
    const chip = await page.waitForSelector('[data-testid=update-chip]', { timeout: 8000 }).catch(() => null)
    check('switching back to the app shows Update', Boolean(chip))
    const fits = await page.evaluate(() => {
      const bar = document.querySelector('.topbar').getBoundingClientRect()
      const items = [...document.querySelectorAll('.topbar > *')].filter((el) => el.getBoundingClientRect().width > 0)
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        outside: items.filter((el) => el.getBoundingClientRect().right > bar.right + 0.5).length,
      }
    })
    check('folded: the top bar still fits with Update in it', fits.overflow <= 0 && fits.outside === 0, JSON.stringify(fits))
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'update-folded.png') })
    await page.tap('[data-testid=update-chip]')
    await page.waitForFunction((want) => document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') === want, { timeout: 25000 }, scriptB).catch(() => undefined)
    await page.waitForSelector('.topbar')
    check('tapping Update switches to build B', (await running(page)) === scriptB, await running(page))
    check('the project is still there', (await page.$$eval('.project-row', (rows) => rows.map((r) => r.textContent))).some((t) => t.includes('Kept Through Updates')))
    await wait(3000)
    check('after updating, no Update button', !(await page.$('[data-testid=update-chip]')))

    // --- deploy C over a slow link: page loads take 3 s, longer than the app waits ----------------
    await serve(dataDir, c)
    proxy.slow = true
    await page.reload({ waitUntil: 'networkidle2' })
    check('slow link: reopening starts from the stored build (B), as before', (await running(page)) === scriptB, await running(page))
    await backToApp(page)
    const slowChip = await page.waitForSelector('[data-testid=update-chip]', { timeout: 8000 }).catch(() => null)
    check('slow link: Update is offered', Boolean(slowChip))
    if (slowChip) await page.tap('[data-testid=update-chip]')
    await page.waitForFunction((want) => document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute('src') === want, { timeout: 40000 }, scriptC).catch(() => undefined)
    check('slow link: Update still lands on build C', (await running(page)) === scriptC, await running(page))
    proxy.slow = false

    // --- offline straight after an update: the stored build is complete ----------------------
    await page.setOfflineMode(true)
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined)
    await page.waitForSelector('.topbar', { timeout: 15000 }).catch(() => undefined)
    check('offline launch after updating opens build C', (await running(page)) === scriptC && Boolean(await page.$('.topbar')))
    check('offline launch still has the project', (await page.$$eval('.project-row', (rows) => rows.map((r) => r.textContent)).catch(() => [])).some((t) => t.includes('Kept Through Updates')))
    const caches = await page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('conlang-')))
    check('exactly one stored build is kept', caches.length === 1, caches.join(', '))
    await page.setOfflineMode(false)

    // --- the laptop's server is down, but Tailscale still answers (502) -----------------------
    // A stopped server once left the app showing nothing, though the phone had a complete saved
    // copy. The front proxy answers 502 when the server is gone, as Tailscale does.
    const chipText = () => page.$eval('[data-testid=sync-chip]', (n) => n.textContent).catch(() => 'no chip')
    const chipSays = (text) =>
      page
        .waitForFunction((want) => document.querySelector('[data-testid=sync-chip]')?.textContent?.includes(want), { timeout: 15000 }, text)
        .then(() => true)
        .catch(() => false)
    server.kill()
    server = null
    await wait(300)
    const pageStatus = await fetch(URL).then((res) => res.status).catch(() => 0)
    check('server down: the front answers 502, as Tailscale does', pageStatus === 502, String(pageStatus))
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined)
    await page.waitForSelector('.topbar', { timeout: 15000 }).catch(() => undefined)
    check('server down: the app still opens, from the saved copy', (await running(page)) === scriptC && Boolean(await page.$('.topbar')), await running(page))
    check('server down: the project is still there', (await page.$$eval('.project-row', (rows) => rows.map((r) => r.textContent)).catch(() => [])).some((t) => t.includes('Kept Through Updates')))
    check('server down: the sync chip says Laptop unreachable', await chipSays('Laptop unreachable'), await chipText())

    // --- in the middle of a deploy: the server is up, but the page is missing (404) -----------
    const empty = join(temp, 'empty')
    await mkdir(empty)
    await serve(dataDir, empty)
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined)
    await page.waitForSelector('.topbar', { timeout: 15000 }).catch(() => undefined)
    check('mid-deploy (the page is missing): the app still opens, from the saved copy', (await running(page)) === scriptC && Boolean(await page.$('.topbar')), await running(page))

    // --- the server is back: sync picks up again ----------------------------------------------
    await serve(dataDir, c)
    await backToApp(page)
    check('server back: the sync chip returns to Synced', await chipSays('Synced'), await chipText())
    check('no page errors', errors.length === 0, errors.join(' | '))
  } catch (error) {
    check('run finished', false, error.stack ?? String(error))
  } finally {
    await browser.close()
    server?.kill()
    front.close()
    await rm(temp, { recursive: true, force: true })
  }
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
  process.exit(failed.length ? 1 : 0)
}

main()
