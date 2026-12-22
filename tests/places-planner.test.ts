import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough, Readable } from 'node:stream'
import { planner, validatePlacesInput, validatePlacesResult } from '../tools/planner.mjs'

const usage = { input: 23, output: 5, cached: 2 }
const world = {
  title: '林间小屋',
  layout: 'court',
  sky: 'grove',
  resident: '阿禾',
  style: 'potter',
  items: [{ kind: 'cup', name: '晨露杯', tone: 'jade' }],
}
const talk = { mode: 'talk', prompt: '你好', context: '', actions: ['介绍花瓶'] }
const build = { mode: 'build', prompt: '建一个院子', context: '' }

test('request validates mode, Unicode text bounds, optional context and actions', () => {
  assert.deepEqual(validatePlacesInput({ mode: 'build', prompt: '造屋' }), {
    mode: 'build',
    prompt: '造屋',
    context: '',
  })
  assert.equal(validatePlacesInput({ ...talk, context: null }).context, '')
  assert.equal(validatePlacesInput({ ...talk, context: '人设\n事实' }).context, '人设\n事实')
  for (const value of [
    null,
    [],
    {},
    { ...talk, mode: 'other' },
    { ...talk, prompt: ' ' },
    { ...talk, prompt: '人'.repeat(301) },
    { ...talk, context: '文'.repeat(601) },
    { ...talk, context: 'a\u0000b' },
    { ...talk, actions: Array(9).fill('介绍') },
    { ...talk, actions: ['人'.repeat(25)] },
    { ...talk, actions: ['look'] },
    { ...talk, actions: [' 介绍'] },
    { ...talk, actions: '介绍' },
    { ...talk, extra: 1 },
  ])
    assert.throws(() => validatePlacesInput(value))
})

test('build output must have bounded structure, enum values and valid usage', () => {
  assert.deepEqual(validatePlacesResult({ world, usage }, build), { world, usage })
  for (const result of [
    { world: { ...world, layout: 'castle' }, usage },
    { world: { ...world, items: [] }, usage },
    { world: { ...world, items: Array(6).fill(world.items[0]) }, usage },
    { world: { ...world, items: [{ ...world.items[0], tone: 'blue' }] }, usage },
    { world: { ...world, items: [{ ...world.items[0], extra: 1 }] }, usage },
    { world: { ...world, resident: '读者' }, usage },
    { world: { ...world, title: '' }, usage },
    { world: { ...world, title: '名'.repeat(33) }, usage },
    { world: { ...world, title: '🪴'.repeat(17) }, usage },
    { world: { ...world, items: [{ ...world.items[0], name: '名'.repeat(33) }] }, usage },
    { world: { ...world, items: [{ ...world.items[0], name: '🪴'.repeat(17) }] }, usage },
    { world, usage: { ...usage, cached: 24 } },
    { world, usage: { ...usage, input: -1 } },
    { world, usage: { ...usage, output: 1.5 } },
    { world, usage: { ...usage, output: NaN } },
    { world, usage, extra: true },
    { reply: { text: '你好', action: 'none' }, usage },
  ])
    assert.throws(() => validatePlacesResult(result, build))
})

test('talk action is none or an exact requested action; errors keep valid usage', () => {
  assert.deepEqual(validatePlacesResult({ reply: { text: '你好', action: '介绍花瓶' }, usage }, talk), {
    reply: { text: '你好', action: '介绍花瓶' },
    usage,
  })
  assert.deepEqual(
    validatePlacesResult({ reply: { text: '你好', action: 'none' }, usage }, { ...talk, actions: [] }),
    { reply: { text: '你好', action: 'none' }, usage },
  )
  for (const reply of [
    { text: '你好', action: '移动花瓶' },
    { text: '', action: 'none' },
    { text: '你好\u0000', action: 'none' },
    { text: '你好', action: 'none', extra: 1 },
  ])
    assert.throws(() => validatePlacesResult({ reply, usage }, talk))
  assert.deepEqual(validatePlacesResult({ error: '本机模型不可用', usage }, talk), {
    error: '本机模型不可用',
    usage,
  })
  assert.deepEqual(
    validatePlacesResult({ error: '本机模型不可用', usage: { ...usage, cached: -1 } }, talk),
    { error: '本机模型不可用' },
  )
  assert.throws(() => validatePlacesResult({ error: '', usage }, talk))
})

async function invoke(
  path: string,
  payload: unknown,
  response: unknown,
  options: { host?: string; method?: string; origin?: string } = {},
) {
  const body = Buffer.from(JSON.stringify(payload))
  const req = Readable.from([body]) as any
  req.url = path
  req.method = options.method ?? 'POST'
  req.headers = {
    host: options.host ?? 'localhost:8123',
    'content-type': 'application/json',
    ...(options.origin ? { origin: options.origin } : {}),
  }
  const res = new EventEmitter() as any
  let resolve!: (v: any) => void
  const done = new Promise<any>((r) => {
    resolve = r
  })
  res.writeHead = (status: number, headers: object) => {
    res.status = status
    res.headers = headers
  }
  res.end = (s: string) => {
    res.writableEnded = true
    resolve({ status: res.status, headers: res.headers, body: JSON.parse(s) })
  }
  const called: any = {}
  const services = {
    accessFile: async (binary: string) => {
      called.access = binary
    },
    executeFile: (
      binary: string,
      _args: string[],
      _opts: unknown,
      cb: (e: null, text: string) => void,
    ) => {
      called.engine = binary
      cb(null, '{"local":true}')
    },
    spawnProcess: (binary: string) => {
      called.binary = binary
      const child = new EventEmitter() as any
      child.exitCode = null
      child.stdin = new PassThrough()
      child.stdout = new PassThrough()
      child.stderr = new PassThrough()
      child.kill = () => {}
      const chunks: Buffer[] = []
      child.stdin.on('data', (part: Buffer) => chunks.push(part))
      child.stdin.on('finish', () => {
        called.input = JSON.parse(Buffer.concat(chunks).toString())
        child.stdout.end(JSON.stringify(response))
        child.exitCode = 0
        setImmediate(() => child.emit('close', 0))
      })
      return child
    },
  }
  await planner(req, res, () => resolve({ next: true }), services)
  return { ...(await done), called }
}

test('HTTP middleware dispatches places requests and validates response without a server', async () => {
  const result = await invoke('/api/places/plan', talk, {
    reply: { text: '看看花瓶', action: '介绍花瓶' },
    usage,
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.body, { reply: { text: '看看花瓶', action: '介绍花瓶' }, usage })
  assert.deepEqual(result.called.input, talk)
  assert.match(result.called.binary, /\/\.local\/places-planner$/)
  assert.equal(result.headers['cache-control'], 'no-store')
  const invalid = await invoke('/api/places/plan', talk, {
    reply: { text: '好', action: '不允许' },
    usage,
  })
  assert.equal(invalid.status, 502)
  const failure = await invoke('/api/places/plan', talk, { error: '服务不可用', usage })
  assert.equal(failure.status, 422)
  assert.deepEqual(failure.body, { error: '服务不可用', usage })
  const badInput = await invoke('/api/places/plan', { ...talk, actions: Array(9).fill('看看') }, {})
  assert.equal(badInput.status, 400)
  assert.equal(badInput.called.binary, undefined)
  const forbidden = await invoke('/api/places/plan', talk, {}, { origin: 'https://example.com' })
  assert.equal(forbidden.status, 403)
})

test('Places reports availability and leaves other application planners to their hosts', async () => {
  const available = await invoke('/api/places/engine', {}, {}, { method: 'GET' })
  assert.equal(available.status, 200)
  assert.deepEqual(available.body, { local: true })
  assert.match(available.called.engine, /\/\.local\/places-planner$/)
  assert.equal((await invoke('/unrelated', {}, {})).next, true)
  // Separate experiments were not moved into the standalone Places SDK.
  for (const other of ['living', 'space', 'folio', 'forma']) {
    const result = await invoke('/api/' + other + '/plan', build, { world, usage })
    assert.equal(result.next, true)
    assert.equal(result.called.binary, undefined)
    assert.equal(result.called.access, undefined)
  }
})

test('an availability request can never dispatch a generation', async () => {
  for (const [path, method] of [
    ['/api/places/engine', 'POST'],
    ['/api/places/plan', 'GET'],
  ]) {
    const result = await invoke(path, build, { world, usage }, { method })
    assert.equal(result.status, 405)
    assert.deepEqual(result.called, {})
  }
})

test('tool mode validates bounded text, signed integer direction and requested unit', () => {
  const input = { mode: 'tool', prompt: '每卖一件加 68 元，最多收入 680 元', context: '商品' }
  const tool = { label: '收入', unit: '元', start: 0, step: 68, goal: 680, action: '卖一件' }
  assert.deepEqual(validatePlacesInput(input), input)
  assert.throws(() => validatePlacesInput({ ...input, actions: [] }))
  assert.throws(() => validatePlacesInput({ ...input, actions: null }))
  assert.deepEqual(validatePlacesResult({ tool, usage }, input), { tool, usage })
  assert.deepEqual(validatePlacesResult({ tool: { ...tool, goal: 681 }, usage }, input), {
    tool: { ...tool, goal: 681 },
    usage,
  })
  const countdown = { label: '剩余深蹲', unit: '次', start: 12, step: -1, goal: 0, action: '做一次' }
  assert.deepEqual(
    validatePlacesResult({ tool: countdown, usage }, { mode: 'tool', prompt: '还要做12次' }),
    { tool: countdown, usage },
  )
  for (const changed of [
    { label: '' },
    { label: '🪴'.repeat(7) },
    { unit: '' },
    { unit: '😀'.repeat(5) },
    { action: 'x\u0000' },
    { start: -1_000_001 },
    { goal: 1_000_001 },
    { step: 0 },
    { step: -1 },
    { step: 0.5 },
    { goal: 0 },
    { unit: '件' },
    { extra: 'code' },
  ])
    assert.throws(() => validatePlacesResult({ tool: { ...tool, ...changed }, usage }, input))
})

test('tool request is forwarded and only a validated tool result is returned', async () => {
  const input = { mode: 'tool', prompt: '喝水', context: '杯子' }
  const tool = { label: '喝水', unit: '毫升', start: 0, step: 200, goal: 1600, action: '喝一杯' }
  const ok = await invoke('/api/places/plan', input, { tool, usage })
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.called.input, input)
  assert.deepEqual(ok.body, { tool, usage })
  const bad = await invoke('/api/places/plan', input, { tool: { ...tool, step: -200 }, usage })
  assert.equal(bad.status, 502)
  const reject = await invoke('/api/places/plan', { ...input, actions: [] }, { tool, usage })
  assert.equal(reject.status, 400)
  assert.equal(reject.called.binary, undefined)
})
