import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import { simreadyStore } from '../src/assets-hub/simready'
import { AssetHub } from '../src/assets-hub/store'
import { assetLoader } from '../src/assets-hub/objects'
import {
  createWorldCompiler,
  publicHub,
  searchSimready,
  simreadyCatalogSummary,
} from '../tools/world-compiler'

const cli = (...args: string[]) =>
  execFileSync(process.execPath, ['tools/habitat.mjs', ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 30000,
  })

test('CLI searches the local catalog and Forma without dist or downloads', () => {
  const sample = simreadyStore().page('', { limit: 1 }).entries[0]
  assert.ok(sample?.simready)
  const result = JSON.parse(cli('assets', 'search', sample.title.en, '--source=nvidia-simready'))
  assert.ok(result.total > 0)
  assert.ok(result.entries.length <= 20)
  const found = result.entries.find((entry: typeof sample) => entry.uri === sample.uri)
  assert.equal(found.license, sample.license)
  assert.equal(found.simready.pageUrl, sample.simready.pageUrl)
  assert.equal(found.simready.category, sample.simready.category)
  const forma = JSON.parse(cli('assets', 'search', 'beacon-lamp'))
  assert.ok(forma.entries.some((entry: { uri: string }) => entry.uri === 'asset://forma/beacon-lamp@1'))
  assert.throws(() => cli('assets', 'search', 'chair', '--source=unknown'))
})

test('CLI forwards fetch failures without downloading', () => {
  const result = spawnSync(process.execPath, ['tools/habitat.mjs', 'assets', 'fetch', '../bad'], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 30000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /无效 SimReady 资产标识/)
})

test('compiler exposes bounded metadata and guides users when a local GLB is missing', async () => {
  const page = searchSimready('', { limit: 500 })
  assert.ok(page.total >= page.entries.length)
  assert.ok(page.entries.length <= 50)
  const summary = simreadyCatalogSummary()
  assert.match(summary, /assets search/)
  assert.ok(summary.includes(String(page.total)) && summary.length < 1000)
  const sample = page.entries[0]
  assert.equal(publicHub.provider(sample.uri).id, 'nvidia-simready')
  const empty = new AssetHub([{ ...simreadyStore(), readSimready: async () => undefined }])
  await assert.rejects(assetLoader(empty)(sample.uri), /assets fetch/)
})

test('world generation receives only a compact SimReady summary', async () => {
  let prompt = ''
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    prompt = JSON.parse(body).messages[1].content
    res.writeHead(500).end('fixture failure')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    await assert.rejects(
      createWorldCompiler().generate({
        provider: 'openai-compat',
        settings: {
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          model: 'fixture',
          apiKey: 'local-only',
        },
        prompt: '测试',
      }),
    )
    assert.match(prompt, /NVIDIA SimReady/)
    assert.match(prompt, /assets search/)
    assert.doesNotMatch(prompt, /asset:\/\/nvidia-simready\//)
    assert.ok(prompt.length < 100_000)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
