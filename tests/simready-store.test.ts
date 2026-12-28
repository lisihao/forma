import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import {
  AssetHub,
  assetPackage,
  githubStore,
  previewImage,
  simreadyStore,
} from '../src/assets-hub/store'
import { withSimreadyMetadata } from '../src/assets-hub/simready'

const id = 'appliance_kettle_electric_a01'
const uri = 'asset://nvidia-simready/' + id + '@1'
const root = 'sm_appliance_kettle_electric_a01_01.usda'
const roots = { format_version: '1.0', entries: ['simready_usd/' + root] }
const body = JSON.stringify(roots)
const pack = {
  format_version: '1.0',
  package_id: 'simready.hf.nvidia.simready-assets.' + id + '.2026.12.10_230347485661',
  license: 'CC-BY-4.0',
  metadata: [
    {
      name: 'com.nvidia.simready.root_usds.json',
      hash: { sha256: createHash('sha256').update(body).digest('hex') },
    },
  ],
}

test('the registered provider searches bilingual metadata and pages without contacting HF', async () => {
  assert.equal(new AssetHub().provider(uri).id, 'nvidia-simready')
  const store = simreadyStore(async () => assert.fail('unexpected fetch'))
  const hub = new AssetHub([store])
  const [kettle] = await hub.search('电水壶')
  assert.equal(kettle.uri, uri)
  assert.equal(kettle.license, 'CC-BY-4.0')
  assert.equal(kettle.attribution, 'NVIDIA SimReady Assets (CC BY 4.0)')
  assert.equal(kettle.widget, undefined)
  assert.deepEqual(await hub.resolve(uri), kettle)
  assert.equal((await store.search('KETTLE electric'))[0].uri, uri)
  assert.equal((await store.search('厨房用品 electric kettle'))[0].uri, uri)
  assert.equal(await store.resolve(uri.replace('@1', '@2')), undefined)
  assert.equal(await store.resolve(uri.replace('nvidia-simready', 'forma')), undefined)
  await assert.rejects(store.fetch('asset://nvidia-simready/unknown@1'), /未收录/)
  await assert.rejects(hub.fetch(uri, AbortSignal.abort()), { name: 'AbortError' })
  const { total, entries } = store.page('', { limit: 1000 })
  assert.equal(entries.length, 100)
  assert.equal(
    store.categories().reduce((sum, g) => sum + g.count, 0),
    total,
  )
  assert.deepEqual(store.page('', { offset: 24, limit: 3 }).entries, entries.slice(24, 27))
  assert.equal(store.page('电水壶', { category: 'food' }).total, 0)
  assert.equal(store.page('电水壶', { category: 'kitchen' }).total, 1)
  assert.throws(() => store.page('', { offset: -1 }))
  kettle.tags.push('mutation')
  assert.equal((await hub.resolve(uri))?.tags.includes('mutation'), false)
})

test('fetch reads only the two metadata documents and resolves a real .usda.png path', async () => {
  const requests: string[] = []
  const hub = new AssetHub([
    simreadyStore(async (url, init) => {
      requests.push(String(url))
      assert.equal(init?.credentials, 'omit')
      return new Response(String(url).endsWith('packaging.json') ? JSON.stringify(pack) : body)
    }),
  ])
  const found = await hub.fetch(uri)
  const base = 'https://huggingface.co/datasets/nvidia/simready-assets/resolve/main/' + id + '/'
  assert.deepEqual(requests, [
    base + 'com.nvidia.simready.packaging.json',
    base + '.metadata/com.nvidia.simready.root_usds.json',
  ])
  assert.equal(found.simready?.rootUsd, roots.entries[0])
  assert.equal(found.simready?.packageId, pack.package_id)
  assert.equal(previewImage(found), base + 'simready_usd/.thumbs/256x256/' + root + '.png')
  assert.equal(assetPackage.parse({ version: 'forma.asset.v1', entry: found }).entry.uri, uri)
  assert.throws(() =>
    assetPackage.parse({
      version: 'forma.asset.v1',
      entry: {
        ...found,
        simready: { ...found.simready, thumbnailUrl: 'https://example.org/preview.png' },
      },
    }),
  )
  assert.throws(() => withSimreadyMetadata(found, { ...pack, license: 'unknown' }, roots))
  assert.throws(() => withSimreadyMetadata(found, { ...pack, package_id: 'wrong' }, roots))
  assert.throws(() => withSimreadyMetadata(found, pack, { entries: ['simready_usd/../outside.usda'] }))
  const bad = simreadyStore(
    async (url) =>
      new Response(String(url).endsWith('packaging.json') ? JSON.stringify(pack) : body + ' '),
  )
  await assert.rejects(bad.fetch(uri), /校验失败/)
  await assert.rejects(
    simreadyStore(async () => new Response('', { status: 404 })).fetch(uri),
    /HTTP 404/,
  )
})

for (const mode of ['file:', 'portable']) {
  test(
    mode + ' can search and resolve, but neither fetch nor preview may use the network',
    async (t) => {
      let requests = 0
      for (const [key, value] of Object.entries({
        location: { protocol: mode === 'file:' ? 'file:' : 'https:', href: 'https://example.org/' },
        document: {
          getElementById: (id: string) => (mode === 'portable' && id === 'portable' ? {} : null),
        },
        fetch: async () => {
          requests++
          throw Error('unexpected fetch')
        },
      })) {
        const original = Object.getOwnPropertyDescriptor(globalThis, key)
        Object.defineProperty(globalThis, key, { configurable: true, value })
        t.after(() => {
          if (original) Object.defineProperty(globalThis, key, original)
          else Reflect.deleteProperty(globalThis, key)
        })
      }
      const store = simreadyStore()
      const hub = new AssetHub([store, githubStore()])
      const [entry] = await hub.search('电水壶', store)
      assert.equal(entry.uri, uri)
      assert.equal((await hub.resolve(uri))?.uri, uri)
      assert.equal(previewImage(withSimreadyMetadata(entry, pack, roots)), undefined)
      await assert.rejects(hub.fetch(uri), /离线/)
      await assert.rejects(hub.fetch('asset://forma/beacon-lamp@1'), /离线/)
      assert.equal(requests, 0)
    },
  )
}
