/**
 * ConLang Studio sync: the laptop keeps the master copy of every project.
 *
 * Each device (the phone app, a laptop browser) keeps its own working copy in IndexedDB so it runs
 * offline, and talks to this over Tailscale whenever it can:
 *   GET  /api/sync/hello              which data store this is, and how far it has moved (lastSeq)
 *   POST /api/sync/push               a device sends the records it changed
 *   GET  /api/sync/pull?since=N       a device asks for everything that changed after N
 *   POST /api/sync/assets/missing     which of these pictures does the laptop not have yet
 *   PUT  /api/sync/asset/<sha256>     upload a picture (checked against its fingerprint)
 *   GET  /api/sync/asset/<sha256>     download a picture
 *
 * Rules:
 * - The newest edit wins, judged by the record's own updatedAt. The losing version is never thrown
 *   away: it is written to history/<collection>/<id>/ on the laptop.
 * - Glyph and sample numbers belong to the laptop once a record exists here. A new symbol whose
 *   number is already taken in its project gets the next free number. Project counters only go up.
 * - Server-side fixes (a renumbered symbol, a raised counter) bump the record's sequence number so
 *   every device pulls them, but never its updatedAt, so they never beat a real edit.
 * - Pictures are stored once by SHA-256, as .bin files (so a backup that skips .png and .jpg still copies them).
 *
 * Data folder: CONLANG_DATA, or ~/conlang-studio-data. No dependencies. No sign-in either: it answers anyone who
 * can reach it, so keep it on 127.0.0.1 or a private network you trust.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const COLLECTIONS = ['projects', 'entries', 'samples', 'rules']
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/
const HASH_RE = /^[a-f0-9]{64}$/
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/
const MAX_JSON_BYTES = 16 * 1024 * 1024
const MAX_ASSET_BYTES = 32 * 1024 * 1024
const MAX_RECORDS_PER_PUSH = 5000
const MAX_RECORD_CHARS = 2_000_000

export function defaultDataDir() {
  return process.env.CONLANG_DATA || join(homedir(), 'conlang-studio-data')
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

/** Same content, regardless of key order. Records are rebuilt with spreads, so order drifts. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`
}

/** Write to a temp file, then rename over the target: a crash never leaves half a record. */
async function writeAtomic(path, data) {
  const tmp = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
  await writeFile(tmp, data)
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(tmp, path)
      return
    } catch (error) {
      // Windows: a reader (the backup, an antivirus scan) can hold the target for a moment.
      if (attempt >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)))
    }
  }
}

function checkRecord(collection, record) {
  if (!COLLECTIONS.includes(collection)) return 'unknown collection'
  if (!record || typeof record !== 'object' || Array.isArray(record)) return 'record must be an object'
  if (typeof record.id !== 'string' || !ID_RE.test(record.id)) return 'bad id'
  if (typeof record.updatedAt !== 'string' || !ISO_RE.test(record.updatedAt)) return 'bad updatedAt'
  if (collection !== 'projects' && (typeof record.projectId !== 'string' || !ID_RE.test(record.projectId))) {
    return 'bad projectId'
  }
  if (JSON.stringify(record).length > MAX_RECORD_CHARS) return 'record too large'
  return null
}

/**
 * Opens (or creates) the data folder and indexes it in memory. Personal-scale data (thousands of
 * records) fits comfortably; every write still lands on disk before it is acknowledged.
 */
export async function openStore(dir = defaultDataDir()) {
  for (const sub of ['records', 'assets', 'history', ...COLLECTIONS.map((c) => join('records', c))]) {
    await mkdir(join(dir, sub), { recursive: true })
  }

  let storeId = ''
  try {
    storeId = JSON.parse(await readFile(join(dir, 'store.json'), 'utf8')).storeId ?? ''
  } catch {
    /* first run */
  }
  if (!storeId) {
    storeId = randomUUID()
    await writeAtomic(
      join(dir, 'store.json'),
      JSON.stringify({ storeId, createdAt: new Date().toISOString() }, null, 2),
    )
  }

  /** `${collection}/${id}` -> { collection, seq, record } */
  const index = new Map()
  let lastSeq = 0
  const unreadable = []
  for (const collection of COLLECTIONS) {
    for (const name of await readdir(join(dir, 'records', collection))) {
      if (!name.endsWith('.json')) continue
      try {
        const doc = JSON.parse(await readFile(join(dir, 'records', collection, name), 'utf8'))
        if (!doc?.record?.id || typeof doc.seq !== 'number') throw new Error('bad shape')
        index.set(`${collection}/${doc.record.id}`, { collection, seq: doc.seq, record: doc.record })
        if (doc.seq > lastSeq) lastSeq = doc.seq
      } catch {
        unreadable.push(`${collection}/${name}`)
      }
    }
  }

  const assetHashes = new Set()
  for (const name of await readdir(join(dir, 'assets'))) {
    if (name.endsWith('.bin')) assetHashes.add(name.slice(0, -4))
  }

  // One write at a time: a push reads and writes several records and must not interleave.
  let chain = Promise.resolve()
  function serial(task) {
    const run = chain.then(task, task)
    chain = run.catch(() => undefined)
    return run
  }

  async function writeRecord(collection, record) {
    lastSeq += 1
    const doc = { seq: lastSeq, record }
    await writeAtomic(join(dir, 'records', collection, `${record.id}.json`), JSON.stringify(doc, null, 1))
    index.set(`${collection}/${record.id}`, { collection, seq: lastSeq, record })
    return lastSeq
  }

  async function archive(collection, record, reason) {
    const folder = join(dir, 'history', collection, record.id)
    await mkdir(folder, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const name = `${stamp}-${reason}-${Math.random().toString(36).slice(2, 7)}.json`
    await writeAtomic(
      join(folder, name),
      JSON.stringify({ reason, archivedAt: new Date().toISOString(), record }, null, 1),
    )
  }

  function liveInProject(collection, projectId, excludeId) {
    const out = []
    for (const doc of index.values()) {
      if (doc.collection !== collection) continue
      const record = doc.record
      if (record.projectId !== projectId || record.id === excludeId || record.deletedAt) continue
      out.push(record)
    }
    return out
  }

  /** Raise a project counter so it never hands out a number that is already used. */
  async function raiseCounter(projectId, field, atLeast) {
    const doc = index.get(`projects/${projectId}`)
    if (!doc || doc.record.deletedAt) return
    const current = typeof doc.record[field] === 'number' ? doc.record[field] : 1
    if (current >= atLeast) return
    await writeRecord('projects', { ...doc.record, [field]: atLeast })
  }

  /**
   * Numbers belong to the laptop once a record exists here. A new record whose number is taken by
   * another live record in the same project gets the next free one.
   */
  function settleNumber(collection, record, current) {
    const field = collection === 'entries' ? 'glyphNumber' : collection === 'samples' ? 'number' : null
    if (!field || typeof record[field] !== 'number') return { record, adjusted: false }
    if (current && typeof current.record[field] === 'number') {
      if (current.record[field] === record[field]) return { record, adjusted: false }
      return { record: { ...record, [field]: current.record[field] }, adjusted: true }
    }
    if (record.deletedAt) return { record, adjusted: false }
    const others = liveInProject(collection, record.projectId, record.id)
    if (!others.some((other) => other[field] === record[field])) return { record, adjusted: false }
    const counter = collection === 'entries' ? 'nextGlyphNumber' : 'nextSampleNumber'
    const project = index.get(`projects/${record.projectId}`)?.record
    const highest = Math.max(
      0,
      ...others.map((other) => (typeof other[field] === 'number' ? other[field] : 0)),
      (typeof project?.[counter] === 'number' ? project[counter] : 1) - 1,
    )
    return { record: { ...record, [field]: highest + 1 }, adjusted: true }
  }

  async function pushOne(collection, incoming) {
    const problem = checkRecord(collection, incoming)
    if (problem) return { collection, id: incoming?.id ?? null, status: 'rejected', error: problem }

    const key = `${collection}/${incoming.id}`
    const current = index.get(key)

    if (current) {
      if (stableStringify(current.record) === stableStringify(incoming)) {
        return { collection, id: incoming.id, status: 'unchanged', seq: current.seq }
      }
      if ((incoming.updatedAt ?? '') <= (current.record.updatedAt ?? '')) {
        // An older (or same-moment) edit: the laptop keeps what it has, and files this one away.
        // The answer carries the laptop's version, so the device can take it right away.
        await archive(collection, incoming, 'older-edit')
        return { collection, id: incoming.id, status: 'kept', seq: current.seq, record: current.record }
      }
    }

    let record = incoming
    let adjusted = false
    if (collection === 'projects' && current) {
      // Counters merge by maximum: a stale device must never hand out a used number again.
      record = {
        ...record,
        nextGlyphNumber: Math.max(record.nextGlyphNumber ?? 1, current.record.nextGlyphNumber ?? 1),
        nextSampleNumber: Math.max(record.nextSampleNumber ?? 1, current.record.nextSampleNumber ?? 1),
      }
      adjusted = stableStringify(record) !== stableStringify(incoming)
    }
    const settled = settleNumber(collection, record, current)
    record = settled.record
    adjusted = adjusted || settled.adjusted

    if (current) await archive(collection, current.record, 'replaced')
    const seq = await writeRecord(collection, record)

    if (collection === 'entries' && !record.deletedAt && typeof record.glyphNumber === 'number') {
      await raiseCounter(record.projectId, 'nextGlyphNumber', record.glyphNumber + 1)
    }
    if (collection === 'samples' && !record.deletedAt && typeof record.number === 'number') {
      await raiseCounter(record.projectId, 'nextSampleNumber', record.number + 1)
    }
    return adjusted
      ? { collection, id: record.id, status: 'adjusted', seq, record }
      : { collection, id: record.id, status: 'accepted', seq }
  }

  return {
    dir,
    storeId,
    unreadable,

    hello() {
      return { app: 'conlang-sync', version: 1, storeId, lastSeq, serverTime: new Date().toISOString() }
    },

    push(items) {
      return serial(async () => {
        if (!Array.isArray(items)) throw new HttpError(400, 'records must be a list')
        if (items.length > MAX_RECORDS_PER_PUSH) throw new HttpError(413, 'too many records in one push')
        // Projects first, so their symbols find them; then everything else in the order sent.
        const order = (item) => Math.max(0, COLLECTIONS.indexOf(item?.collection))
        const sorted = [...items].sort((a, b) => order(a) - order(b))
        const results = []
        for (const item of sorted) results.push(await pushOne(item?.collection, item?.record))
        return { results, lastSeq }
      })
    },

    pull(since, limit) {
      const all = [...index.values()].filter((doc) => doc.seq > since).sort((a, b) => a.seq - b.seq)
      const page = all.slice(0, limit)
      return {
        items: page.map((doc) => ({ collection: doc.collection, seq: doc.seq, record: doc.record })),
        lastSeq: page.length ? page[page.length - 1].seq : lastSeq,
        more: all.length > page.length,
      }
    },

    missingAssets(hashes) {
      if (!Array.isArray(hashes)) throw new HttpError(400, 'hashes must be a list')
      return { missing: hashes.filter((hash) => typeof hash === 'string' && HASH_RE.test(hash) && !assetHashes.has(hash)) }
    },

    putAsset(hash, bytes, meta) {
      return serial(async () => {
        if (!HASH_RE.test(hash)) throw new HttpError(400, 'bad asset hash')
        const actual = createHash('sha256').update(bytes).digest('hex')
        if (actual !== hash) throw new HttpError(400, 'the picture does not match its fingerprint')
        if (assetHashes.has(hash)) return { status: 'exists' }
        await writeAtomic(join(dir, 'assets', `${hash}.bin`), bytes)
        await writeAtomic(
          join(dir, 'assets', `${hash}.json`),
          JSON.stringify({ hash, bytes: bytes.length, ...meta }, null, 1),
        )
        assetHashes.add(hash)
        return { status: 'stored' }
      })
    },

    async getAsset(hash) {
      if (!HASH_RE.test(hash) || !assetHashes.has(hash)) return null
      const bytes = await readFile(join(dir, 'assets', `${hash}.bin`))
      let meta = {}
      try {
        meta = JSON.parse(await readFile(join(dir, 'assets', `${hash}.json`), 'utf8'))
      } catch {
        /* the bytes are what matters */
      }
      return { bytes, meta }
    },
  }
}

async function readBody(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new HttpError(413, 'too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(req) {
  const body = await readBody(req, MAX_JSON_BYTES)
  try {
    return JSON.parse(body.toString('utf8'))
  } catch {
    throw new HttpError(400, 'body is not JSON')
  }
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(body)
}

const cleanHeader = (value, fallback) => {
  const text = Array.isArray(value) ? value[0] : value
  return typeof text === 'string' && text.length < 200 ? text : fallback
}

/** Returns a handler that answers /api/sync/* and reports whether it handled the request. */
export function createSyncHandler(store) {
  return async function handleSync(req, res, url) {
    if (!url.pathname.startsWith('/api/sync/')) return false
    const route = url.pathname.slice('/api/sync/'.length)
    try {
      if (req.method === 'GET' && route === 'hello') {
        sendJson(res, 200, store.hello())
      } else if (req.method === 'POST' && route === 'push') {
        const body = await readJson(req)
        sendJson(res, 200, await store.push(body?.records))
      } else if (req.method === 'GET' && route === 'pull') {
        const since = Math.max(0, Number(url.searchParams.get('since') ?? 0) || 0)
        const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit') ?? 400) || 400))
        sendJson(res, 200, store.pull(since, limit))
      } else if (req.method === 'POST' && route === 'assets/missing') {
        const body = await readJson(req)
        sendJson(res, 200, store.missingAssets(body?.hashes))
      } else if (/^asset\/[a-f0-9]{64}$/.test(route) && req.method === 'PUT') {
        const hash = route.slice('asset/'.length)
        const bytes = await readBody(req, MAX_ASSET_BYTES)
        const meta = {
          mime: cleanHeader(req.headers['x-asset-mime'], 'image/png'),
          width: Number(cleanHeader(req.headers['x-asset-width'], '0')) || 0,
          height: Number(cleanHeader(req.headers['x-asset-height'], '0')) || 0,
          createdAt: cleanHeader(req.headers['x-asset-created'], new Date().toISOString()),
        }
        sendJson(res, 200, await store.putAsset(hash, bytes, meta))
      } else if (/^asset\/[a-f0-9]{64}$/.test(route) && (req.method === 'GET' || req.method === 'HEAD')) {
        const found = await store.getAsset(route.slice('asset/'.length))
        if (!found) {
          sendJson(res, 404, { error: 'no such picture' })
        } else {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': found.bytes.length,
            'Cache-Control': 'no-store',
            'X-Asset-Mime': cleanHeader(found.meta.mime, 'image/png'),
            'X-Asset-Width': String(found.meta.width ?? 0),
            'X-Asset-Height': String(found.meta.height ?? 0),
            'X-Asset-Created': cleanHeader(found.meta.createdAt, ''),
          })
          res.end(req.method === 'HEAD' ? undefined : found.bytes)
        }
      } else {
        sendJson(res, 404, { error: 'unknown sync route' })
      }
    } catch (error) {
      sendJson(res, error.status ?? 500, { error: error.message ?? 'sync error' })
    }
    return true
  }
}
