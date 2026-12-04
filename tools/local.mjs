// Where the browser tools find Chrome: the CHROME environment variable, or Chrome's standard place on this system.
import { existsSync } from 'node:fs'

const STANDARD = {
  win32: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ],
  darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'],
}

/** The Chrome (or Chromium) the tools drive. */
export const CHROME =
  process.env.CHROME ?? (STANDARD[process.platform] ?? []).find((place) => existsSync(place)) ?? STANDARD.win32[0]
