import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { imageBlob } from './analysis'
import { analysePixels, extraction, requestVision } from './index'

const valid = {
  title: '账单',
  unit: '¥',
  budget: 100,
  ledger: [{ name: '午餐', amount: 12, category: '餐饮', included: true }],
  tasks: [],
  atmosphere: '明亮',
}
const image = 'data:image/png;base64,YQ=='
test('pixel statistics reflect real colour and exclude transparent pixels', () => {
  const r = analysePixels(new Uint8ClampedArray([240, 100, 30, 255, 240, 100, 30, 255, 0, 0, 0, 0]))
  assert.equal(r.temperature, '暖色')
  assert.deepEqual(r.distribution, [0, 100, 0])
  assert.equal(r.color, '#f07010')
  assert.throws(() => analysePixels(new Uint8ClampedArray([0, 0, 0, 0])))
})
test('local file signatures work without MIME metadata and override misleading names', async () => {
  const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])])
  assert.equal((await imageBlob(png)).type, 'image/png')
  assert.equal((await imageBlob(new Blob(['RIFF0000WEBP'], { type: 'image/jpeg' }))).type, 'image/webp')
  await assert.rejects(imageBlob(new Blob(['<svg/>'], { type: 'image/png' })), /PNG/)
})
test('a cool dark composition and a warm photo select distinct environments and optics', () => {
  const dark = analysePixels(new Uint8ClampedArray([30, 40, 60, 255]))
  const warm = analysePixels(new Uint8ClampedArray([230, 192, 150, 255]))
  assert.deepEqual([dark.world, dark.lens], ['night-atelier', 'cinema'])
  assert.deepEqual([warm.world, warm.lens], ['jiangnan-study', 'handheld-real'])
})
test('strict extraction rejects extra fields, empty structures and overflows', () => {
  assert.throws(() => extraction.parse({ ...valid, unknown: true }))
  assert.throws(() => extraction.parse({ ...valid, ledger: [] }))
  assert.throws(() => extraction.parse({ ...valid, budget: Infinity }))
  assert.throws(() =>
    extraction.parse({ ...valid, ledger: [{ ...valid.ledger[0], amount: 10000000 }] }),
  )
})
test('OpenAI-compatible HTTP path, malformed replies, limits, timeout, and offline', async () => {
  let mode = 'ok',
    hits = 0,
    body: any
  const server = createServer(async (req, res) => {
    hits++
    let text = ''
    for await (const chunk of req) text += chunk
    body = JSON.parse(text)
    assert.equal(req.url, '/v1/chat/completions')
    if (mode === 'timeout') {
      setTimeout(() => res.end('{}'), 500)
      return
    }
    if (mode === 'http') {
      res.statusCode = 503
      res.end('no')
      return
    }
    if (mode === 'huge') {
      res.end('x'.repeat(1_000_001))
      return
    }
    if (mode === 'bad-envelope') {
      res.end('{')
      return
    }
    if (mode === 'bad-content') {
      res.end(JSON.stringify({ choices: [{ message: { content: '{' } }] }))
      return
    }
    const data = mode === 'bad-range' ? { ...valid, budget: 10000000 } : valid
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(data) } }] }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  const settings = {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    model: 'vision',
    apiKey: '',
    timeoutMs: 3000,
  }
  const call = (offline = false) =>
    requestVision(settings, image, new AbortController().signal, offline)
  try {
    assert.deepEqual(await call(), valid)
    assert.equal(body.messages[1].content[1].image_url.url, image)
    for (mode of ['bad-envelope', 'bad-content', 'bad-range', 'huge', 'http'])
      await assert.rejects(call(), mode)
    mode = 'timeout'
    settings.timeoutMs = 100
    await assert.rejects(call(), mode)
    settings.timeoutMs = 3000
    const n = hits
    await assert.rejects(call(true), /离线/)
    assert.equal(hits, n)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
  }
  await assert.rejects(call())
})

test('real host routes screenshot, previews an inert declaration and preserves actor', async () => {
  const { plugins } = await import('../../src/plugins/catalog')
  const { default: plugin } = await import('./index')
  const { findImporter, prepareImport } = await import('../../src/plugins/import')
  const { parseHabitat, readHabitat } = await import('../../src/composer/habitat')
  const { openHabitat, previewHabitat } = await import('../../src/composer/habitat-session')
  const { default: personal } = await import('../../examples/habitat/personal-study.json')
  const installed = !plugins.importers.get('screenshot')
  if (installed) assert.equal(plugins.install(plugin), true)
  try {
    assert.equal(findImporter({ text: '', name: 'image.webp' }), 'screenshot')
    const base = parseHabitat({ ...personal, character: { ...personal.character, actor: 'lin' } })
    const session = openHabitat(base).session,
      before = session.save()
    const draft = { data: valid, skin: 'modern-studio', camera: 'clean' }
    const spec = prepareImport(readHabitat(session.current), 'screenshot', draft)
    assert.equal(spec.character.actor, 'lin')
    assert.equal(spec.ledger[0].name, '午餐')
    previewHabitat(session, session.begin(), spec)
    assert.deepEqual(session.save(), before)
    assert.throws(() =>
      prepareImport(readHabitat(session.current), 'screenshot', { ...draft, skin: 'missing-world' }),
    )
  } finally {
    if (installed) plugins.uninstall(plugin.id)
  }
})
