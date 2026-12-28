import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import {
  parseSimreadyIndex,
  SIMREADY_ATTRIBUTION,
  SIMREADY_LICENSE,
} from '../src/assets-hub/simready-index'
import { simreadyTree } from '../tools/simready-tree.mjs'
import { assetUri } from '../src/assets-hub/uri'

const bytes = readFileSync('public/assets/hub/simready-index.json')
const data = JSON.parse(bytes.toString())
test('complete compact inventory has safe unique identities and useful searches', () => {
  const rows = parseSimreadyIndex(data)
  assert.ok(rows.length >= 3285)
  assert.ok(bytes.length < 300_000)
  assert.ok(gzipSync(bytes, { level: 9 }).length < 60_000)
  assert.equal(data.license, SIMREADY_LICENSE)
  assert.equal(data.attribution, SIMREADY_ATTRIBUTION)
  assert.equal(new Set(rows.map((r) => r.slug)).size, rows.length)
  assert.ok(rows.every((r) => assetUri.safeParse(`asset://nvidia-simready/${r.slug}@1`).success))
  const kettle = rows.find((r) => r.id === 'appliance_kettle_electric_a01')!
  assert.equal(kettle.slug, 'appliance_kettle_electric_a01')
  assert.equal(kettle.category, 'kitchen')
  assert.ok(kettle.tags.includes('电水壶') && kettle.tags.includes('electric kettle'))
  assert.equal(
    kettle.pageUrl,
    'https://huggingface.co/datasets/nvidia/simready-assets/tree/main/appliance_kettle_electric_a01',
  )
  assert.equal(
    kettle.resolveBase,
    'https://huggingface.co/datasets/nvidia/simready-assets/resolve/main/appliance_kettle_electric_a01/',
  )
  assert.ok(rows.some((r) => r.id !== r.slug && r.pageUrl.endsWith(r.id)))
  assert.ok(rows.some((r) => r.tags.includes('椅子')))
  assert.ok(rows.some((r) => r.tags.includes('螺丝刀')))
  assert.ok(rows.some((r) => r.tags.includes('烤箱')))
  assert.ok(rows.some((r) => r.tags.includes('货架')))
  assert.notEqual(rows.find((r) => r.id === 'consumable_additive_dpf_cleaner_a01')!.category, 'food')
  assert.ok(
    rows.find((r) => r.id === 'misc_sticker_yellow_a01')!.title.zh.includes('misc sticker yellow a01'),
  )
  assert.ok(rows.filter((r) => r.category === 'other').length < 100)
})
test('rejects malformed, colliding and unsafe input without partial output', () => {
  const base = {
    version: 1,
    license: SIMREADY_LICENSE,
    attribution: SIMREADY_ATTRIBUTION,
    pageBase: 'https://huggingface.co/datasets/nvidia/simready-assets/tree/main/',
    resolveBase: 'https://huggingface.co/datasets/nvidia/simready-assets/resolve/main/',
    translations: {},
    categories: [['other', '其他']],
  }
  for (const assets of [
    [[0, '../bad']],
    [
      [0, 'A'],
      [0, 'a'],
    ],
    [[1, 'valid']],
    [
      [0, 'b'],
      [0, 'a'],
    ],
  ]) {
    assert.throws(() => parseSimreadyIndex({ ...base, assets }))
  }
  assert.throws(() => parseSimreadyIndex({ ...base, pageBase: 'https://example.com/', assets: [] }))
  assert.throws(() => parseSimreadyIndex(null))
  assert.throws(() => parseSimreadyIndex({ ...base, attribution: 'wrong', assets: [] }))
})

test('sync follows HF cursors only within the same listing, without fetching file content', async (t) => {
  const root = 'https://huggingface.co/api/datasets/nvidia/simready-assets/tree/main'
  const next = root + '?limit=1000&expand=false&recursive=false&cursor=more'
  const entries = Array.from({ length: 1000 }, (_, i) => ({ type: 'directory', path: 'prop_' + i }))
  const calls: string[] = []
  const fetcher = t.mock.method(globalThis, 'fetch', async (url: URL) => {
    calls.push(url.href)
    return url.href === next
      ? Response.json([{ type: 'file', path: 'README.md' }])
      : Response.json(entries, { headers: { link: '<' + next + '>; rel="next"' } })
  })
  const result = await simreadyTree()
  assert.equal(result.pages, 2)
  assert.equal(result.entries.length, 1001)
  assert.deepEqual(calls, [root + '?limit=1000', next])
  fetcher.mock.mockImplementation(async () =>
    Response.json(entries, {
      headers: {
        link: '<https://example.org/tree?limit=1000&cursor=next>; rel="next"',
      },
    }),
  )
  await assert.rejects(simreadyTree(), /Unsafe/)
  fetcher.mock.mockImplementation(async () =>
    Response.json([{ type: 'file', path: 'different/model.usd' }]),
  )
  await assert.rejects(simreadyTree('selected'), /Invalid/)
})
