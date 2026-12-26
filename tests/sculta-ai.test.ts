import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { generateSculta, aiForgeMiddleware } from '../tools/sculta-ai.mjs'
import type { ScultaEvidence } from '../tools/sculta-forge.mjs'
import { createLibrary } from '../plugins/forge-sculta/artifact'
import { materials } from '../plugins/material-matsynth/kernel'
import { forgeProposal, limit, verifyRule, type ForgeProposal } from '../plugins/forge-sculta/proposal'
import { editWidget, openHabitat } from '../src/composer/habitat-session'
import base from '../examples/habitat/personal-study.json'

// This transport fixture uses an already audited GLB/quad. The scripted
// contact graph and model replies never enter the application or its replay.
const file = (ext: string) => readFileSync('public/plugins/forge-sculta/espresso-pot.' + ext)
const { source, lint, format, sha256, ...data } = JSON.parse(file('json').toString())
const native: ScultaEvidence = {
  ...data,
  glb: file('glb').toString('base64'),
  quad: file('quad.png').toString('base64'),
  lint: {
    ...lint,
    contacts: data.parts.slice(1).map((b: string) => ({ a: data.parts[0], b, kind: 'FlushContact' })),
    findings: [],
    warnings: [],
  },
}
const proposal: ForgeProposal = {
  title: '回环试件',
  source,
  click: 'turn',
  materials: native.parts.map((part) => ({ part, matter: 'oak', tint: 'natural' })),
  rule: {
    metric: 'over',
    op: '>',
    threshold: 0,
    when: 'over > 0',
    actions: ['glow', 'tilt'],
    color: 'amber',
    message: '请核对预算',
  },
}
const workspace = { unit: '¥', amount: '支出', surplus: '结余', over: '超支', tasks: '待办' }
const compile = async (code: string) => {
  if (code !== source)
    throw Object.assign(Error("line 2: non-manifold result (WT=false) on 'fin'"), { status: 422 })
  return native
}
type Reply = { draft?: unknown; usage?: unknown; status?: number; content?: string }
// Exercise the registered OpenAI-compatible adapter through a real loopback socket.
async function run(
  replies: Reply[],
  custom = compile,
  input: { prompt: string; mode?: 'refine'; current?: unknown } = { prompt: '编一件新作品' },
) {
  const requests: string[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    assert.equal(req.url, '/v1/chat/completions')
    assert.equal(req.headers.authorization, 'Bearer local-secret-only')
    assert.ok(!body.includes('local-secret-only'))
    const { model, messages, max_tokens } = JSON.parse(body)
    assert.equal(model, 'loopback')
    assert.equal(max_tokens, limit.output)
    assert.match(messages[0].content, /ForgeProposal/)
    assert.ok(messages[1].content.includes(input.prompt))
    if (!requests.length)
      for (const material of materials) assert.ok(messages[1].content.includes(material))
    const item = replies[requests.length] ?? replies.at(-1)!
    requests.push(messages[1].content)
    res.statusCode = item.status ?? 200
    res.end(
      JSON.stringify({
        choices: [{ message: { content: item.content ?? JSON.stringify(item.draft) } }],
        usage: item.usage === undefined ? { prompt_tokens: 71, completion_tokens: 38 } : item.usage,
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const addr = server.address()
    assert.ok(addr && typeof addr !== 'string')
    const settings = {
      baseUrl: 'http://127.0.0.1:' + addr.port + '/v1',
      model: 'loopback',
      apiKey: 'local-secret-only',
    }
    const result = await generateSculta(
      { provider: 'openai-compat', settings, workspace, ...input },
      { compile: custom },
    )
    assert.doesNotMatch(JSON.stringify(result), /local-secret-only|127\.0\.0\.1/)
    return { result, requests }
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
test('S0 HTTP plan → strict review → portable archive, without any native dependency', async () => {
  const { result, requests } = await run([{ draft: proposal }])
  assert.ok(result.ok)
  assert.equal(requests.length, 1)
  assert.equal(result.app.glb, sha256.glb)
  const [attempt] = result.app.receipt.attempts
  assert.equal(attempt.stage, 'verified')
  assert.deepEqual(attempt.usage, { input: 71, output: 38 })
  assert.ok(attempt.elapsedMs >= attempt.modelMs && attempt.modelMs > 0)
  assert.deepEqual(
    result.checks.map((c) => c.observed),
    [false, true, true, true],
  )
  const artifact = await createLibrary().inspect(result.design)
  assert.equal(artifact.receipt.source, source)
  assert.deepEqual(artifact.receipt.sha256, sha256)
  assert.equal(artifact.receipt.format, format)
})
test('each rejected section receives its exact diagnostic before verification', async () => {
  for (const [bad, stage, reason] of [
    [{ ...proposal, source: 'broken' }, 'geometry', /non-manifold result/],
    [{ ...proposal, rule: { ...proposal.rule, when: 'window.alert(0)' } }, 'rule', /量纲|位置/],
    [{ ...proposal, rule: { ...proposal.rule, when: 'over >= 0' } }, 'rule', /规则验算失败/],
    [{ ...proposal, materials: proposal.materials.slice(1) }, 'materials', /brass_boiler/],
    [{ ...proposal, execute: 'payload' }, 'draft', /execute/],
  ] as const) {
    const fix = {
      rule: { rule: proposal.rule },
      geometry: { source, materials: proposal.materials },
      materials: { materials: proposal.materials },
      draft: proposal,
    }[stage]
    const { result, requests } = await run([{ draft: bad }, { draft: fix }])
    assert.ok(result.ok, stage)
    assert.equal(requests.length, 2)
    assert.match(requests[1], reason)
    const attempts = result.app.receipt.attempts
    assert.deepEqual(
      attempts.map((a) => a.stage),
      [stage, 'verified'],
    )
    assert.match(attempts[0].error!, reason)
    assert.equal(
      attempts.reduce((s, a) => s + a.usage!.input, 0),
      142,
    )
  }
  const malformed = await run([{ content: '{not json' }, { draft: proposal }])
  assert.ok(malformed.result.ok)
  assert.match(malformed.requests[1], /有效 JSON/)
})
test('stop at two repairs, account failed calls and never publish a partial design', async () => {
  const { session } = openHabitat(base)
  const snapshot = session.save()
  const { result, requests } = await run([
    { draft: { ...proposal, source: 'broken' } },
    { draft: { source: 'broken', materials: proposal.materials } },
  ])
  assert.ok(!result.ok)
  assert.equal(requests.length, 3)
  assert.deepEqual(
    result.receipt.attempts.map((a) => a.stage),
    ['geometry', 'geometry', 'geometry'],
  )
  assert.ok(result.receipt.attempts.every((a) => a.error && a.usage?.output === 38))
  assert.ok(!('design' in result))
  assert.deepEqual(session.save(), snapshot)
  const unavailable = await run([{ status: 503 }])
  assert.equal(unavailable.requests.length, 1)
  assert.ok(!unavailable.result.ok && unavailable.result.receipt.attempts[0].usage === null)
  const over = await run([
    { draft: proposal, usage: { prompt_tokens: 100, completion_tokens: limit.output + 1 } },
  ])
  assert.equal(over.requests.length, 1)
  assert.ok(!over.result.ok && over.result.receipt.attempts[0].stage === 'budget')
  const unknown = await run([{ draft: proposal, usage: null }])
  assert.ok(unknown.result.ok && unknown.result.app.receipt.attempts[0].usage === null)
  const limited = await run([
    {
      draft: { ...proposal, source: 'broken' },
      usage: { prompt_tokens: limit.total - 1500, completion_tokens: 800 },
    },
  ])
  assert.ok(!limited.result.ok)
  assert.match(limited.result.error, /预算/)
  assert.equal(limited.requests.length, 1)
  const floating = await run(
    [{ draft: proposal }, { draft: { source, materials: proposal.materials } }],
    async () => ({
      ...native,
      lint: { ...native.lint, contacts: [] },
    }),
  )
  assert.ok(!floating.result.ok)
  assert.match(floating.result.error, /装配未接触/)
})
test('independent boundary oracle, decimal and task domains, single bounded expression only', () => {
  assert.equal(materials.length, 27)
  for (const [metric, op, threshold, results] of [
    ['pending', '==', 0, [true, false, false]],
    ['completed', '>=', 12, [false, false, true]],
    ['surplus', '>', -2.31, [false, false, true]],
    ['spent', '<=', 888.81, [true, true, false]],
    ['over', '<', 0.02, [true, false, false]],
  ] as const) {
    const { checks } = verifyRule({
      ...proposal.rule,
      metric,
      op,
      threshold,
      when: metric + ' ' + op + ' ' + threshold,
    })
    assert.deepEqual(
      checks.slice(0, 3).map((c) => c.observed),
      results,
    )
    assert.ok(checks.length > 3)
    assert.equal(new Set(checks.map((c) => c.value)).size, checks.length)
    assert.ok(checks.every((c) => c.observed === c.expected))
  }
  for (const when of [
    'over > 0 + 0',
    'over / over',
    'missing > 0',
    'over >= 0',
    'over > 0.001',
    '(over > 0) * (over < 100)',
    'constructor',
    'Infinity',
    '1',
  ])
    assert.throws(() => verifyRule({ ...proposal.rule, when }), when)
  for (const threshold of [0.5, 13, -1])
    assert.throws(() =>
      verifyRule({ ...proposal.rule, metric: 'pending', threshold, when: 'pending > ' + threshold }),
    )
  assert.ok(
    !forgeProposal.safeParse({ ...proposal, materials: [proposal.materials[0], proposal.materials[0]] })
      .success,
  )
  assert.ok(!forgeProposal.safeParse({ ...proposal, click: 'delete' }).success)
  assert.ok(
    !forgeProposal.safeParse({ ...proposal, rule: { ...proposal.rule, actions: ['glow', 'glow'] } })
      .success,
  )
})
test('no offline rule channel, cancelled turn or foreign browser can start a generation', async () => {
  await assert.rejects(generateSculta({ provider: 'rules', workspace, prompt: 'test' }), /配置/)
  await assert.rejects(
    generateSculta({ provider: 'device', workspace, prompt: 'test' }, { signal: AbortSignal.abort() }),
    /abort/i,
  )
  const server = createServer((req, res) => aiForgeMiddleware(req, res, () => res.end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const addr = server.address()
    assert.ok(addr && typeof addr !== 'string')
    const origin = 'http://127.0.0.1:' + addr.port
    const endpoint = origin + '/api/forma/sculta/generate'
    for (const [type, site, body, expected] of [
      ['application/json', 'https://example.test', '{}', 403],
      ['text/plain', origin, '{}', 415],
      ['application/json', origin, 'x', 400],
      ['application/json', origin, 'x'.repeat(50000), 413],
    ] as const) {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': type, origin: site },
        body,
      })
      assert.equal(response.status, expected)
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('Apple repairs are strict projections of model output, never host-authored rules or replacement data', async () => {
  for (const [scope, first, fix, expected] of [
    [
      'geometry',
      { ...proposal, source: 'broken' },
      { source, materials: proposal.materials },
      'non-manifold',
    ],
    [
      'materials',
      { ...proposal, materials: proposal.materials.slice(1) },
      { materials: proposal.materials },
      'brass_boiler',
    ],
    [
      'rule',
      { ...proposal, rule: { ...proposal.rule, when: 'over >= 0' } },
      { rule: proposal.rule },
      '规则验算失败',
    ],
    [
      'assembly',
      { ...proposal, source: 'broken', rule: { ...proposal.rule, when: 'over >= 0' } },
      proposal,
      '规则验算失败',
    ],
  ] as const) {
    const attempts: string[] = []
    let compiles = 0
    const value = await generateSculta(
      { provider: 'device', prompt: '动手做一件试品', workspace },
      {
        async device(text, signal, account, _usage, repair) {
          signal.throwIfAborted()
          attempts.push(repair ?? 'initial')
          account({ input: 55, output: 30 })
          if (!repair) return first
          assert.ok(text.includes(expected))
          if (repair === 'assembly') assert.ok(text.includes('non-manifold'))
          return fix
        },
        compile: async (text) => {
          compiles++
          return compile(text)
        },
      },
    )
    assert.ok(value.ok, scope)
    assert.equal(compiles, scope === 'materials' || scope === 'rule' ? 1 : 2)
    assert.deepEqual(attempts, ['initial', scope])
    assert.deepEqual(value.app.rule, proposal.rule)
    assert.deepEqual(value.app.materials, proposal.materials)
    assert.equal(value.app.receipt.attempts.at(-1)?.repair, scope)
  }
  const badRule = { ...proposal.rule, when: 'over >= 0' }
  const value = await generateSculta(
    { provider: 'device', workspace, prompt: '不允许越权修复' },
    {
      compile,
      device: async (_txt, _signal, _account, _usage, scope) =>
        scope ? { rule: proposal.rule, source: 'tamper' } : { ...proposal, rule: badRule },
    },
  )
  assert.ok(!value.ok)
  assert.deepEqual(
    value.receipt.attempts.map((a) => a.stage),
    ['rule', 'draft', 'draft'],
  )
})

test('a malformed part list preserves only a complete and independently verified interaction', async () => {
  const broken = {
    ...proposal,
    source: 'bad first design',
    materials: [proposal.materials[0], proposal.materials[0]],
  }
  for (const [first, scope] of [
    [broken, 'geometry'],
    [{ ...broken, rule: { ...broken.rule, when: 'invented > 2' } }, 'assembly'],
    [{ ...broken, click: 'launch' }, 'assembly'],
    [{ ...broken, hiddenAction: true }, 'assembly'],
  ] as const) {
    const calls: string[] = []
    let compiled = 0
    const result = await generateSculta(
      { provider: 'device', workspace, prompt: '按核对过的交互制作' },
      {
        async device(_text, _signal, account, _schema, repair) {
          calls.push(repair ?? 'draft')
          account({ input: 64, output: 22 })
          if (!repair) return first
          return repair === 'geometry'
            ? { source, materials: proposal.materials }
            : { ...proposal, title: '重新提案' }
        },
        compile: async (code) => {
          compiled++
          return compile(code)
        },
      },
    )
    assert.ok(result.ok)
    assert.deepEqual(calls, ['draft', scope])
    assert.equal(compiled, 1)
    assert.equal(result.app.title, scope === 'geometry' ? proposal.title : '重新提案')
    assert.deepEqual(result.app.rule, proposal.rule)
    assert.equal(result.app.click, proposal.click)
  }
})

test('geometry repairs keep the actual diagnostic and give the model its rejected source', async () => {
  const diagnostic = 'PART_INTERSECTION ' + 'edge '.repeat(410) + 'at joint 37'
  const revision = { source, materials: proposal.materials }
  const calls: string[] = []
  const result = await generateSculta(
    { provider: 'device', workspace, prompt: '设计独立的几何造型' },
    {
      async device(text, _signal, account, _schema, scope) {
        calls.push(text)
        account({ input: 1000, output: 100 })
        if (!scope) return { ...proposal, source: 'faulty_design = box(1,2,3)' }
        assert.equal(scope, 'geometry')
        return calls.length === 2 ? { ...revision, source: 'second' } : revision
      },
      async compile(source) {
        if (source.startsWith('faulty')) throw Object.assign(Error(diagnostic), { status: 422 })
        return compile(source)
      },
    },
  )
  assert.ok(result.ok)
  assert.equal(calls.length, 3)
  assert.ok(calls[1].includes(JSON.stringify(diagnostic)))
  assert.ok(calls[1].includes('faulty_design = box(1,2,3)'))
  assert.ok(!calls[2].includes('faulty_design'))
  assert.ok(calls[2].includes('non-manifold'))
  assert.ok(calls.every((text) => text.includes('设计独立的几何造型')))
  assert.equal(result.app.receipt.attempts[0].error, diagnostic)
})

test('a sparse refinement keeps other parts, emitter and interaction, with a single undo', async () => {
  const original = {
    ...proposal,
    materials: proposal.materials.map((m, i) => ({ ...m, emitter: i === 1 })),
  }
  const { result: before } = await run([{ draft: original }])
  assert.ok(before.ok)
  const current = { ...original, parts: native.parts }
  const change = { materials: [{ part: native.parts[0], matter: 'granite' }] }
  const { result, requests } = await run([{ draft: change }], compile, {
    mode: 'refine',
    current,
    prompt: '只换石座，保留原规则',
  })
  assert.ok(result.ok)
  assert.deepEqual(JSON.parse(requests[0].match(/^当前作品 (.+)$/m)![1]), current)
  assert.equal(result.app.materials[0].matter, 'granite')
  assert.equal(result.app.materials[0].tint, original.materials[0].tint)
  assert.deepEqual(result.app.materials.slice(1), original.materials.slice(1))
  assert.deepEqual(result.app.rule, original.rule)
  assert.equal(result.app.click, original.click)
  const review = await createLibrary().verify(result)
  assert.equal(review.receipt.source, source)
  const { session } = openHabitat(base)
  editWidget(session, 'forge', { design: before.design, app: before.app })
  const placed = session.save()
  const revision = session.revision
  editWidget(session, 'forge', { design: result.design, app: result.app })
  assert.equal(session.revision, revision + 1)
  assert.ok(session.undo())
  assert.deepEqual(session.save(), placed)
})
test('an internally consistent wrong condition is rejected at 2 and only the rule can change', async () => {
  const rule = {
    ...proposal.rule,
    metric: 'pending',
    op: '<',
    threshold: 4,
    when: 'pending < 4',
    actions: ['lift'],
  }
  const wrong = { ...rule, op: '==', threshold: 3, when: 'pending == 3' }
  const { result, requests } = await run(
    [{ draft: { ...proposal, rule: wrong } }, { draft: { rule } }],
    compile,
    { prompt: '待办少于 4 项时升起' },
  )
  assert.ok(result.ok)
  assert.match(requests[1], /pending=2.*不触发/)
  assert.match(requests[1], /仅修复规则/)
  const { attempts, verification } = result.app.receipt
  assert.equal(attempts[0].stage, 'rule')
  assert.equal(attempts[1].repair, 'rule')
  assert.equal(attempts[1].compileMs, undefined)
  assert.ok(verification?.rule.status === 'passed')
  assert.equal(verification.rule.intent, 'repaired')
  assert.deepEqual(
    [4, 3, 2].map((v) => result.checks.find((c) => c.value === v)?.observed),
    [false, true, true],
  )
})
test('a repair cannot collapse a multi-part assembly into a single solid', async () => {
  // Even when the rejected draft forgot one of the two material rows,
  // the declared solids are evidence of an assembly.
  const broken = 'foot = cyl(12,2)\nlens = sphere(-1)'
  const spindle = JSON.parse(readFileSync('public/plugins/forge-sculta/apple-spindle.json', 'utf8'))
  const one = JSON.parse(gunzipSync(Buffer.from(spindle.design.slice(3), 'base64')).toString())
  const single = { source: one.source, materials: spindle.app.materials }
  const replies = [{ draft: { ...proposal, ...single, source: broken } }, { draft: single }]
  const { result, requests } = await run(replies, async (code) => {
    if (code === broken) throw Object.assign(Error('invalid radius'), { status: 422 })
    return one.response
  })
  assert.ok(!result.ok)
  assert.match(requests[1], /保留装配结构/)
  assert.match(result.error, /多部件装配/)
  assert.equal(result.receipt.verification?.geometry.status, 'failed')
})
