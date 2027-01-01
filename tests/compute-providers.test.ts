import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ComputeCenter, fingerprint } from '../tools/compute/center'
import { endpoint } from '../tools/compute/transport'
import { projection, readyRoute, fresh, canUse, uses } from '../src/compute/contract'
import { KeyStore } from '../tools/compute/keychain'
import { invokeAgy, parseAgyModels, parseAgyReply } from '../tools/compute/agy'
import { availability } from '../src/compute/availability'
import { validateModel } from '../src/compute/models'

test('local model routing, one-use per-payload grants, usage and immediate revocation', async () => {
  const secret = 'test-' + crypto.randomUUID()
  const store = await mkdtemp(join(tmpdir(), 'forma-center-'))
  const server = createServer((request, response) => {
    if (request.headers.authorization !== 'Bearer ' + secret) {
      response.writeHead(403)
      response.end()
      return
    }
    response.setHeader('Content-Type', 'application/json')
    response.end(
      JSON.stringify(
        request.url === '/v1/models'
          ? { data: [{ id: 'fixture' }] }
          : {
              choices: [{ message: { content: '{"answer":"ok"}' } }],
              usage: { prompt_tokens: 15, completion_tokens: 2 },
            },
      ),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const c = new ComputeCenter(store)
  const signal = new AbortController().signal
  try {
    const model = {
      base: 'http://127.0.0.1:' + address.port + '/v1',
      model: 'fixture',
      enabled: true,
      budget: 4096,
    }
    const selected = await c.model('local', model, secret, c.state().revision, signal)
    const s = c.route({ planning: 'local', design: 'local', vision: 'local' }, selected.revision)
    assert.equal(readyRoute(s, 'design'), 'local')
    assert.equal(availability()?.routes.vision, 'local')
    assert.equal(JSON.stringify(s).includes(secret), false)
    assert.ok(!JSON.stringify(projection(s)).includes('127.0.0.1'))
    const a = { description: '两侧开窗', shape: { width: 30, height: 45 } }
    const hash = fingerprint(a)
    const t = c.approve('design', hash, s.revision)
    c.consume('design', t.ticket, { shape: { height: 45, width: 30 }, description: a.description })
    assert.throws(() => c.consume('design', t.ticket, a))
    const t2 = c.approve('design', hash, s.revision)
    assert.throws(() => c.consume('design', t2.ticket, { ...a, description: '不同要求' }))
    const reply = await c.infer(
      'design',
      { instruction: 'synthetic', prompt: 'synthetic', schema: {} },
      signal,
    )
    assert.deepEqual(reply.data, { answer: 'ok' })
    assert.equal(c.state().usage[0].tokens?.input, 15)
    const file = join(store, 'profile-v1.json')
    assert.equal((await stat(file)).mode & 0o777, 0o600)
    assert.ok(!(await readFile(file, 'utf8')).includes(secret))
    const pending = c.approve('vision', hash, s.revision)
    const disabled = await c.model('local', { ...model, enabled: false }, undefined, s.revision, signal)
    assert.ok(!disabled.checks.local.hasKey)
    assert.throws(() => readyRoute(disabled, 'planning'))
    assert.throws(() => c.consume('vision', pending.ticket, a))
    assert.equal(availability()?.models.length, 0)
    assert.equal(c.clear().usage.length, 0)
  } finally {
    c.close()
    server.close()
    await rm(store, { recursive: true, force: true })
  }
})
test('no credentials in endpoints, no arbitrary HTTP remotes, no damaged GLB', async () => {
  assert.throws(() => endpoint('https://user:secret@example.org/'))
  assert.throws(() => endpoint('http://example.org'))
  assert.throws(() => endpoint('https://example.org/path?token=abc'))
  assert.throws(() => endpoint('https://169.254.169.254'))
  assert.throws(() => endpoint('https://example.org', true))
  await assert.rejects(
    validateModel(new Uint8Array(80), { sha256: 'a'.repeat(64), bytes: 80, source: 'invalid' }),
    /校验/,
  )
})

test('cloud key restored at restart only for the verified endpoint, removed on disable and clear', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-keys-'))
  const profile = join(dir, 'profile-v1.json')
  const config = fresh()
  const { agy: _, ...legacy } = config.models
  await writeFile(profile, JSON.stringify({ ...config, models: legacy }), { mode: 0o600 })
  const key = 'temporary-key-' + crypto.randomUUID()
  const server = createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer ' + key) {
      res.writeHead(403)
      res.end()
      return
    }
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify(
        req.url === '/v1/models'
          ? { data: [{ id: 'example' }] }
          : { choices: [{ message: { content: '{"ready":true}' } }] },
      ),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const entry = {
    ...config.models.openai,
    base: 'http://127.0.0.1:' + addr.port + '/v1',
    model: 'example',
    enabled: true,
  }
  const signal = new AbortController().signal
  const vault = new KeyStore(dir)
  let c = new ComputeCenter(dir)
  try {
    assert.equal(c.state().models.agy.enabled, false)
    const loaded = await c.model('openai', entry, key, c.state().revision, signal)
    c.route({ planning: 'openai', vision: 'openai', design: 'openai' }, loaded.revision)
    assert.ok(!(await readFile(profile, 'utf8')).includes(key))
    c.close()
    c = new ComputeCenter(dir)
    const persisted = process.platform === 'darwin' && !process.env.CI && !process.env.GITHUB_ACTIONS
    assert.equal(c.state().checks.openai.hasKey, persisted)
    assert.equal(c.state().checks.openai.ready, persisted)
    assert.ok(!JSON.stringify(c.state()).includes(key))
    assert.ok(!vault.restore('openai', { ...entry, base: entry.base + '/different' }))
    if (persisted) {
      assert.equal(readyRoute(c.state(), 'design'), 'openai')
      // Start a different process with no live keys. The only credential source is the login Keychain.
      const { stdout: restored } = await promisify(execFile)(
        process.execPath,
        [
          '--import',
          'tsx',
          '--input-type=module',
          '-e',
          [
            "import {ComputeCenter} from './tools/compute/center.ts'",
            'const c=new ComputeCenter(process.argv[1])',
            "const r=await c.infer('design',{instruction:'probe',prompt:'synthetic',schema:{}},new AbortController().signal)",
            'console.log(JSON.stringify([c.state().checks.openai.hasKey,r.data.ready]))',
          ].join('\n'),
          dir,
        ],
        { encoding: 'utf8' },
      )
      assert.deepEqual(JSON.parse(restored), [true, true])
    } else assert.throws(() => readyRoute(c.state(), 'design'))
    await c.model('openai', { ...entry, enabled: false }, undefined, c.state().revision, signal)
    assert.ok(!vault.restore('openai', entry))
    await c.model('openai', entry, key, c.state().revision, signal)
    c.clear()
    assert.ok(!vault.restore('openai', entry))
    assert.ok(!new ComputeCenter(dir).state().checks.openai.hasKey)
  } finally {
    c.close()
    server.close()
    vault.remove('openai')
    await rm(dir, { recursive: true, force: true })
  }
})
test('agy discovery, schema replies, dry-run text + image and cancellation use an isolated executable', async () => {
  assert.ok(uses.every((use) => canUse('agy', use)))
  assert.deepEqual(parseAgyModels('Fetching available models...\nalpha-1\tAlpha 1\nbad name\tbad\n'), [
    { id: 'alpha-1', title: 'Alpha 1' },
  ])
  assert.throws(() => parseAgyReply('{"status":"ERROR","response":"{}"}'))
  const dir = await mkdtemp(join(tmpdir(), 'forma-cli-test-'))
  const exe = join(dir, 'fake-agy')
  try {
    await writeFile(
      exe,
      [
        '#!/usr/bin/env node',
        "const fs=require('node:fs'),a=process.argv.slice(2)",
        "const assert=require('node:assert/strict')",
        "assert.ok(a.includes('-p')&&a.includes('--disable-slash-commands')&&a.includes('--sandbox')&&a.includes('--no-server'))",
        "assert.equal(a[a.indexOf('--output-format')+1],'json')",
        "assert.equal(JSON.parse(fs.readFileSync(a[a.indexOf('--json-schema')+1])).type,'object')",
        "assert.ok(!a.join(' ').includes('synthetic-prompt')&&!process.env.FORMA_COMPUTE_HOME&&!process.env.OPENAI_API_KEY)",
        "const request=JSON.parse(fs.readFileSync('request.json'))",
        "assert.equal(request.prompt,'synthetic-prompt')",
        "const image=fs.existsSync('reference.png')",
        "if(image){assert.equal(a[a.indexOf('--model')+1],'alpha-1');assert.ok(a.join(' ').includes('@reference.png'));assert.equal(fs.readFileSync('reference.png')[0],137)}else assert.ok(!a.includes('--model'))",
        "console.log(JSON.stringify({status:'SUCCESS',structured_output:{image,cwd:process.cwd()},usage:{input_tokens:12,output_tokens:5,cache_read_tokens:3}}))",
      ].join('\n'),
      { mode: 0o700 },
    )
    const req = { prompt: 'synthetic-prompt', instruction: 'test', schema: { type: 'object' } }
    for (const image of [false, true]) {
      const reply = await invokeAgy(
        exe,
        image ? 'alpha-1' : '',
        { ...req, ...(image ? { image: { mime: 'image/png' as const, base64: 'iVBORw0KGgo=' } } : {}) },
        new AbortController().signal,
      )
      const data = reply.data as { image: boolean; cwd: string }
      assert.equal(data.image, image)
      assert.deepEqual(reply.usage, { input: 12, output: 5, cached: 3 })
      await assert.rejects(stat(data.cwd), { code: 'ENOENT' })
    }
    await assert.rejects(invokeAgy(exe, '', req, AbortSignal.abort()), { name: 'AbortError' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
