import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { loadFurniture } from '../src/spatial/furniture-source'
import { sourceCoverage, sourcePriceFen } from '../src/spatial/source-coverage'
import { shopping, sunroom } from '../src/home/sunroom'
import { choices } from '../src/home/selection'
import { Workspace } from '../src/spatial/workspace'

const url = 'https://catalog.example.org/items'
const read = (itemListElement: unknown[], numberOfItems?: number) =>
  loadFurniture(
    {
      url,
      html:
        '<script type="application/ld+json">' +
        JSON.stringify({ '@type': 'ItemList', itemListElement, numberOfItems }) +
        '</script>',
    },
    new AbortController().signal,
    undefined,
    async () => {
      throw Error('No network in a paste')
    },
  )
const chair = (id: string) => ({
  '@type': 'Product',
  name: id + ' sofa',
  sku: id,
  url: url + '/' + id,
  offers: { '@type': 'Offer', price: '2758.09', priceCurrency: 'CNY' },
  width: { value: 174, unitCode: 'CMT' },
  depth: { value: 86, unitCode: 'CMT' },
  height: { value: 72, unitCode: 'CMT' },
})
test('losing a dimension, currency, page endpoint or hidden height never manufactures a full, priced catalogue', async () => {
  const items = [
    chair('gold'),
    { ...chair('elm'), depth: undefined },
    { ...chair('rose'), offers: { '@type': 'Offer', price: '900' } },
    { ...chair('ash'), height: undefined },
  ]
  const data = await read(items)
  assert.equal(data.stats.requests, 0)
  const audit = sourceCoverage(data)
  assert.equal(audit.coverage, 'unknown')
  assert.equal(audit.paginationVerified, false)
  assert.equal(audit.found, 4)
  assert.equal(audit.dimensions, 3)
  assert.equal(audit.inferredHeights, 1)
  assert.equal(audit.unpriced, 1)
  assert.equal(audit.measuredAndPriced, 2)
  for (const [n, label] of [
    [4, 'count-matched'],
    [3, 'inconsistent'],
    [10, 'partial'],
  ] as const) {
    const caseAudit = sourceCoverage(await read(items, n))
    assert.equal(caseAudit.coverage, label)
    assert.equal(caseAudit.paginationVerified, false)
  }
  const w = new Workspace(shopping(sunroom, choices(data.items)))
  const status = new Map(w.options().map((x) => [x.key, x.status]))
  assert.equal(status.get(data.items[1].id), 'unmeasured')
  assert.equal(status.get(data.items[2].id), 'unpriced')
  w.apply({ op: 'trial', key: data.items[2].id })
  const before = w.save()
  assert.throws(() => w.apply({ op: 'basket', id: w.state.layout.focus!, include: true }), /人民币价格/)
  assert.deepEqual(w.save(), before)
  const repaired = structuredClone(data)
  repaired.items[1].depth = 0.84
  assert.equal(sourceCoverage(repaired).measuredAndPriced, 3)
  assert.equal(data.items[1].depth, undefined)
})
test('a malformed price is never rounded to a free product, or converted to another currency', () => {
  for (const value of [0, 0.001, 0.005, 12.002, NaN, Infinity, -1, 1e10])
    assert.equal(sourcePriceFen({ price: value, currency: 'CNY' }), undefined)
  for (const currency of ['USD', undefined, 'JPY'])
    assert.equal(sourcePriceFen({ price: 203.14, currency }), undefined)
  for (const n of [1, 123, 1999999, 2000000, 2000001, 100000000000])
    assert.equal(sourcePriceFen({ price: n / 100, currency: 'CNY' }), n)
  assert.throws(() => sourceCoverage({ items: [], total: -1, failed: 0, skipped: 0 }))
})
