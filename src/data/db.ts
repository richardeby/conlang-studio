import type { ID } from './types'

export const DB_NAME = 'conlang-studio'
/** v2 adds the sync outbox. Upgrading only adds a store: nothing existing is touched. */
export const DB_VERSION = 2

export type StoreName = 'projects' | 'entries' | 'samples' | 'rules' | 'assets' | 'meta' | 'outbox'

/** The stores the laptop keeps a master copy of. */
export type SyncedStore = 'projects' | 'entries' | 'samples' | 'rules' | 'assets'

/**
 * One pending change for the laptop. `stamp` changes on every local write, so a sync only clears
 * the entry if nothing was edited again while it was in flight.
 */
export interface OutboxItem {
  key: string
  store: SyncedStore
  id: string
  stamp: string
}

let dbPromise: Promise<IDBDatabase> | null = null

export function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains('projects')) {
          db.createObjectStore('projects', { keyPath: 'id' })
        }
        for (const name of ['entries', 'samples', 'rules'] as const) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: 'id' }).createIndex('projectId', 'projectId')
          }
        }
        if (!db.objectStoreNames.contains('assets')) {
          db.createObjectStore('assets', { keyPath: 'hash' })
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' })
        }
        if (!db.objectStoreNames.contains('outbox')) {
          db.createObjectStore('outbox', { keyPath: 'key' })
        }
      }
      request.onsuccess = () => {
        const db = request.result
        // Another tab opening a newer version: step aside so its upgrade can run.
        db.onversionchange = () => db.close()
        resolve(db)
      }
      request.onerror = () => reject(request.error ?? new Error('Could not open database'))
    })
  }
  return dbPromise
}

function asPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Request failed'))
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'))
  })
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDb()
  return asPromise(db.transaction(store, 'readonly').objectStore(store).getAll() as IDBRequest<T[]>)
}

export async function getAllKeys(store: StoreName): Promise<IDBValidKey[]> {
  const db = await openDb()
  return asPromise(db.transaction(store, 'readonly').objectStore(store).getAllKeys())
}

export async function get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDb()
  return asPromise(db.transaction(store, 'readonly').objectStore(store).get(key) as IDBRequest<T | undefined>)
}

/** Untracked write: used for records that came from the laptop, and for the meta store. */
export async function put<T>(store: StoreName, value: T): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).put(value as unknown as object)
  return done(tx)
}

export async function putMany<T>(store: StoreName, values: T[]): Promise<void> {
  if (!values.length) return
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  const os = tx.objectStore(store)
  for (const value of values) os.put(value as object)
  return done(tx)
}

/** Fired after every local change the laptop should hear about. The sync engine listens. */
export const localChanges = new EventTarget()

let stampCounter = 0
function newStamp(): string {
  stampCounter += 1
  return `${Date.now().toString(36)}.${stampCounter.toString(36)}.${Math.random().toString(36).slice(2, 8)}`
}

function syncKeyOf(store: SyncedStore, value: object): string {
  return store === 'assets' ? (value as { hash: string }).hash : (value as { id: string }).id
}

/**
 * A local edit: the record and its outbox note are written in one transaction, so an edit can
 * never be saved without the laptop hearing about it, or the other way round.
 */
export async function putTracked<T extends object>(store: SyncedStore, values: T[]): Promise<void> {
  if (!values.length) return
  const db = await openDb()
  const tx = db.transaction([store, 'outbox'], 'readwrite')
  const records = tx.objectStore(store)
  const outbox = tx.objectStore('outbox')
  for (const value of values) {
    records.put(value)
    const id = syncKeyOf(store, value)
    outbox.put({ key: `${store}:${id}`, store, id, stamp: newStamp() } satisfies OutboxItem)
  }
  await done(tx)
  localChanges.dispatchEvent(new Event('change'))
}

export async function listOutbox(): Promise<OutboxItem[]> {
  return getAll<OutboxItem>('outbox')
}

export async function outboxCount(): Promise<number> {
  const db = await openDb()
  return asPromise(db.transaction('outbox', 'readonly').objectStore('outbox').count())
}

/** Clears outbox entries the laptop has settled, unless they were edited again meanwhile. */
export async function settleOutbox(items: OutboxItem[]): Promise<void> {
  if (!items.length) return
  const db = await openDb()
  const tx = db.transaction('outbox', 'readwrite')
  const outbox = tx.objectStore('outbox')
  for (const item of items) {
    const request = outbox.get(item.key)
    request.onsuccess = () => {
      const current = request.result as OutboxItem | undefined
      if (current && current.stamp === item.stamp) outbox.delete(item.key)
    }
  }
  await done(tx)
}

/** First contact with a laptop store: queue everything this device has. */
export async function enqueueEverything(): Promise<number> {
  const db = await openDb()
  const stores: SyncedStore[] = ['projects', 'entries', 'samples', 'rules', 'assets']
  let count = 0
  for (const store of stores) {
    const keys = await getAllKeys(store)
    if (!keys.length) continue
    const tx = db.transaction('outbox', 'readwrite')
    const outbox = tx.objectStore('outbox')
    for (const key of keys) {
      const id = String(key)
      outbox.put({ key: `${store}:${id}`, store, id, stamp: newStamp() } satisfies OutboxItem)
      count += 1
    }
    await done(tx)
  }
  return count
}

export async function remove(store: StoreName, key: IDBValidKey): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  tx.objectStore(store).delete(key)
  return done(tx)
}

export async function getAllByProject<T>(store: StoreName, projectId: ID): Promise<T[]> {
  const db = await openDb()
  const index = db.transaction(store, 'readonly').objectStore(store).index('projectId')
  return asPromise(index.getAll(projectId) as IDBRequest<T[]>)
}

export async function removeByProject(store: StoreName, projectId: ID): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(store, 'readwrite')
  const index = tx.objectStore(store).index('projectId')
  const cursorRequest = index.openKeyCursor(IDBKeyRange.only(projectId))
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result
    if (!cursor) return
    tx.objectStore(store).delete(cursor.primaryKey)
    cursor.continue()
  }
  return done(tx)
}

interface MetaRecord {
  key: string
  value: unknown
}

export async function metaGet<T>(key: string, fallback: T): Promise<T> {
  const record = await get<MetaRecord>('meta', key)
  return record === undefined ? fallback : (record.value as T)
}

export async function metaSet(key: string, value: unknown): Promise<void> {
  await put<MetaRecord>('meta', { key, value })
}

/**
 * Deletes the whole database: the public copy's "Delete my data". This tab's connection is closed first; another
 * open tab closes its own when asked (onversionchange). If one still holds on after a few seconds, the delete is
 * refused with a message rather than left hanging.
 */
export async function deleteDatabase(): Promise<void> {
  if (dbPromise) {
    try {
      ;(await dbPromise).close()
    } catch {
      /* it never opened */
    }
    dbPromise = null
  }
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME)
    let timer: number | undefined
    request.onsuccess = () => {
      window.clearTimeout(timer)
      resolve()
    }
    request.onerror = () => {
      window.clearTimeout(timer)
      reject(request.error ?? new Error('Could not delete the saved data.'))
    }
    request.onblocked = () => {
      timer = window.setTimeout(
        () => reject(new Error('Another ConLang Studio tab is still open. Close it, then try again.')),
        5000,
      )
    }
  })
}

/** Wipes every store. Used by the "reset" path and by verification tooling. */
export async function clearDatabase(): Promise<void> {
  const db = await openDb()
  const names = ['projects', 'entries', 'samples', 'rules', 'assets', 'meta', 'outbox'] as const
  const tx = db.transaction([...names], 'readwrite')
  for (const name of names) tx.objectStore(name).clear()
  return done(tx)
}
