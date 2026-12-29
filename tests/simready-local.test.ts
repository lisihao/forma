import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, rm, symlink, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { simreadyStore, withSimreadyMetadata } from '../src/assets-hub/simready'
import { protectSimreadyCache, readSimreadyCache, simreadyLocal } from '../tools/simready-local.mjs'
import { resolveConfig, isFileServingAllowed } from 'vite'

import { syntheticGlb } from './simready-fixture'

test('serves only verified indexed cache on same-origin loopback and blocks unsafe paths', async () => {
  const temp = await mkdtemp(path.join(await realpath(tmpdir()), 'forma-simready-'))
  const cache = path.join(temp, 'simready-cache'),
    slug = 'appliance_kettle_electric_a01'
  const dir = path.join(cache, slug)
  await mkdir(dir, { recursive: true })
  const uri = `asset://nvidia-simready/${slug}@1`
  const indexed = await simreadyStore().resolve(uri)
  assert.ok(indexed?.simready)
  const packaging = {
    package_id: `simready.hf.nvidia.simready-assets.${indexed.simready.id}.test`,
    license: 'CC-BY-4.0',
    metadata: [{ name: 'bom', hash: { sha256: 'a'.repeat(64) } }],
  }
  const roots = { entries: ['simready_usd/model.usda'] }
  const entry = { ...withSimreadyMetadata(indexed, packaging, roots), size: [1, 2, 3] }
  const bytes = syntheticGlb(),
    hash = createHash('sha256').update(bytes).digest('hex')
  const metadata = {
    source: indexed.simready.pageUrl,
    packaging,
    roots: [{ path: roots.entries[0] }],
    files: 1,
    bytes: 10,
    verified: { files: 1, metadata: 1, bom: 1 },
    conversion: { status: 'converted', bytes: bytes.length, meshes: 1, sha256: hash },
  }
  await writeFile(path.join(dir, 'asset.json'), JSON.stringify({ version: 'forma.asset.v1', entry }))
  await writeFile(path.join(dir, 'metadata.json'), JSON.stringify(metadata))
  await writeFile(path.join(dir, 'model.glb'), bytes)
  const middleware = simreadyLocal({ cache })
  const guard = protectSimreadyCache({ root: temp, publicDir: temp, cache })
  const server = createServer((req, res) =>
    middleware(req, res, () =>
      guard(req, res, () => {
        res.statusCode = 599
        res.end()
      }),
    ),
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const port = address.port
  const get = (url: string, headers: Record<string, string> = {}, method = 'GET') =>
    new Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; body: Buffer }>(
      (resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path: url, method, headers }, (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () =>
            resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }),
          )
        })
        req.on('error', reject)
        req.end()
      },
    )
  const url = `/api/simready/${slug}/model.glb`
  try {
    const ok = await get(url, { origin: `http://127.0.0.1:${port}` })
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.body, bytes)
    assert.equal(ok.headers['x-forma-sha256'], hash)
    assert.equal(ok.headers['x-forma-size'], '[1,2,3]')
    assert.equal((await get(url, { origin: 'http://evil.example' })).status, 403)
    assert.equal((await get(url, { host: `evil.example:${port}` })).status, 403)
    assert.equal((await get(url, {}, 'POST')).status, 405)
    for (const bad of [
      '/api/simready/unknown/model.glb',
      '/api/simready/../model.glb',
      `/api/simready/%61${slug}/model.glb`,
      `${url}/extra`,
    ])
      assert.equal((await get(bad)).status, 404)
    for (const status of ['failed', 'unavailable']) {
      await writeFile(
        path.join(dir, 'metadata.json'),
        JSON.stringify({ ...metadata, conversion: { status } }),
      )
      assert.equal((await get(url)).status, 404)
    }
    await writeFile(path.join(dir, 'metadata.json'), JSON.stringify(metadata))
    const cached = await readSimreadyCache(slug, cache)
    assert.ok(cached)
    assert.equal(cached.sha256, hash)
    assert.deepEqual(cached.size, [1, 2, 3])
    assert.equal(await readSimreadyCache('../bad', cache), undefined)
    for (const invalid of [
      { ...metadata, source: 'https://example.invalid/' },
      { ...metadata, conversion: { ...metadata.conversion, status: 'unknown' } },
      { ...metadata, conversion: { ...metadata.conversion, bytes: bytes.length + 1 } },
    ]) {
      await writeFile(path.join(dir, 'metadata.json'), JSON.stringify(invalid))
      assert.equal((await get(url)).status, 422)
      await assert.rejects(readSimreadyCache(slug, cache))
    }
    await writeFile(
      path.join(dir, 'metadata.json'),
      JSON.stringify({ ...metadata, conversion: { ...metadata.conversion, sha256: '0'.repeat(64) } }),
    )
    assert.equal((await get(url)).status, 422)
    await writeFile(path.join(dir, 'metadata.json'), JSON.stringify(metadata))
    await rm(path.join(dir, 'model.glb'))
    await symlink(path.join(dir, 'asset.json'), path.join(dir, 'model.glb'))
    assert.equal((await get(url)).status, 422)
    await rm(path.join(dir, 'model.glb'))
    assert.equal((await get(url)).status, 404)
    await symlink(dir, path.join(temp, 'alias'))
    assert.equal((await get('/alias/asset.json')).status, 403)
    assert.equal((await get('/@fs/' + path.join(dir, 'asset.json'))).status, 403)
    const config = await resolveConfig({}, 'serve')
    assert.equal(
      isFileServingAllowed(config, '/@fs/' + path.resolve('.local/simready-cache/a/model.glb')),
      false,
    )
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())))
    await rm(temp, { recursive: true, force: true })
  }
})
