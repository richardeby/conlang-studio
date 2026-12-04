/**
 * Sync engine: keeps this device's working copy in step with the laptop (see sync-server.mjs).
 *
 * One run: let pending store writes land, say hello, send pictures, send changed records, pull
 * everything the laptop has that is newer than our cursor, fetch any picture we still lack, and
 * reload the screen if anything arrived. Runs on start, a few seconds after an edit, when the app
 * comes back to the foreground, when the network returns, and every minute while it is visible.
 *
 * Local edits always stay on this device first (IndexedDB). Nothing here deletes local data:
 * records from the laptop are written over local ones only when no local edit is waiting.
 */
import { hashBlob, saveSyncedAsset } from '../data/assets'
import {
  enqueueEverything,
  get,
  getAll,
  getAllKeys,
  listOutbox,
  localChanges,
  metaGet,
  metaSet,
  outboxCount,
  put,
  settleOutbox,
  type OutboxItem,
  type StoreName,
  type SyncedStore,
} from '../data/db'
import type { Asset, Entry } from '../data/types'

const BASE = '/api/sync'
const RECORD_STORES: SyncedStore[] = ['projects', 'entries', 'samples', 'rules']
const PUSH_BATCH = 200
const PULL_PAGE = 400
const EDIT_DELAY_MS = 2500
const EVERY_MS = 60_000

export type SyncState = 'off' | 'starting' | 'syncing' | 'synced' | 'waiting' | 'unreachable' | 'problem'

export interface SyncStatus {
  state: SyncState
  /** Local changes the laptop has not confirmed yet. */
  pending: number
  lastSyncedAt: string | null
  detail: string
}

interface Hooks {
  /** Lets in-flight store writes land in IndexedDB before anything is read for sending. */
  flush(): Promise<void>
  /** Re-reads the database onto the screen after records arrived from the laptop. */
  reload(): Promise<void>
}

let status: SyncStatus = { state: 'off', pending: 0, lastSyncedAt: null, detail: '' }
const listeners = new Set<() => void>()

function setStatus(patch: Partial<SyncStatus>): void {
  status = { ...status, ...patch }
  for (const listener of listeners) listener()
}

export function getSyncStatus(): SyncStatus {
  return status
}

export function subscribeSync(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The built app syncs. The dev server only does when started with VITE_SYNC=1 (and a test server). */
export function syncEnabled(): boolean {
  return import.meta.env.PROD || import.meta.env.VITE_SYNC === '1'
}

class SyncHttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

let requestCounter = 0

async function call(path: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<Response> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  // Every request has a unique address. The service worker from before sync existed caches any
  // GET it sees; until the new one takes over, a repeated address could replay a stale answer.
  requestCounter += 1
  const url = `${BASE}${path}${path.includes('?') ? '&' : '?'}r=${Date.now().toString(36)}${requestCounter.toString(36)}`
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new SyncHttpError(res.status, `The laptop answered ${res.status}${text ? `: ${text.slice(0, 160)}` : ''}`)
    }
    return res
  } finally {
    window.clearTimeout(timer)
  }
}

function postJson(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

/** Same content regardless of key order (records are rebuilt with spreads). */
function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(',')}}`
}

async function pushAssets(): Promise<void> {
  const items = (await listOutbox()).filter((item) => item.store === 'assets')
  if (!items.length) return
  const { missing } = (await (await call('/assets/missing', postJson({ hashes: items.map((i) => i.id) }))).json()) as {
    missing: string[]
  }
  const need = new Set(missing)
  const settled: OutboxItem[] = []
  for (const item of items) {
    if (need.has(item.id)) {
      const asset = await get<Asset>('assets', item.id)
      if (asset) {
        await call(
          `/asset/${item.id}`,
          {
            method: 'PUT',
            body: asset.blob,
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Asset-Mime': asset.mime,
              'X-Asset-Width': String(asset.width),
              'X-Asset-Height': String(asset.height),
              'X-Asset-Created': asset.createdAt,
            },
          },
          120_000,
        )
      }
    }
    settled.push(item)
  }
  await settleOutbox(settled)
}

interface PushResult {
  collection: SyncedStore
  id: string | null
  status: 'accepted' | 'adjusted' | 'kept' | 'unchanged' | 'rejected'
  record?: { id: string }
}

/**
 * Sends changed records, projects first. When the laptop keeps its own newer version, or fixes a
 * number, its answer carries that version and this device takes it at once (unless the record was
 * edited yet again meanwhile, in which case the next run sends that edit).
 */
async function pushRecords(): Promise<{ refused: number; changed: boolean }> {
  const order = (item: OutboxItem) => RECORD_STORES.indexOf(item.store)
  const items = (await listOutbox()).filter((item) => item.store !== 'assets').sort((a, b) => order(a) - order(b))
  let refused = 0
  let changed = false
  for (let start = 0; start < items.length; start += PUSH_BATCH) {
    const batch = items.slice(start, start + PUSH_BATCH)
    const records: { collection: SyncedStore; record: unknown }[] = []
    for (const item of batch) {
      const record = await get(item.store as StoreName, item.id)
      if (record) records.push({ collection: item.store, record })
    }
    let results: PushResult[] = []
    if (records.length) {
      results = ((await (await call('/push', postJson({ records }), 60_000)).json()) as { results: PushResult[] }).results
      refused += results.filter((result) => result.status === 'rejected').length
    }
    // Every answered record is settled; retrying a refused one would not help.
    await settleOutbox(batch)
    const waiting = new Set((await listOutbox()).map((item) => item.key))
    for (const result of results) {
      if ((result.status !== 'kept' && result.status !== 'adjusted') || !result.record) continue
      if (waiting.has(`${result.collection}:${result.record.id}`)) continue
      await put(result.collection as StoreName, result.record)
      changed = true
    }
  }
  return { refused, changed }
}

/** Applies everything newer than our cursor. Returns whether anything on this device changed. */
async function pull(): Promise<boolean> {
  let since = await metaGet<number>('sync.cursor', 0)
  let changed = false
  for (;;) {
    const page = (await (await call(`/pull?since=${since}&limit=${PULL_PAGE}`, {}, 30_000)).json()) as {
      items: { collection: SyncedStore; seq: number; record: { id: string } }[]
      lastSeq: number
      more: boolean
    }
    const waiting = new Set((await listOutbox()).map((item) => item.key))
    for (const item of page.items) {
      if (!RECORD_STORES.includes(item.collection)) continue
      // A local edit is waiting to go up: it is newer than anything we saw, so keep it for now.
      if (waiting.has(`${item.collection}:${item.record.id}`)) continue
      const local = await get(item.collection as StoreName, item.record.id)
      if (local && stable(local) === stable(item.record)) continue
      await put(item.collection as StoreName, item.record)
      changed = true
    }
    since = page.lastSeq
    await metaSet('sync.cursor', since)
    if (!page.more) break
  }
  return changed
}

async function downloadAsset(hash: string): Promise<boolean> {
  try {
    const res = await call(`/asset/${hash}`, {}, 120_000)
    const mime = res.headers.get('X-Asset-Mime') || 'image/png'
    const blob = new Blob([await res.arrayBuffer()], { type: mime })
    if ((await hashBlob(blob)) !== hash) return false
    await saveSyncedAsset({
      hash,
      mime,
      bytes: blob.size,
      width: Number(res.headers.get('X-Asset-Width')) || 0,
      height: Number(res.headers.get('X-Asset-Height')) || 0,
      blob,
      createdAt: res.headers.get('X-Asset-Created') || new Date().toISOString(),
    })
    return true
  } catch {
    return false
  }
}

/** Any symbol whose picture is not on this device yet gets it now. Retries on later runs. */
async function fetchMissingAssets(): Promise<boolean> {
  const have = new Set((await getAllKeys('assets')).map(String))
  const want = new Set<string>()
  for (const entry of await getAll<Entry>('entries')) {
    const visual = entry.visual
    if ((visual.kind === 'image' || visual.kind === 'stroke') && !have.has(visual.assetId)) want.add(visual.assetId)
  }
  let got = false
  for (const hash of want) if (await downloadAsset(hash)) got = true
  return got
}

async function runOnce(hooks: Hooks): Promise<void> {
  // Only show "Syncing…" for runs long enough to notice; a quick run stays visually calm.
  const busyTimer = window.setTimeout(() => setStatus({ state: 'syncing' }), 700)
  try {
    try {
      await hooks.flush()
    } catch {
      /* the store reports its own write problems */
    }

    let hello: { storeId: string; lastSeq: number }
    try {
      hello = (await (await call('/hello', {}, 6000)).json()) as { storeId: string; lastSeq: number }
    } catch {
      const pending = await outboxCount()
      setStatus({
        state: navigator.onLine === false ? 'waiting' : 'unreachable',
        pending,
        detail: navigator.onLine === false ? 'No connection.' : "Can't reach the laptop.",
      })
      scheduleRetry()
      return
    }

    try {
      const known = await metaGet<string>('sync.storeId', '')
      if (known !== hello.storeId) {
        // First contact with this laptop store (or a fresh one): send everything this device has.
        await enqueueEverything()
        await metaSet('sync.cursor', 0)
        await metaSet('sync.storeId', hello.storeId)
      }
      await pushAssets()
      const pushed = await pushRecords()
      const refused = pushed.refused
      let changed = (await pull()) || pushed.changed
      if (await fetchMissingAssets()) changed = true
      if (changed) await hooks.reload()
      const pending = await outboxCount()
      failures = 0
      window.clearTimeout(retryTimer)
      setStatus({
        state: refused ? 'problem' : pending ? 'waiting' : 'synced',
        pending,
        lastSyncedAt: new Date().toISOString(),
        detail: refused ? `${refused} change${refused === 1 ? '' : 's'} the laptop could not accept` : '',
      })
    } catch (error) {
      const pending = await outboxCount().catch(() => status.pending)
      setStatus({ state: 'unreachable', pending, detail: (error as Error).message })
      scheduleRetry()
    }
  } finally {
    window.clearTimeout(busyTimer)
  }
}

let hooks: Hooks | null = null
let running: Promise<void> | null = null
let again = false

/**
 * A failed attempt is retried soon (5 s, 10 s, 20 s, 40 s, then every minute) instead of waiting
 * for the regular minute: a phone that just reconnected should go green quickly.
 */
let retryTimer: number | undefined
let failures = 0
function scheduleRetry(): void {
  window.clearTimeout(retryTimer)
  if (!hooks || document.visibilityState !== 'visible') return
  failures += 1
  const delay = Math.min(EVERY_MS, 5000 * 2 ** (failures - 1))
  retryTimer = window.setTimeout(() => void syncNow(), delay)
}

/** Runs a sync now, or once more after the one in progress. */
export function syncNow(): Promise<void> {
  if (!hooks) return Promise.resolve()
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        if (hooks) await runOnce(hooks)
      } while (again && hooks)
    } finally {
      running = null
    }
  })()
  return running
}

/** Starts syncing. Returns a function that stops it. */
export function startSync(next: Hooks): () => void {
  if (!syncEnabled()) {
    setStatus({ state: 'off' })
    return () => undefined
  }
  hooks = next
  setStatus({ state: 'starting' })

  let editTimer: number | undefined
  const onLocalChange = () => {
    void outboxCount().then((pending) => setStatus({ pending }))
    window.clearTimeout(editTimer)
    editTimer = window.setTimeout(() => void syncNow(), EDIT_DELAY_MS)
  }
  // The network reports "online" a moment before it can carry traffic; give it a breath.
  const onOnline = () => {
    window.clearTimeout(retryTimer)
    retryTimer = window.setTimeout(() => void syncNow(), 1500)
  }
  const onVisibility = () => {
    // Back in front: catch up. Going to the background: send what we have while we still can.
    void syncNow()
  }
  const timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void syncNow()
  }, EVERY_MS)

  localChanges.addEventListener('change', onLocalChange)
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisibility)
  void syncNow()

  return () => {
    hooks = null
    window.clearTimeout(editTimer)
    window.clearTimeout(retryTimer)
    failures = 0
    window.clearInterval(timer)
    localChanges.removeEventListener('change', onLocalChange)
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
