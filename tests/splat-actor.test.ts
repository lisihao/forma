import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { inspectSpz, parseSplatRig } from '../plugins/actor-splat-gnm/protocol'
import { PluginRegistry } from '../src/plugins/registry'
import plugin from '../plugins/actor-splat-gnm/index'

const bytes = new Uint8Array(
  readFileSync(new URL('../public/plugins/actor-splat-gnm/selfcheck.spz', import.meta.url)),
)
const data = () => ({
  format: 'forma.splat-companion.v1',
  count: 3600,
  attribution: { author: 'test', license: 'CC0' },
  bones: [
    {
      name: 'head',
      pivot: [0, 1, 0],
      weights: [
        [0, 50, 0.5],
        [50, 20, 1],
      ],
    },
  ],
  expressions: { jawOpen: 0.3 },
})
test('original abstract selfcheck is a compact bounded valid SPZ', async () => {
  assert.ok(bytes.length < 50_000)
  assert.equal(await inspectSpz(bytes), 3600)
  await assert.rejects(inspectSpz(bytes, 3599), /超限/)
  await assert.rejects(inspectSpz(bytes, 1_000_001), /上限/)
  await assert.rejects(inspectSpz(bytes.slice(0, -3)))
  const raw = gunzipSync(bytes)
  await assert.rejects(inspectSpz(gzipSync(Buffer.concat([raw, Buffer.alloc(20)]))), /多余/)
  raw.writeUInt32LE(1_000_001, 8)
  await assert.rejects(inspectSpz(gzipSync(raw)), /超限/)
})
test('rig validates attribution, count, weights, pivots and expressions', () => {
  assert.equal(parseSplatRig(data(), 3600).bones[0].weights.length, 2)
  assert.throws(() => parseSplatRig({ ...data(), count: 3599 }, 3600))
  assert.throws(() => parseSplatRig({ ...data(), attribution: { author: '', license: 'MIT' } }, 3600))
  assert.throws(() =>
    parseSplatRig({ ...data(), bones: [{ name: 'head', pivot: [0, 1, NaN], weights: [] }] }, 3600),
  )
  assert.throws(() =>
    parseSplatRig(
      { ...data(), bones: [{ name: 'head', pivot: [0, 1, 0], weights: [[3599, 2, 0.2]] }] },
      3600,
    ),
  )
  assert.throws(() => parseSplatRig({ ...data(), expressions: { jawOpen: 2 } }, 3600))
})
test('plugin registers the local SPZ and rejects invalid uploads', async () => {
  const registry = new PluginRegistry()
  assert.ok(registry.install(plugin))
  assert.deepEqual(registry.resources(), ['/plugins/actor-splat-gnm/selfcheck.spz'])
  await registry.actors.run('splat-gnm', async (actor, signal) => {
    await actor.file!.validate(new File([bytes as Uint8Array<ArrayBuffer>], 'selfcheck.spz'), signal)
    await assert.rejects(actor.file!.validate(new File(['bad'], 'bad.spz'), signal))
  })
  registry.dispose()
})
test('optional palm and local expression displacement are bounded and round-trip', () => {
  const rig = {
    ...data(),
    palm: [0.3, 1, 0.1],
    bones: [...data().bones, { name: 'rightHand', pivot: [0.2, 1, 0.1], weights: [[70, 10, 1]] }],
    expressions: { jawOpen: { strength: 0.8, weights: [[3, 2, 0.5]], delta: [0, -0.02, 0] } },
  }
  const parsed = parseSplatRig(rig, 3600)
  assert.deepEqual(parsed.palm, rig.palm)
  assert.deepEqual(parsed.expressions, rig.expressions)
  assert.throws(() => parseSplatRig({ ...rig, palm: [NaN, 0, 0] }, 3600))
  assert.throws(() =>
    parseSplatRig(
      {
        ...rig,
        expressions: { jawOpen: { strength: 1, weights: [[3599, 2, 1]], delta: [0, 0.1, 0] } },
      },
      3600,
    ),
  )
  assert.throws(() =>
    parseSplatRig(
      { ...rig, expressions: { jawOpen: { strength: 1, weights: [], delta: [0, 2, 0] } } },
      3600,
    ),
  )
  assert.throws(() => parseSplatRig({ ...data(), palm: [0, 0, 0] }, 3600))
})

test('disposal before the runtime import resolves cannot mount or request another paint', async () => {
  const { Group } = await import('three')
  const registry = new PluginRegistry()
  registry.install(plugin)
  const root = new Group()
  const ctx = {
    root,
    signal: new AbortController().signal,
    request: assert.fail,
    error: assert.fail,
  } as unknown as import('../src/plugins/types').ActorContext
  const lease = registry.actors.get('splat-gnm')!.mount(ctx)
  assert.equal(lease.pendingFrame?.(), true)
  lease.dispose()
  assert.equal(lease.pendingFrame?.(), false)
  lease.dispose()
  await import('../plugins/actor-splat-gnm/runtime')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(root.children.length, 0)
  assert.equal(lease.canManipulate?.(), false)
  registry.dispose()
})
