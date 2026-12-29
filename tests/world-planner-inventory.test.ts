import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import island from '../examples/habitat/island-beacon.world.json'
import { AssetHub, localStore, type AssetStoreProvider } from '../src/assets-hub/store'
import { simreadyStore } from '../src/assets-hub/simready'
import { assembleAssets } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { findAssets, assembleCandidate } from '../src/world-planner/inventory'
import { publicHub } from '../tools/world-compiler'
import { syntheticGlb } from './simready-fixture'

const uri = 'asset://nvidia-simready/appliance_kettle_electric_a01@1'
const bytes = syntheticGlb()
const cached = {
  bytes: new Uint8Array(bytes),
  sha256: createHash('sha256').update(bytes).digest('hex'),
  size: [0.2, 0.3, 0.4] as [number, number, number],
}
const ir = parseWorldIR({
  ...island,
  laws: [],
  objects: [{ kind: 'asset', asset: 'asset://forma/focus-dial@1', id: 'focus', position: [-0.5, 0] }],
})
const storage = () => {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v)
    },
    removeItem: (k: string) => {
      data.delete(k)
    },
    clear: () => data.clear(),
  } satisfies Storage
}
function replace(name: string, value: unknown) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  return () =>
    old ? Object.defineProperty(globalThis, name, old) : Reflect.deleteProperty(globalThis, name)
}

test('cached SimReady search and placement preserve the current world and reject id conflicts', async () => {
  let network = 0
  const restore = [
    replace('location', { protocol: 'file:' }),
    replace('fetch', () => {
      network++
      throw Error('network')
    }),
  ]
  try {
    const store: AssetStoreProvider = { ...simreadyStore(), readSimready: async () => cached }
    const hub = new AssetHub([store])
    const [candidate] = await findAssets('电水壶', hub)
    assert.equal(candidate.uri, uri)
    assert.equal(candidate.source, 'simready')
    assert.match(candidate.title, /电水壶/)
    const spec = (await assembleAssets(ir, publicHub)).spec
    const before = structuredClone(spec)
    const result = await assembleCandidate(spec, ir, candidate, 'kettle', hub)
    assert.deepEqual(spec, before)
    assert.deepEqual(result.widgets?.slice(0, -1), before.widgets)
    assert.deepEqual(result.meta, before.meta)
    assert.deepEqual(result.character, before.character)
    assert.deepEqual(result.tasks, before.tasks)
    assert.equal(result.widgets?.at(-1)?.id, 'kettle')
    assert.equal(result.widgets?.at(-1)?.asset, uri)
    assert.deepEqual(result.widgets?.at(-1)?.size, cached.size)
    await assert.rejects(assembleCandidate(spec, ir, candidate, 'focus', hub), /已存在/)
    assert.equal(network, 0)
  } finally {
    restore.reverse().forEach((f) => f())
  }
})

test('personal library is preferred and uncached or corrupt SimReady entries are excluded', async () => {
  const db = storage()
  const local = localStore(() => db)
  const entry = await publicHub.fetch('asset://forma/focus-dial@1')
  await local.register({
    ...entry,
    uri: 'asset://local/focus@1',
    title: { zh: '电水壶样品', en: 'kettle' },
  })
  const empty = new AssetHub([local, { ...simreadyStore(), readSimready: async () => undefined }])
  const candidates = await findAssets('电水壶', empty)
  assert.deepEqual(
    candidates.map((c) => c.source),
    ['local'],
  )
  const current = (await assembleAssets(ir, publicHub)).spec
  const placed = await assembleCandidate(current, ir, candidates[0], 'saved', empty)
  assert.equal(placed.widgets?.at(-1)?.asset, 'asset://local/focus@1')
  assert.deepEqual(placed.widgets?.slice(0, -1), current.widgets)
  const corrupt = new AssetHub([
    { ...simreadyStore(), readSimready: async () => ({ ...cached, bytes: new Uint8Array([1]) }) },
  ])
  await assert.rejects(findAssets('电水壶', corrupt), /校验回执/)
})

test('portable embedded models and public descriptors need no HTTP', async () => {
  const focus = await publicHub.fetch('asset://forma/focus-dial@1')
  const forge = await publicHub.resolve('asset://forma/beacon-lamp@1')
  const files = { [uri + '#' + cached.sha256]: bytes.toString('base64') }
  const nodes: Record<string, { textContent: string }> = {
    'forma-world-resources': { textContent: JSON.stringify(files) },
    'forma-asset-catalog': { textContent: JSON.stringify([focus, forge]) },
  }
  let network = 0
  const restore = [
    replace('location', { protocol: 'file:' }),
    replace('document', { getElementById: (id: string) => nodes[id] ?? null }),
    replace('fetch', () => {
      network++
      throw Error('network')
    }),
  ]
  try {
    const hub = new AssetHub([simreadyStore()])
    assert.equal((await findAssets('电水壶', hub))[0]?.uri, uri)
    assert.equal((await findAssets('专注', hub))[0]?.uri, focus.uri)
    assert.deepEqual(await findAssets('预算航标灯', hub), [])
    assert.equal(network, 0)
  } finally {
    restore.reverse().forEach((f) => f())
  }
})

test('broad searches are bounded without pretending one checked result is unique', async () => {
  let reads = 0
  const hub = new AssetHub([
    {
      ...simreadyStore(),
      readSimready: async () => {
        reads++
        return undefined
      },
    },
  ])
  await assert.rejects(findAssets('a', hub), /匹配范围过宽/)
  assert.equal(reads, 8)
})

test('portable resource sandbox excludes uncaptured local models', async () => {
  const resources = { textContent: '{}' }
  const restore = [
    replace('location', { protocol: 'file:' }),
    replace('document', {
      getElementById: (id: string) => (id === 'forma-world-resources' ? resources : null),
    }),
  ]
  try {
    const hub = new AssetHub([{ ...simreadyStore(), readSimready: async () => cached }])
    assert.deepEqual(await findAssets('电水壶', hub), [])
  } finally {
    restore.reverse().forEach((f) => f())
  }
})

test('a broken provider cannot turn an incomplete search into a unique successful match', async () => {
  const original = publicHub.stores[0]
  const hub = new AssetHub([
    original,
    {
      ...localStore(() => storage()),
      async search() {
        throw Error('personal catalog unreadable')
      },
    },
  ])
  await assert.rejects(findAssets('专注表盘', hub), /personal catalog unreadable/)
})
