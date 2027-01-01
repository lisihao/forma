import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ComputeCenter, fingerprint } from '../tools/compute/center'
import { endpoint } from '../tools/compute/transport'
import { projection, readyRoute } from '../src/compute/contract'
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
