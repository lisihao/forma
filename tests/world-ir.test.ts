import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import sample from '../examples/habitat/midnight-cafe.world.json'
import base from '../examples/habitat/personal-study.json'
import { parseWorldIR } from '../src/world-ir/ir'
import { adoptWorld, reviewWorld } from '../src/world-ir/compiler'
import { openHabitat } from '../src/composer/habitat-session'
import { createWorldCompiler } from '../tools/world-compiler'

// Transport fixture: this GLB/quad pair is already audited; the contact
// graph is synthetic and native Sculta is not installed or invoked by this test.
function fixture(name: string) {
  const file = (ext: string) => readFileSync(`public/plugins/forge-sculta/${name}.${ext}`)
  const {
    source,
    lint,
    format: _format,
    sha256: _sha256,
    ...data
  } = JSON.parse(file('json').toString())
  return {
    source,
    native: {
      ...data,
      glb: file('glb').toString('base64'),
      quad: file('quad.png').toString('base64'),
      lint: {
        ...lint,
        contacts: data.parts
          .slice(1)
          .map((b: string) => ({ a: data.parts[0], b, kind: 'FlushContact' })),
        findings: [],
        warnings: [],
      },
    },
  }
}
const pot = fixture('espresso-pot')
// The larger audited pavilion exceeds the proposal limits, so this second
// source reuses the pot transport mesh to exercise distinct cache keys.
const fixtures = [pot, { ...pot, source: pot.source + '\n' }]
function declaration() {
  const ir = structuredClone(sample)
  for (let i = 0; i < 2; i++) {
    Object.assign(ir.objects[i], {
      source: fixtures[i].source,
      materials: fixtures[i].native.parts.map((part: string) => ({
        part,
        matter: 'oak',
        tint: 'natural',
      })),
    })
  }
  return ir
}
function nativeCompiler(calls: string[]) {
  return async (source: string) => {
    calls.push(source)
    const found = fixtures.find((f) => f.source === source)
    if (!found) throw Object.assign(Error('invalid geometry'), { status: 422 })
    return found.native
  }
}

test('IR validates laws, object rules, S0 config, IDs and object count', () => {
  const ir = declaration()
  assert.doesNotThrow(() => parseWorldIR(ir))
  const bad = [
    (x: any) => {
      x.laws[0].when = 'spent > 800'
    },
    (x: any) => {
      x.objects[0].rule.when = 'spent > 800'
    },
    (x: any) => {
      x.objects[2].config.minutes = -1
    },
    (x: any) => {
      x.objects[1].id = x.objects[0].id
    },
    (x: any) => {
      x.objects = []
    },
    (x: any) => {
      x.objects = Array.from({ length: 5 }, (_, i) => ({ ...x.objects[2], id: `dial${i}` }))
    },
  ]
  for (const mutate of bad) {
    const copy = structuredClone(ir)
    mutate(copy)
    assert.throws(() => parseWorldIR(copy))
  }
  assert.doesNotThrow(() => parseWorldIR({ ...ir, objects: [ir.objects[2]] }))
  assert.doesNotThrow(() =>
    parseWorldIR({ ...ir, objects: [...ir.objects, { ...ir.objects[2], id: 'other' }] }),
  )
})

test('offline compilation, review, incremental edits and one undo/redo', async () => {
  const calls: string[] = []
  const compiler = createWorldCompiler({ compile: nativeCompiler(calls) as any })
  const ir = declaration()
  const first = await compiler.compile(ir)
  assert.equal(calls.length, 2)
  assert.equal(first.receipt.ai, null)
  assert.equal(first.spec.widgets?.length, 3)
  assert.equal(first.assets.meshes.length, 2)
  assert.deepEqual(first.spec.ledger, ir.domain.ledger)
  assert.deepEqual(first.spec.tasks, ir.domain.tasks)
  const reviewed = await reviewWorld(first, parseWorldIR(ir))
  assert.deepEqual(reviewed.spec, first.spec)
  const cold = await createWorldCompiler({
    compile: async () => ({ ...pot.native, compileMs: pot.native.compileMs + 100 }),
  }).compile(ir)
  assert.ok(JSON.stringify(cold.spec) === JSON.stringify(first.spec))
  assert.notDeepEqual(cold.receipt.objects, first.receipt.objects)
  const edited = structuredClone(ir)
  edited.world.skin = 'modern-atelier'
  ;(edited.objects[0] as any).materials[0].matter = 'granite'
  const second = await compiler.compile(edited)
  assert.equal(calls.length, 2)
  assert.deepEqual(second.receipt.reused, ['beacon', 'kettle'])
  assert.equal(second.spec.meta.skin, 'modern-studio')
  assert.notDeepEqual(second.spec, first.spec)
  const origin = openHabitat(base).session
  const before = origin.save()
  const fork = adoptWorld(origin, second.spec)
  const after = fork.save()
  assert.deepEqual(origin.save(), before)
  assert.notDeepEqual(after, before)
  assert.ok(fork.undo())
  assert.deepEqual(fork.save(), before)
  assert.ok(fork.redo())
  assert.deepEqual(fork.save(), after)
})

test('targeted repair only recompiles the failed object and preserves rules', async () => {
  const calls: string[] = []
  const original = declaration()
  const broken = structuredClone(original)
  ;(broken.objects[1] as any).source = 'broken geometry'
  const requests: string[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const { messages } = JSON.parse(body)
    requests.push(messages[1].content)
    const reply =
      requests.length === 1
        ? broken
        : {
            source: fixtures[1].source,
            materials: (original.objects[1] as any).materials,
          }
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(reply) } }],
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const compiler = createWorldCompiler({ compile: nativeCompiler(calls) as any })
    const result = await compiler.generate({
      provider: 'openai-compat',
      settings: {
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        model: 'fixture',
        apiKey: 'local-only',
      },
      prompt: '两件造物',
    })
    assert.equal(requests.length, 2)
    assert.match(requests[0], /anime-code.*turntable/)
    assert.match(requests[0], /world\.character\.appearance.*#RRGGBB/)
    assert.match(requests[1], /invalid geometry/)
    assert.deepEqual(calls, [fixtures[0].source, 'broken geometry', fixtures[1].source])
    assert.deepEqual(
      result.ir.objects.map((o: any) => o.rule),
      original.objects.map((o: any) => o.rule),
    )
    assert.deepEqual(result.ir.laws, original.laws)
    assert.equal(result.receipt.ai?.calls[1].repair, 'kettle')
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
