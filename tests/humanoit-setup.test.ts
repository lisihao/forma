import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, access, rm, symlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const script = resolve('tools/humanoit/setup-private.mjs')
const { setup, humanoitPreviewMiddleware } = await import(pathToFileURL(script).href)
const log = () => {}
test('noninteractive mode and flags cannot consent to a real download', async () => {
  const run = spawnSync(process.execPath, [script, '--home', join(tmpdir(), 'gnm-no-download')], {
    input: '',
    encoding: 'utf8',
  })
  assert.notEqual(run.status, 0)
  assert.match(run.stdout, /unrealengine.com/)
  assert.match(run.stdout, /humanoit.dev\/licenses/)
  assert.match(run.stderr, /未获得明确同意/)
  const yes = spawnSync(process.execPath, [script, '--yes'], { encoding: 'utf8' })
  assert.notEqual(yes.status, 0)
})
test('private preview files use the upstream v1 index layout, consent precedes even fetching the manifest', async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), 'forma-synthetic-preview-'))
  const home = join(tmp, 'preview')
  const names = [
    'model.json',
    'calibration.bin',
    'body.student',
    'face.student',
    'skinning.student',
    'pose.student',
    'detail.student',
    'lining.bin',
    'foot.gz',
    'makeup-tint.gz',
  ]
  const bodies = new Map<string, Buffer>()
  const files: Record<string, { sha256: string; bytes: number }> = {}
  for (const name of names) {
    const data = Buffer.from('synthetic test, no model data: ' + name)
    const digest = createHash('sha256').update(data).digest('hex')
    files[name] = { sha256: digest, bytes: data.length }
    bodies.set('/' + digest, data)
  }
  let corrupt = true
  const requests: string[] = []
  const site = createServer((req, res) => {
    const path = req.url!
    requests.push(path)
    if (path === '/manifest.json') return res.end(JSON.stringify({ version: 1, files }))
    const body = Buffer.from(bodies.get(path)!)
    if (corrupt && path === '/' + files['foot.gz'].sha256) body[0] ^= 1
    res.end(body)
  })
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  t.after(async () => {
    site.close()
    await rm(tmp, { recursive: true, force: true })
  })
  const addr = site.address()
  assert.ok(addr && typeof addr === 'object')
  const fixtureOrigin = 'http://127.0.0.1:' + addr.port
  const input = { home, log, fixtureOrigin, ask: async () => 'test-fixture-only' }
  await assert.rejects(setup({ ...input, ask: async () => '' }), /未获得明确同意/)
  await assert.rejects(setup({ ...input, home: resolve('.local/not-a-preview') }), /Git/)
  await symlink(process.cwd(), join(tmp, 'project'))
  await assert.rejects(setup({ ...input, home: join(tmp, 'project', 'missing', 'further') }), /Git/)
  await mkdir(join(tmp, 'alias'))
  await symlink(process.cwd(), join(tmp, 'alias', 'PrivateAssets'))
  await assert.rejects(setup({ ...input, home: join(tmp, 'alias') }), /普通目录/)
  assert.equal(requests.length, 0)
  await assert.rejects(setup(input), /SHA-256/)
  await assert.rejects(access(join(home, 'PrivateAssets')))
  corrupt = false
  const result = await setup(input)
  assert.equal(result.verified, names.length)
  assert.equal(result.kept, 0)
  for (const name of names) {
    const model = names.indexOf(name) < 7
    const folder = join(home, 'PrivateAssets', model ? 'CharacterRuntime' : 'Materials')
    const table = JSON.parse(
      await readFile(join(folder, model ? 'sha256.json' : 'manifest.json'), 'utf8'),
    )
    assert.equal(table[name], files[name].sha256)
    assert.deepEqual(await readFile(join(folder, name)), bodies.get('/' + files[name].sha256))
  }
  const n = requests.length
  assert.equal((await setup(input)).kept, names.length)
  assert.deepEqual(requests.slice(n), ['/manifest.json'])
})

test('local preview endpoint rejects GET, a foreign page and absent consent without requesting any remote bytes', async (t) => {
  const handler = humanoitPreviewMiddleware()
  const web = createServer((req, res) => handler(req, res, () => res.end('other')))
  web.listen(0, '127.0.0.1')
  await once(web, 'listening')
  t.after(() => {
    web.close()
  })
  const addr = web.address()
  assert.ok(addr && typeof addr === 'object')
  const here = 'http://127.0.0.1:' + addr.port
  const url = here + '/api/humanoit/prepare-private'
  assert.equal((await fetch(url)).status, 403)
  for (const origin of [here, 'https://invalid.example']) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: '{}',
    })
    assert.equal(response.status, 403)
  }
})
