/**
 * Minimal static server for the self-hosted build, plus the sync API (sync-server.mjs).
 * No dependencies, sane caching, SPA fallback.
 *   npm run build && node server.mjs   -> http://127.0.0.1:5175
 * The synced data lives in CONLANG_DATA (default ~/conlang-studio-data). Tests point it at a temp folder.
 * There is no sign-in: keep it on 127.0.0.1, or behind a private network you trust, never on the open internet.
 */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSyncHandler, openStore } from './sync-server.mjs'

// CONLANG_DIST lets tests serve a separate build (dist-test) without touching the live dist/.
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), process.env.CONLANG_DIST ?? 'dist')
const PORT = Number(process.env.PORT ?? 5175)
const HOST = process.env.HOST ?? '127.0.0.1'

const store = await openStore()
const handleSync = createSyncHandler(store)

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

const cacheFor = (path) => {
  if (path.includes('/assets/')) return 'public, max-age=31536000, immutable'
  if (path === '/index.html' || path === '/') return 'no-cache'
  return 'public, max-age=86400'
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end(body)
}

const server = createServer(async (req, res) => {
  let url
  let pathname
  try {
    url = new URL(req.url ?? '/', 'http://localhost')
    pathname = decodeURIComponent(url.pathname)
  } catch {
    return send(res, 400, 'Bad request')
  }

  if (pathname.startsWith('/api/')) {
    if (await handleSync(req, res, url)) return
    return send(res, 404, 'Not found')
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed')

  const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, '')
  let filePath = join(ROOT, safe)
  if (!filePath.startsWith(ROOT)) return send(res, 403, 'Forbidden')
  if (pathname === '/' || pathname === '') filePath = join(ROOT, 'index.html')

  try {
    const info = await stat(filePath)
    if (info.isDirectory()) filePath = join(filePath, 'index.html')
  } catch {
    if (!extname(pathname)) filePath = join(ROOT, 'index.html')
    else return send(res, 404, 'Not found')
  }

  try {
    const body = await readFile(filePath)
    res.writeHead(200, {
      'Content-Type': TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': cacheFor(filePath.replace(ROOT, '').replace(/\\/g, '/')),
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(req.method === 'HEAD' ? undefined : body)
  } catch {
    send(res, 404, 'Not found')
  }
})

server.listen(PORT, HOST, () => {
  console.log(`ConLang Studio serving ${ROOT}`)
  console.log(`Sync data: ${store.dir} (store ${store.storeId}, at #${store.hello().lastSeq})`)
  if (store.unreadable.length) console.log(`Unreadable records skipped: ${store.unreadable.join(', ')}`)
  console.log(`http://${HOST}:${PORT}`)
})
