import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IDBFactory, IDBVersionChangeEvent } from 'fake-indexeddb'
import { CompanionStore, type CompanionRecord } from '../src/habitat/companion-store'

const record = (key: string, text: string, format: 'spz' | 'vrm' = 'spz'): CompanionRecord => ({
  info: {
    key,
    actor: format === 'spz' ? 'splat-gnm' : 'vrm',
    name: '同名伴侣.' + format,
    format,
    bytes: new Blob([text]).size,
    ...(format === 'spz' ? { points: 12, grip: true } : {}),
  },
  file: new Blob([text], { type: 'application/octet-stream' }),
  ...(format === 'spz' ? { rig: { format: 'test-rig', bones: ['head'] } } : {}),
})

async function request<T>(result: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    result.onsuccess = () => resolve(result.result)
    result.onerror = () => reject(result.error)
  })
}

test('separate binary storage supports multiple same-name models, selection and reload', async () => {
  const indexedDB = new IDBFactory()
  const store = new CompanionStore('test-models', indexedDB)
  const a = record('a', 'first-spz'),
    b = record('b', 'second-spz'),
    c = record('c', 'vrm-data', 'vrm')
  await store.save(a)
  await store.save(b)
  await store.save(c)
  const next = new CompanionStore('test-models', indexedDB)
  assert.deepEqual(await next.load(), { items: [a.info, b.info, c.info], selected: 'c' })
  assert.equal(await (await next.read('a'))?.file?.text(), 'first-spz')
  assert.deepEqual((await next.read('a'))?.rig, a.rig)
  assert.equal(await (await next.read('c'))?.file?.text(), 'vrm-data')
  assert.deepEqual(await next.read('missing'), undefined)
  await next.select('a')
  assert.equal((await new CompanionStore('test-models', indexedDB).load()).selected, 'a')
  await next.remove('b')
  assert.equal((await next.load()).selected, 'a')
  await next.remove('a')
  assert.deepEqual(await next.load(), { items: [c.info] })
  await next.select('c')
  await next.select()
  assert.equal((await next.load()).selected, undefined)
  await assert.rejects(next.select('missing'), /不存在/)
  assert.equal((await next.load()).selected, undefined)
})

test('remote metadata never persists downloaded bytes, rig data, redirects or credentials', async () => {
  const indexedDB = new IDBFactory()
  const store = new CompanionStore('test-remote', indexedDB)
  const remote: CompanionRecord = {
    info: {
      key: 'remote',
      actor: 'splat-gnm',
      name: '公开环结',
      format: 'spz',
      bytes: 5,
      points: 12,
      grip: false,
      remote: {
        url: 'https://example.org/A.spz',
        rigUrl: 'https://example.org/A.splat-rig.json',
        via: ['https://cdn.example.org'],
        token: 'DO-NOT-STORE',
      } as never,
    },
    file: new Blob(['MODEL-SECRET']),
    rig: { author: 'RIG-SECRET' },
  }
  await store.save(remote)
  const snapshot = await store.load()
  assert.deepEqual(snapshot.items[0].remote, {
    url: 'https://example.org/A.spz',
    rigUrl: 'https://example.org/A.splat-rig.json',
  })
  assert.equal(snapshot.selected, 'remote')
  assert.deepEqual(await store.read('remote'), { info: snapshot.items[0] })
  const db = await request(indexedDB.open('test-remote', 1))
  const tx = db.transaction(['info', 'body'], 'readonly')
  const rawInfo = await request(tx.objectStore('info').get('remote'))
  const rawBody = await request(tx.objectStore('body').get('remote'))
  assert.equal(rawBody, undefined)
  assert.doesNotMatch(JSON.stringify(rawInfo), /DO-NOT-STORE|RIG-SECRET|MODEL-SECRET|cdn\.example/)
  db.close()
})

test('uncloneable payload aborts every write and does not change selection', async () => {
  const factory = new IDBFactory()
  const store = new CompanionStore('test-atomic', factory)
  const a = record('a', 'first'),
    b = record('b', 'second')
  await store.save(a)
  b.rig = { cannotClone: () => 1 }
  await assert.rejects(store.save(b))
  assert.deepEqual(await store.load(), { items: [a.info], selected: 'a' })
  assert.equal(await store.read('b'), undefined)
})

test('updates are narrow, atomic, and deleting the active entry clears selection', async () => {
  const factory = new IDBFactory()
  const store = new CompanionStore('test-update', factory)
  const a = record('a', 'first')
  await store.save(a)
  await store.update('a', { grip: false, pedestal: true, name: 'not accepted' } as never)
  assert.deepEqual((await store.read('a'))?.info, { ...a.info, grip: false, pedestal: true })
  await assert.rejects(store.update('missing', { pedestal: false }), /不存在/)
  await assert.rejects(store.update('a', { pedestal: 'yes' } as never), /无效/)
  assert.equal((await store.load()).selected, 'a')
  await store.remove('a')
  assert.deepEqual(await store.load(), { items: [] })
})

test('rejects unavailable IndexedDB and invalid records without disturbing existing data', async () => {
  await assert.rejects(new CompanionStore('unavailable', null).load(), /IndexedDB/)
  const factory = new IDBFactory()
  const store = new CompanionStore('test-invalid', factory)
  const valid = record('a', 'model')
  await store.save(valid)
  for (const bad of [
    { ...valid, info: { ...valid.info, key: '' } },
    { ...valid, info: { ...valid.info, format: 'glb' } },
    { ...valid, info: { ...valid.info, bytes: 99 } },
    { ...valid, info: { ...valid.info, points: 1_000_001 } },
    { ...valid, info: { ...valid.info, remote: { url: 'https://user:pass@example.org/a.spz' } } },
    { ...valid, info: { ...valid.info, remote: { url: 'https://example.org/a.spz?token=private' } } },
    {
      ...valid,
      info: { ...valid.info, remote: { url: 'https://example.org/a.spz', rigUrl: 'file:///a.json' } },
    },
    { ...valid, info: { ...valid.info, remote: { url: 'https://example.org/a.vrm' } } },
  ])
    await assert.rejects(store.save(bad as CompanionRecord))
  assert.deepEqual(await store.load(), { items: [valid.info], selected: 'a' })
  assert.equal(await (await store.read('a'))?.file?.text(), 'model')
})

test('preserves the underlying access error and closes a late success after a blocked open', async () => {
  const cause = new DOMException('storage quota reached', 'QuotaExceededError')
  const denied = {
    open: () => {
      throw cause
    },
  } as unknown as IDBFactory
  await assert.rejects(new CompanionStore('denied', denied).load(), (error) => error === cause)

  let closed = 0
  const pending: Partial<IDBOpenDBRequest> = {}
  const blocked = {
    open() {
      queueMicrotask(() =>
        pending.onblocked?.call(pending as IDBOpenDBRequest, new IDBVersionChangeEvent('blocked')),
      )
      return pending
    },
  } as unknown as IDBFactory
  await assert.rejects(new CompanionStore('blocked', blocked).load(), /阻塞/)
  Object.assign(pending, { result: { close: () => closed++ } })
  pending.onsuccess?.call(pending as IDBOpenDBRequest, new Event('success'))
  assert.equal(closed, 1)
})
