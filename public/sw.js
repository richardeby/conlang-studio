/* ConLang Studio — offline-first service worker.
 *
 * Precaches the full built app (the asset list is written at build time to
 * /precache-manifest.json) so a cold launch with no network still boots.
 *
 * Updates: every launch with a reachable laptop prepares the newest build for the next launch,
 * even when this launch had to start from the cache. The page's Update button asks for the
 * same thing ('refresh' message) and reloads once the new build is stored. A build is only
 * switched to when every one of its files arrived, so an offline launch never meets half a build.
 */

const MANIFEST_URL = '/precache-manifest.json'
const FALLBACK_SHELL = ['/', '/index.html', '/manifest.webmanifest']
const BOOT = 'conlang-boot'

let cacheName = BOOT

async function readManifest() {
  try {
    const res = await fetch(MANIFEST_URL, { cache: 'no-store' })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

const usable = (manifest) =>
  manifest && typeof manifest.version === 'string' && Array.isArray(manifest.files) && manifest.files.length > 0

/** Stores every file under `name`. Returns how many could not be fetched. */
async function fill(name, files) {
  const cache = await caches.open(name)
  let failed = 0
  await Promise.all(
    files.map(async (file) => {
      try {
        await cache.add(new Request(file, { cache: 'reload' }))
      } catch {
        failed += 1
      }
    }),
  )
  return failed
}

/** True when `name` already holds every file: a complete copy of that build. */
async function complete(name, files) {
  if (!(await caches.has(name))) return false
  const cache = await caches.open(name)
  for (const file of files) {
    if (!(await cache.match(file))) return false
  }
  return true
}

async function precache() {
  const manifest = await readManifest()
  if (usable(manifest)) cacheName = `conlang-${manifest.version}`
  const files = usable(manifest) ? manifest.files : FALLBACK_SHELL
  // Resilient: one missing file must not leave the whole app uncached.
  await fill(cacheName, files)
}

/** Keep exactly one app cache: the current one. */
async function pruneCaches() {
  // After a restart the worker no longer knows its build; never delete builds blind.
  if (cacheName === BOOT) return
  try {
    const keys = await caches.keys()
    await Promise.all(
      keys
        .filter((key) => key !== cacheName && key.startsWith('conlang-'))
        .map((key) => caches.delete(key)),
    )
  } catch {
    /* non-fatal */
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()))
})

/**
 * sw.js only re-installs when its own bytes change, so a deploy that touches only the
 * app bundles would leave a stale cache behind. Re-read the manifest and store the new
 * build whenever its version no longer matches; switch only once it is complete.
 */
let refreshing = null
async function refreshFromManifest() {
  if (refreshing) return refreshing
  refreshing = (async () => {
    const manifest = await readManifest()
    if (!usable(manifest)) return
    const want = `conlang-${manifest.version}`
    if (want !== cacheName) {
      // A complete copy may already be stored (a restarted worker forgets its name).
      if (!(await complete(want, manifest.files))) {
        const failed = await fill(want, manifest.files)
        if (failed) {
          // Half a build is worse than the old one: keep launching the complete old copy.
          await caches.delete(want)
          return
        }
      }
      cacheName = want
    }
    await pruneCaches()
  })().finally(() => {
    refreshing = null
  })
  return refreshing
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await pruneCaches()
      await self.clients.claim()
      await refreshFromManifest()
      await pruneCaches()
    })(),
  )
})

/** The page's Update button: store the new build, then answer so the page can reload into it. */
self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'refresh') return
  const port = event.ports && event.ports[0]
  event.waitUntil(
    refreshFromManifest().then(
      () => port && port.postMessage({ ok: true, cache: cacheName }),
      () => port && port.postMessage({ ok: false, cache: cacheName }),
    ),
  )
})

/** Fail fast so an offline cold launch doesn't sit on a network timeout. */
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('navigation timeout')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  let url
  try {
    url = new URL(req.url)
  } catch {
    return
  }
  if (url.origin !== self.location.origin) return
  // Sync talks to the laptop live, and the build list must always be the laptop's current one.
  if (url.pathname.startsWith('/api/') || url.pathname === MANIFEST_URL) return

  // Navigations: try the network (so updates land), fall back to the shell.
  if (req.mode === 'navigate') {
    // No point waiting on a network we know is down.
    const network = navigator.onLine === false ? null : fetch(req)
    if (network) {
      // Even an answer that arrives too late for this launch prepares the next one.
      event.waitUntil(
        network.then((res) => (res && res.ok ? refreshFromManifest() : undefined)).catch(() => undefined),
      )
    }
    event.respondWith(
      (async () => {
        const fromCache = async () => {
          const cache = await caches.open(cacheName)
          const hit = await cache.match('/index.html')
          return hit || (await cache.match('/')) || (await caches.match('/index.html')) || Response.error()
        }
        if (!network) return fromCache()
        try {
          const fresh = await withTimeout(network, 2000)
          // The app itself, or a redirect for the browser to follow.
          if (fresh && (fresh.ok || fresh.type === 'opaqueredirect')) return fresh
          // The laptop answered without the app: Tailscale's 502 while the server is down, or a 404
          // in the middle of a deploy. Open the saved copy; only with nothing saved is that page shown.
          const saved = await fromCache()
          return saved.type === 'error' && fresh ? fresh : saved
        } catch {
          return fromCache()
        }
      })(),
    )
    return
  }

  // Everything else: cache first, then network, then whatever we have.
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName)
      const hit = await cache.match(req)
      if (hit) return hit
      try {
        const res = await fetch(req)
        if (res && res.ok && res.type === 'basic') {
          cache.put(req, res.clone())
        }
        return res
      } catch {
        const fallback = await caches.match(req)
        if (fallback) return fallback
        throw new Error('offline and not cached')
      }
    })(),
  )
})
