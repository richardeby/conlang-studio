/**
 * Generates the PWA icons from the ◈ mark.
 *   node tools/make-icons.mjs
 */
import puppeteer from 'puppeteer-core'
import fs from 'node:fs/promises'
import path from 'node:path'

import { CHROME } from './local.mjs'
const OUT = path.resolve('public/icons')

const ICONS = [
  { name: 'icon-192.png', size: 192, mark: 0.62 },
  { name: 'icon-512.png', size: 512, mark: 0.62 },
  { name: 'icon-maskable-512.png', size: 512, mark: 0.46 },
  { name: 'apple-touch-icon.png', size: 180, mark: 0.62 },
]

const svg = (mark) => {
  const half = (mark * 100) / 2
  const inner = half * 0.47
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="#0a0a0d"/>
  <path d="M50 ${50 - half} L${50 + half} 50 L50 ${50 + half} L${50 - half} 50 Z" fill="#7c5cff"/>
  <path d="M50 ${50 - inner} L${50 + inner} 50 L50 ${50 + inner} L${50 - inner} 50 Z" fill="#0a0a0d"/>
</svg>`
}

await fs.mkdir(OUT, { recursive: true })
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--hide-scrollbars', '--force-color-profile=srgb'],
})
const page = await browser.newPage()

for (const icon of ICONS) {
  await page.setViewport({ width: icon.size, height: icon.size, deviceScaleFactor: 1 })
  await page.setContent(
    `<!doctype html><html><body style="margin:0">${svg(icon.mark)}</body></html>`,
    { waitUntil: 'domcontentloaded' },
  )
  await page.screenshot({
    path: path.join(OUT, icon.name),
    clip: { x: 0, y: 0, width: icon.size, height: icon.size },
  })
  console.log('wrote', icon.name)
}

await browser.close()
