/**
 * Sync server rules, against a throwaway data folder.
 *   node --test tools/sync-server.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSyncHandler, openStore } from '../sync-server.mjs'

async function startServer(dir) {
  const store = await openStore(dir)
  const handle = createSyncHandler(store)
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (!(await handle(req, res, url))) {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}/api/sync`
  return { store, server, base, close: () => new Promise((resolve) => server.close(resolve)) }
}

const t = (seconds) => new Date(Date.UTC(2026, 10, 21, 12, 0, seconds)).toISOString()
const project = (over = {}) => ({
  id: 'prj_a', name: 'Documented Sample', kind: 'documented', seedDimensions: [], nextGlyphNumber: 1,
  nextSampleNumber: 1, createdAt: t(0), updatedAt: t(0), ...over,
})
const entry = (id, glyphNumber, over = {}) => ({
  id, projectId: 'prj_a', glyphNumber, visual: { kind: 'stroke', assetId: 'x'.repeat(64) },
  status: 'unknown', tags: [], revision: 1, createdAt: t(1), updatedAt: t(1), ...over,
})

async function push(base, records) {
  const res = await fetch(`${base}/push`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ records }),
  })
  assert.equal(res.status, 200)
  return (await res.json()).results
}
async function pull(base, since = 0) {
  return (await fetch(`${base}/pull?since=${since}`)).json()
}

test('sync server rules', async (suite) => {
  const dir = await mkdtemp(join(tmpdir(), 'conlang-sync-test-'))
  let srv = await startServer(dir)
  suite.after(async () => {
    await srv.close()
    await rm(dir, { recursive: true, force: true })
  })

  await suite.test('hello names the store and starts at zero', async () => {
    const hello = await (await fetch(`${srv.base}/hello`)).json()
    assert.equal(hello.app, 'conlang-sync')
    assert.match(hello.storeId, /^[0-9a-f-]{36}$/)
    assert.equal(hello.lastSeq, 0)
  })

  await suite.test('new records are accepted and come back in order, projects first', async () => {
    const results = await push(srv.base, [
      { collection: 'entries', record: entry('sym_1', 1) },
      { collection: 'projects', record: project({ nextGlyphNumber: 2 }) },
    ])
    assert.deepEqual(results.map((r) => r.status), ['accepted', 'accepted'])
    const page = await pull(srv.base, 0)
    assert.deepEqual(page.items.map((i) => i.collection), ['projects', 'entries'])
    assert.equal(page.more, false)
    assert.equal(page.lastSeq, page.items.at(-1).seq)
  })

  await suite.test('the same record again changes nothing', async () => {
    const before = (await pull(srv.base, 0)).lastSeq
    const [result] = await push(srv.base, [{ collection: 'entries', record: entry('sym_1', 1) }])
    assert.equal(result.status, 'unchanged')
    assert.equal((await pull(srv.base, 0)).lastSeq, before)
  })

  await suite.test('newest edit wins and the replaced version is kept in history', async () => {
    const [newer] = await push(srv.base, [
      { collection: 'entries', record: entry('sym_1', 1, { name: 'Laptop', updatedAt: t(30) }) },
    ])
    assert.equal(newer.status, 'accepted')
    const [older] = await push(srv.base, [
      { collection: 'entries', record: entry('sym_1', 1, { name: 'Phone', updatedAt: t(20) }) },
    ])
    assert.equal(older.status, 'kept')
    assert.equal(older.record.name, 'Laptop', 'the answer carries the version the laptop kept')
    const current = (await pull(srv.base, 0)).items.find((i) => i.record.id === 'sym_1').record
    assert.equal(current.name, 'Laptop')
    const history = await readdir(join(dir, 'history', 'entries', 'sym_1'))
    assert.ok(history.some((name) => name.includes('replaced')), 'replaced version kept')
    assert.ok(history.some((name) => name.includes('older-edit')), 'losing edit kept')
    const kept = await Promise.all(history.map((name) => readFile(join(dir, 'history', 'entries', 'sym_1', name), 'utf8')))
    assert.ok(kept.some((text) => JSON.parse(text).record.name === 'Phone'), 'the phone edit is on disk')
  })

  await suite.test('a new symbol whose number is taken gets the next free number', async () => {
    const [clash] = await push(srv.base, [{ collection: 'entries', record: entry('sym_2', 1, { createdAt: t(40), updatedAt: t(40) }) }])
    assert.equal(clash.status, 'adjusted')
    assert.equal(clash.record.glyphNumber, 2, 'the answer carries the fixed number')
    const items = (await pull(srv.base, 0)).items
    const numbers = items.filter((i) => i.collection === 'entries').map((i) => i.record.glyphNumber).sort()
    assert.deepEqual(numbers, [1, 2])
    const proj = items.find((i) => i.collection === 'projects').record
    assert.equal(proj.nextGlyphNumber, 3, 'counter moved past both')
    assert.equal(proj.updatedAt, t(0), 'a server fix never pretends to be an edit')
  })

  await suite.test('the laptop keeps a number it assigned, even if a stale device sends the old one', async () => {
    const [stale] = await push(srv.base, [{ collection: 'entries', record: entry('sym_2', 1, { name: 'Renamed', createdAt: t(40), updatedAt: t(50) }) }])
    assert.equal(stale.status, 'adjusted')
    const sym2 = (await pull(srv.base, 0)).items.find((i) => i.record.id === 'sym_2').record
    assert.equal(sym2.glyphNumber, 2)
    assert.equal(sym2.name, 'Renamed', 'the edit itself still lands')
  })

  await suite.test('project counters only go up', async () => {
    const [renamed] = await push(srv.base, [{ collection: 'projects', record: project({ name: 'Renamed', nextGlyphNumber: 1, updatedAt: t(60) }) }])
    assert.equal(renamed.status, 'adjusted')
    const proj = (await pull(srv.base, 0)).items.find((i) => i.collection === 'projects').record
    assert.equal(proj.name, 'Renamed')
    assert.equal(proj.nextGlyphNumber, 3)
  })

  await suite.test('sample numbers are settled the same way', async () => {
    const sample = (id, number, s) => ({ id, projectId: 'prj_a', number, tokens: [], createdAt: t(s), updatedAt: t(s) })
    const results = await push(srv.base, [
      { collection: 'samples', record: sample('smp_1', 1, 70) },
      { collection: 'samples', record: sample('smp_2', 1, 71) },
    ])
    assert.deepEqual(results.map((r) => r.status), ['accepted', 'adjusted'])
    const items = (await pull(srv.base, 0)).items
    assert.deepEqual(items.filter((i) => i.collection === 'samples').map((i) => i.record.number).sort(), [1, 2])
    assert.equal(items.find((i) => i.collection === 'projects').record.nextSampleNumber, 3)
  })

  await suite.test('a delete marker travels like any edit', async () => {
    const [gone] = await push(srv.base, [{ collection: 'entries', record: entry('sym_1', 1, { name: 'Laptop', deletedAt: t(80), updatedAt: t(80) }) }])
    assert.equal(gone.status, 'accepted')
    const page = await pull(srv.base, (await pull(srv.base, 0)).lastSeq - 1)
    assert.equal(page.items.at(-1).record.deletedAt, t(80))
  })

  await suite.test('bad records are refused one by one, without blocking good ones', async () => {
    const results = await push(srv.base, [
      { collection: 'nonsense', record: entry('sym_x', 9) },
      { collection: 'entries', record: entry('../../evil', 9) },
      { collection: 'entries', record: entry('sym_ok', 9, { updatedAt: 'yesterday' }) },
      { collection: 'rules', record: { id: 'rul_1', projectId: 'prj_a', title: 'Word order', examples: [], entryIds: [], applied: false, createdAt: t(90), updatedAt: t(90) } },
    ])
    assert.deepEqual(results.map((r) => r.status), ['rejected', 'rejected', 'rejected', 'accepted'])
    assert.ok(!existsSync(join(dir, 'evil.json')))
    const bad = await fetch(`${srv.base}/push`, { method: 'POST', body: '{nope' })
    assert.equal(bad.status, 400)
  })

  await suite.test('pictures: checked against their fingerprint, stored as .bin, served back', async () => {
    const bytes = Buffer.from('not really a png, but bytes are bytes')
    const hash = createHash('sha256').update(bytes).digest('hex')
    const missing = await (await fetch(`${srv.base}/assets/missing`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: [hash, 'zz'] }),
    })).json()
    assert.deepEqual(missing.missing, [hash])

    const wrong = await fetch(`${srv.base}/asset/${'a'.repeat(64)}`, { method: 'PUT', body: bytes })
    assert.equal(wrong.status, 400)

    const ok = await fetch(`${srv.base}/asset/${hash}`, {
      method: 'PUT', body: bytes, headers: { 'X-Asset-Mime': 'image/png', 'X-Asset-Width': '512', 'X-Asset-Height': '512' },
    })
    assert.equal(ok.status, 200)
    assert.ok(existsSync(join(dir, 'assets', `${hash}.bin`)))
    const back = await fetch(`${srv.base}/asset/${hash}`)
    assert.equal(back.headers.get('x-asset-mime'), 'image/png')
    assert.equal(back.headers.get('x-asset-width'), '512')
    assert.deepEqual(Buffer.from(await back.arrayBuffer()), bytes)
    const again = await (await fetch(`${srv.base}/assets/missing`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes: [hash] }),
    })).json()
    assert.deepEqual(again.missing, [])
  })

  await suite.test('a restart keeps everything: same store, same position, same records', async () => {
    const before = await (await fetch(`${srv.base}/hello`)).json()
    const items = (await pull(srv.base, 0)).items.length
    await srv.close()
    srv = await startServer(dir)
    const after = await (await fetch(`${srv.base}/hello`)).json()
    assert.equal(after.storeId, before.storeId)
    assert.equal(after.lastSeq, before.lastSeq)
    assert.equal((await pull(srv.base, 0)).items.length, items)
    assert.deepEqual(srv.store.unreadable, [])
  })
})
