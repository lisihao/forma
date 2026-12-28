import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { CompanionLibrary, libraryDatabase } from '../src/habitat/companion-library'
import { CompanionStore } from '../src/habitat/companion-store'
import type { LocalActor, RemoteActor } from '../src/habitat/splat-package'

function model(text: string): LocalActor {
  return {
    id: 'splat-gnm',
    file: new File([text], 'same.spz'),
    resource: '/test.spz',
    splat: { count: 3 },
    sizeDelta: 0,
  }
}

test('library serializes rapid import, reselection, capability and pedestal updates before reopening', async () => {
  const factory = new IDBFactory()
  const connect = async () => new CompanionStore('multi', factory)
  const lib = new CompanionLibrary()
  await lib.open(connect)
  const a = model('one'),
    b = model('two')
  lib.add(a)
  lib.add(b)
  lib.select(a)
  lib.update(a, { pedestal: false })
  lib.update(a, { grip: true })
  const key = lib.key(a)!
  assert.equal((await lib.read(key)).info.grip, true)
  assert.equal(lib.state, 'ready')
  const next = new CompanionLibrary()
  await next.open(connect)
  assert.equal(next.items.size, 2)
  assert.equal(next.selected, key)
  const item = await next.read(key)
  assert.equal(item.info.pedestal, false)
  assert.equal(await item.file!.text(), 'one')
  await next.remove(lib.key(b)!)
  assert.equal(next.selected, key)
  await next.remove(key)
  assert.equal(next.selected, undefined)
  await assert.rejects(next.read(key), /已删除/)
  assert.deepEqual(await (await connect()).load(), { items: [] })
})

test('an inaccessible database retains independent in-session imports and reports the fallback', async () => {
  const lib = new CompanionLibrary()
  await lib.open(async () => new CompanionStore('denied', null))
  assert.equal(lib.state, 'memory')
  assert.match(lib.warning, /仅本次会话/)
  const a = model('first'),
    b = model('second')
  lib.add(a)
  lib.add(b)
  lib.select(a)
  assert.equal(await (await lib.read(lib.selected!)).file!.text(), 'first')
  await lib.remove(lib.key(b)!)
  assert.equal(lib.items.size, 1)
  lib.select()
  assert.equal(lib.selected, undefined)
})

test('quota failures do not lose a valid session model or publish a dangling key', async () => {
  const lib = new CompanionLibrary()
  const store = new CompanionStore('full', new IDBFactory())
  store.save = async () => {
    throw new DOMException('full', 'QuotaExceededError')
  }
  await lib.open(async () => store)
  const source = model('large')
  lib.add(source)
  const loaded = await lib.read(lib.key(source)!)
  assert.equal(await loaded.file!.text(), 'large')
  assert.equal(lib.state, 'memory')
  assert.match(lib.warning, /空间不足.*仅本次会话/)
  assert.deepEqual(await store.load(), { items: [] })
  await lib.remove(lib.key(source)!)
  assert.equal(lib.warning, '')
  assert.equal(lib.state, 'ready')
})

test('reconnecting a remote file preserves one entry, never its bytes, fallbacks or auxiliary origin', async () => {
  const lib = new CompanionLibrary()
  await lib.open(async () => new CompanionStore('links', new IDBFactory()))
  const asset: RemoteActor = {
    id: 'splat-gnm',
    file: new File(['data'], 'one.spz'),
    splat: { count: 10 },
    sizeDelta: 0,
    remote: {
      url: 'https://host.example/one.spz',
      rigUrl: 'https://host.example/one.splat-rig.json',
      via: ['https://cdn.example'],
    },
  }
  lib.add(asset)
  lib.update(asset, { pedestal: false })
  const key = lib.key(asset)!
  lib.add({ ...asset })
  const loaded = await lib.read(key)
  assert.equal(lib.items.size, 1)
  assert.equal(lib.selected, key)
  assert.equal(loaded.info.pedestal, false)
  assert.equal(loaded.file, undefined)
  assert.equal(loaded.rig, undefined)
  assert.deepEqual(loaded.info.remote, { url: asset.remote.url, rigUrl: asset.remote.rigUrl })
})

test('replacing an offline file with the same world and different original assets isolates selection', async () => {
  assert.equal(await libraryDatabase(), 'forma-companions-v1')
  const file = '/same.html'
  const world = '{"same":"world"}'
  const a = model('first')
  const one = await libraryDatabase(world, a, file)
  assert.equal(await libraryDatabase(world, model('first'), file), one)
  assert.notEqual(await libraryDatabase(world, model('other'), file), one)
  assert.notEqual(await libraryDatabase(world, a, '/copy.html'), one)
  assert.notEqual(await libraryDatabase('{}', a, file), one)
  const local = { ...a, id: 'vrm', splat: undefined }
  assert.notEqual(
    await libraryDatabase(world, local, file),
    await libraryDatabase(world, { ...local, file: new File(['other'], 'same.vrm') }, file),
  )
  const rig = {
    format: 'forma.splat-companion.v1' as const,
    count: 3,
    attribution: { author: 'test', license: 'MITNC-1.0' },
    bones: [],
  }
  assert.notEqual(await libraryDatabase(world, { ...a, splat: { count: 3, rig } }, file), one)
  const remote = (name: string) =>
    libraryDatabase(
      world,
      { id: 'splat-gnm', sizeDelta: 0, remote: { url: 'https://example.org/' + name + '.spz' } },
      file,
    )
  assert.notEqual(await remote('first'), await remote('other'))
})
