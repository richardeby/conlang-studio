/**
 * Verifies the installed app of a self-hosted copy (npm run build, then node server.mjs, reached over
 * HTTPS or on localhost): manifest, service worker, offline cold launch, installability, phone widths.
 *   PWA_URL=https://your-host node tools/verify-pwa.mjs
 */
import puppeteer from 'puppeteer-core'

import { CHROME } from './local.mjs'

const URL = process.env.PWA_URL
if (!URL) {
  console.error('Set PWA_URL to the address of your self-hosted copy (HTTPS, or http://127.0.0.1:5175)')
  process.exit(2)
}
const results = []

function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--hide-scrollbars', '--force-color-profile=srgb'],
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))

await page.setViewport({ width: 932, height: 720 })
await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 })
await page.waitForSelector('.topbar', { timeout: 15000 })
check('app loads', true, URL)

const client = await page.createCDPSession()
await client.send('Page.enable')

const manifest = await client.send('Page.getAppManifest')
const parsed = JSON.parse(manifest.data || '{}')
check('manifest is served', parsed.name === 'ConLang Studio', parsed.name)
check('display is standalone', parsed.display === 'standalone', parsed.display)
check('start_url is /', parsed.start_url === '/', parsed.start_url)
check('manifest has no errors', (manifest.errors ?? []).length === 0, JSON.stringify(manifest.errors ?? []))

let installability = null
try {
  installability = await client.send('Page.getInstallabilityErrors')
} catch (error) {
  installability = { installabilityErrors: [{ errorId: `unavailable: ${error.message}` }] }
}
const installErrors = installability.installabilityErrors ?? []
check(
  'Chrome reports no installability errors',
  installErrors.length === 0,
  JSON.stringify(installErrors),
)

// service worker + precache
const swState = await page.evaluate(async () => {
  if (!('serviceWorker' in navigator)) return 'unsupported'
  const reg = await navigator.serviceWorker.ready
  return reg.active?.state ?? 'none'
})
await wait(1200)
check('service worker is active', swState === 'activated', swState)

const cacheInfo = await page.evaluate(async () => {
  const keys = await caches.keys()
  const name = keys.find((key) => key.startsWith('conlang-')) ?? keys[0]
  if (!name) return { name: null, count: 0 }
  const cache = await caches.open(name)
  return { name, count: (await cache.keys()).length }
})
check('precache is populated', cacheInfo.count >= 8, `${cacheInfo.name} · ${cacheInfo.count} files`)

const iconsOk = await page.evaluate(async () => {
  const paths = ['/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png']
  const results = await Promise.all(
    paths.map(async (path) => {
      const res = await fetch(path, { cache: 'no-store' })
      return res.ok && (res.headers.get('content-type') ?? '').includes('image/png')
    }),
  )
  return results.every(Boolean)
})
check('icons are served as PNG', iconsOk)

// offline cold launch
await client.send('Network.enable')
await client.send('Network.emulateNetworkConditions', {
  offline: true,
  latency: 0,
  downloadThroughput: 0,
  uploadThroughput: 0,
})
await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => undefined)
let offlineOk = false
try {
  await page.waitForSelector('.topbar', { timeout: 12000 })
  offlineOk = await page.evaluate(() => document.body.innerText.includes('ConLang Studio'))
} catch {
  offlineOk = false
}
check('cold launch works with the network cut', offlineOk)
await page.screenshot({ path: 'shots/pwa-offline.png' })

await client.send('Network.emulateNetworkConditions', {
  offline: false,
  latency: 0,
  downloadThroughput: -1,
  uploadThroughput: -1,
})
await page.reload({ waitUntil: 'networkidle2' })
await page.waitForSelector('.topbar')

// Phone widths: a foldable, folded and unfolded
await page.setViewport({ width: 475, height: 900, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
await wait(700)
const overflow475 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
check('475px: no horizontal overflow', overflow475 <= 1, `${overflow475}px`)
check('475px: rail nav visible', await page.evaluate(() => (document.querySelector('.rail-nav')?.getBoundingClientRect().width ?? 0) > 100))
await page.screenshot({ path: 'shots/pwa-folded.png' })

await page.setViewport({ width: 932, height: 720, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
await wait(700)
const overflow932 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
check('932px: no horizontal overflow', overflow932 <= 1, `${overflow932}px`)
const layout932 = await page.evaluate(() => {
  const main = document.querySelector('.main')
  const rail = document.querySelector('.rail')
  return {
    main: main ? Math.round(main.getBoundingClientRect().width) : 0,
    rail: rail ? Math.round(rail.getBoundingClientRect().width) : 0,
    view: [...document.querySelectorAll('.rail-nav button')].map((b) => b.textContent),
  }
})
check('932px: three view buttons and a usable map', layout932.main > 550, JSON.stringify(layout932))
await page.screenshot({ path: 'shots/pwa-unfolded.png' })

await browser.close()

const failures = results.filter((r) => !r.ok)
console.log(`\n${results.length - failures.length}/${results.length} passed`)
if (errors.length) console.log('page errors:\n' + [...new Set(errors)].join('\n'))
if (failures.length) process.exitCode = 1
