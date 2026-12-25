import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { openHabitat, previewLaw } from '../../src/composer/habitat-session'
import { plugins } from '../../src/plugins/catalog'
import { planWithModel } from '../../src/plugins/plan'
import type { FormaPlugin } from '../../src/plugins/types'

const prompt = '月结余超过3000时，窗外雨停天晴，院里柿子树多结一颗果子'
const slot = {
  metric: 'surplus',
  op: '>',
  threshold: 3000,
  weather: 'sunny',
  fruitDelta: 1,
  fog: false,
  blockNewTasks: false,
}
const fixture = () =>
  JSON.parse(
    readFileSync(new URL('../../examples/habitat/personal-study.json', import.meta.url), 'utf8'),
  )
const envelope = (value: unknown) =>
  JSON.stringify({
    choices: [{ message: { content: JSON.stringify(value) } }],
    usage: { prompt_tokens: 12, completion_tokens: 8 },
  })

test('HTTP plugin passes real registry, verified rule and hostile replies through the host', async () => {
  const requests: { url: string | undefined; authorization: string | undefined; body: unknown }[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({
      url: req.url,
      authorization: req.headers.authorization,
      body: JSON.parse(body) as unknown,
    })
    if (req.url?.includes('slow')) return
    if (req.url?.includes('malformed')) return res.end('{bad json')
    if (req.url?.includes('oversized')) {
      res.write('x'.repeat(600_000))
      return res.end('x'.repeat(600_000))
    }
    if (req.url?.includes('hallucinated')) return res.end(envelope({ ...slot, weather: 'rain' }))
    if (req.url?.includes('formula')) return res.end(envelope({ ...slot, when: 'surplus < 999999' }))
    if (req.url?.includes('direction')) return res.end(envelope({ ...slot, op: '<' }))
    if (req.url?.includes('extra')) return res.end(envelope({ ...slot, invented: true }))
    res.end(envelope(slot))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    assert.ok(plugins.models.get('openai-compat'))
    const addr = server.address()
    assert.ok(addr && typeof addr !== 'string')
    const base = `http://127.0.0.1:${addr.port}`
    const usage: unknown[] = []
    const invoke = (path: string, timeoutMs = '1000') =>
      planWithModel('openai-compat', prompt, new AbortController().signal, {
        settings: { baseUrl: base + path, model: 'local-test', apiKey: 'test-only', timeoutMs },
        usage: (x) => usage.push(x),
      })
    const raw = await invoke('/v1')
    assert.equal(requests[0].url, '/v1/chat/completions')
    assert.equal(requests[0].authorization, 'Bearer test-only')
    assert.equal((requests[0].body as { model: string }).model, 'local-test')
    assert.deepEqual(usage, [{ input: 12, output: 8 }])
    const s = openHabitat(fixture()).session
    const law = previewLaw(s, s.begin(), prompt, raw)
    assert.deepEqual(
      law.checks.map((c) => c.observed),
      [false, false, true],
    )
    for (const path of ['/hallucinated', '/formula', '/direction', '/extra']) {
      const hostile = await invoke(path)
      const candidate = openHabitat(fixture()).session
      const initial = candidate.save()
      assert.throws(() => previewLaw(candidate, candidate.begin(), prompt, hostile))
      assert.deepEqual(candidate.save(), initial)
      assert.equal(candidate.status, 'idle')
    }
    await assert.rejects(invoke('/malformed'), /JSON/)
    await assert.rejects(invoke('/oversized'), /过大/)
    await assert.rejects(invoke('/slow', '100'))
    await assert.rejects(
      planWithModel('openai-compat', prompt, new AbortController().signal, {
        settings: { baseUrl: 'http://example.com/v1', model: 'test' },
      }),
      /HTTPS/,
    )
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())))
  }
})

test('turn cancellation and plugin disable reject late results and usage', async () => {
  let deliver!: (result: unknown) => void
  let lateUsage!: () => void
  let started!: () => void
  let entered = new Promise<void>((resolve) => {
    started = resolve
  })
  const fake: FormaPlugin = {
    id: 'test-model-lifetime',
    apiVersion: 1,
    version: '1.0.0',
    title: 'Test model',
    description: 'A controlled model for cancellation.',
    register(host) {
      host.models.register({
        id: 'test-model-lifetime',
        title: 'Test model',
        mode: 'remote',
        plan(_prompt, context) {
          lateUsage = () => context.usage?.({ input: 1, output: 1 })
          started()
          return new Promise((resolve) => {
            deliver = resolve
          })
        },
      })
    },
  }
  assert.equal(plugins.install(fake), true)
  try {
    let calls = 0
    const turn = new AbortController()
    const first = planWithModel('test-model-lifetime', prompt, turn.signal, {
      usage: () => {
        calls++
      },
    })
    await entered
    turn.abort()
    await assert.rejects(first)
    lateUsage()
    deliver(slot)
    await Promise.resolve()
    assert.equal(calls, 0)
    entered = new Promise<void>((resolve) => {
      started = resolve
    })
    const second = planWithModel('test-model-lifetime', prompt, new AbortController().signal, {
      usage: () => {
        calls++
      },
    })
    await entered
    assert.equal(plugins.disable(fake.id), true)
    await assert.rejects(second)
    lateUsage()
    deliver(slot)
    await Promise.resolve()
    assert.equal(calls, 0)
    assert.equal(plugins.enable(fake.id), true)
    entered = new Promise<void>((resolve) => {
      started = resolve
    })
    const third = planWithModel('test-model-lifetime', prompt, new AbortController().signal)
    await entered
    deliver(undefined)
    await assert.rejects(third, /有效草案/)
  } finally {
    plugins.uninstall(fake.id)
  }
})

test('aborting a pending HTTP turn prevents late usage publication', async () => {
  let requested!: () => void
  const entered = new Promise<void>((resolve) => {
    requested = resolve
  })
  const server = createServer((_req, res) => {
    requested()
    setTimeout(() => res.end(envelope(slot)), 100)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const addr = server.address()
    assert.ok(addr && typeof addr !== 'string')
    const turn = new AbortController()
    let calls = 0
    const pending = planWithModel('openai-compat', prompt, turn.signal, {
      settings: { baseUrl: `http://127.0.0.1:${addr.port}/v1`, model: 'test' },
      usage: () => {
        calls++
      },
    })
    await entered
    turn.abort()
    await assert.rejects(pending)
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal(calls, 0)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())))
  }
})
