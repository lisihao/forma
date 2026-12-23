import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import { readFurniture } from '../src/spatial/furniture-page'
import { loadFurniture } from '../src/spatial/furniture-source'
import { roomSource } from '../tools/room-source.mjs'

const base = 'https://catalog.example.org/products/catalog'
const signal = () => new AbortController().signal

test('offline catalog preserves cents, metres, missing values and does not fetch', async () => {
  const html = await readFile('examples/products.html', 'utf8')
  const result = await loadFurniture({ url: base, html }, signal(), undefined, async () => {
    throw Error('unexpected fetch')
  })
  assert.equal(result.items.length, 3)
  assert.equal(result.total, 3)
  assert.equal(result.stats.requests, 0)
  const [willow, cedar, maple] = result.items
  assert.equal(willow.price, 1299.05)
  assert.equal(willow.currency, 'CNY')
  assert.equal(willow.width, 2.1)
  assert.equal(cedar.height, undefined)
  assert.equal(maple.width, undefined)
  assert.equal(maple.price, undefined)
})

test('preserves variants with same URL and treats unknown currency honestly', async () => {
  const html = `<script type="application/ld+json">${JSON.stringify([
    { '@type': 'Product', name: 'Sofa red', url: base, sku: 'red', offers: { price: '19.99' } },
    {
      '@type': 'Product',
      name: 'Sofa blue',
      url: base,
      sku: 'blue',
      offers: { price: '29.99', priceCurrency: 'USD' },
    },
  ])}</script>`
  const result = await loadFurniture({ url: base, html }, signal())
  assert.equal(result.items.length, 2)
  assert.notEqual(result.items[0].id, result.items[1].id)
  assert.equal(result.items[0].currency, undefined)
  assert.equal(result.items[1].currency, 'USD')
})

test('rejects unsupported pages, malformed JSON and no product execution', async () => {
  await assert.rejects(
    loadFurniture({ url: base, html: '<script>throw Error("executed")</script>' }, signal()),
    /不受支持/,
  )
  assert.equal(
    readFurniture('<script type="application/ld+json">{broken</script>', base).items.length,
    0,
  )
})

test('reports detail failures without retries and retains recognized card', async () => {
  let calls = 0
  const html = `<script type="application/ld+json">{"@type":"Product","name":"Oak sofa","url":"https://catalog.example.org/products/oak"}</script>`
  const result = await loadFurniture({ url: base }, signal(), undefined, async () => {
    if (++calls === 1) return { url: base, html }
    throw Error('offline')
  })
  assert.equal(calls, 2)
  assert.equal(result.failed, 1)
  assert.equal(result.items.length, 1)
  assert.equal(result.errors?.[0].message, 'offline')
})

test('local endpoint enforces same origin, allowed hosts and malformed input', async () => {
  const server = http.createServer((req, res) => {
    void roomSource(req, res, () => {
      res.statusCode = 404
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    const post = (body: string, suppliedOrigin = origin) =>
      fetch(`${origin}/api/home/read`, {
        method: 'POST',
        headers: { origin: suppliedOrigin, 'content-type': 'application/json' },
        body,
      })
    assert.equal((await post('{}', 'https://evil.example')).status, 403)
    assert.equal((await post('{')).status, 400)
    for (const url of [
      'https://www.ikea.cn.evil.example/cn/zh/p/x/',
      'https://www.ikea.cn/cn/zh/account/',
      'http://ikea.cn/cn/zh/p/x/',
      'https://ikea.cn/cn/zh/p/x/?token=a',
    ])
      assert.equal((await post(JSON.stringify({ url }))).status, 400)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
