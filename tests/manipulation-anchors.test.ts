import assert from 'node:assert/strict'
import test from 'node:test'
import island from '../examples/habitat/project-island.world.json'
import workshop from '../examples/habitat/living-mechanics.world.json'
import tea from '../examples/habitat/tea-ceremony.world.json'
import { publicHub } from '../tools/world-compiler'
import { assembleAssets, assemblePreset } from '../src/world-ir/compiler'
import { parseWorldIR } from '../src/world-ir/ir'
import { liveWorldIR } from '../src/world-ir/source'
import { anchorPose } from '../src/physics/geometry'
import { parseScene } from '../src/physics/schema'
import { readFileSync } from 'node:fs'

const observation = { joints: {}, slots: {}, heights: {}, sleeping: true }
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`)

test('catalog anchors resolve in project island, golden meadow and workshop', async () => {
  for (const raw of [
    island,
    { ...island, world: { ...island.world, id: 'golden-meadow' } },
    workshop,
  ]) {
    const { spec } = await assembleAssets(parseWorldIR(raw), publicHub)
    for (const w of spec.widgets ?? []) {
      if (w.asset === 'asset://forma/mist-teapot@2')
        assert.deepEqual(
          w.articulation?.anchors?.map((a) => a.id),
          ['loop', 'spout'],
        )
      if (w.asset?.startsWith('asset://forma/porcelain-cup@'))
        assert.equal(w.articulation?.anchors?.[0].id, 'rim')
      if (w.asset === 'asset://forma/smart-oven@1')
        assert.equal(w.articulation?.anchors?.[0].id, 'door')
      if (w.asset === 'asset://forma/archive-drawer@1')
        assert.equal(w.articulation?.anchors?.[0].id, 'pull')
    }
  }
})

test('anchors follow revolute and prismatic links, including direction vectors', () => {
  const object = parseScene({
    objects: [
      {
        id: 'box',
        position: [1, 2, 3],
        articulation: {
          joints: [
            {
              id: 'door',
              part: 'door',
              parts: ['handle'],
              type: 'revolute',
              axis: [0, 1, 0],
              pivot: [0, 0, 0],
              range: [0, 90],
              initial: 0,
            },
            {
              id: 'slide',
              part: 'pull',
              type: 'prismatic',
              axis: [0, 0, 1],
              range: [0, 1],
              initial: 0,
            },
          ],
          anchors: [
            {
              id: 'h',
              kind: 'handle',
              part: 'handle',
              position: [1, 0, 0],
              normal: [1, 0, 0],
              approach: [0, 0, 1],
            },
            { id: 'p', kind: 'handle', part: 'pull', position: [0, 0, 1] },
          ],
        },
      },
    ],
  }).objects[0]
  const view = { ...observation, joints: { box_door: 90, box_slide: 0.5 } }
  const door = anchorPose(object, object.articulation!.anchors![0], view)
  door.position.forEach((v, i) => close(v, [1, 2, 2][i]))
  door.normal.forEach((v, i) => close(v, [0, 0, -1][i]))
  door.approach.forEach((v, i) => close(v, [1, 0, 0][i]))
  assert.deepEqual(anchorPose(object, object.articulation!.anchors![1], view).position, [1, 2, 4.5])
  assert.throws(() =>
    parseScene({
      objects: [
        {
          ...object,
          articulation: {
            ...object.articulation,
            anchors: [object.articulation!.anchors![0], object.articulation!.anchors![0]],
          },
        },
      ],
    }),
  )
})

test('operator survives World IR assembly and source round-trip; legacy stays optional', async () => {
  const ir = parseWorldIR(island)
  const pot = ir.objects.find((o) => o.id === 'teapot')!
  const potEntry = await publicHub.fetch('asset://forma/mist-teapot@2')
  pot.ecs = { ...potEntry.ecs, transfer: { ...potEntry.ecs!.transfer!, operator: 'auto' } }
  const result = await assembleAssets(ir, publicHub)
  assert.equal(result.spec.ecs!.find((r) => r.id === 'teapot')!.transfer!.operator, 'auto')
  assert.equal(
    liveWorldIR(result.ir, result.spec, result.spec.meta.skin).objects.find((o) => o.id === 'teapot')!
      .ecs!.transfer!.operator,
    'auto',
  )
  const mech = parseWorldIR(workshop)
  const oven = mech.objects.find((o) => o.id === 'oven')!
  const entry = await publicHub.fetch('asset://forma/smart-oven@1')
  oven.articulation = { ...entry.articulation!, operator: 'auto' }
  const compiled = await assembleAssets(mech, publicHub)
  assert.equal(compiled.spec.widgets!.find((w) => w.id === 'oven')!.articulation!.operator, 'auto')
  assert.equal(
    liveWorldIR(compiled.ir, compiled.spec, compiled.spec.meta.skin).objects.find(
      (o) => o.id === 'oven',
    )!.articulation!.operator,
    'auto',
  )
  assert.equal(
    parseWorldIR(island).objects.find((o) => o.id === 'teapot')!.ecs?.transfer?.operator,
    undefined,
  )
})

test('direct Sculta tea blueprint retains scaled anchors', async () => {
  const ir = parseWorldIR(tea)
  const result = await assemblePreset(
    ir,
    JSON.parse(readFileSync('public/habitat/tea-models.json', 'utf8')),
  )
  assert.equal(
    result.spec.widgets!.find((w) => w.id === 'teapot')!.articulation!.anchors![1].position[0],
    0.245289,
  )
  assert.equal(result.spec.widgets!.find((w) => w.id === 'cup1')!.articulation!.anchors![0].part, 'rim')
})

test('a single per-instance operator override retains inherited anchors and transfer config', async () => {
  for (const [raw, id] of [
    [island, 'teapot'],
    [workshop, 'oven'],
  ] as const) {
    const ir = parseWorldIR(raw)
    ir.objects.find((o) => o.id === id)!.operator = 'auto'
    const { spec } = await assembleAssets(parseWorldIR(ir), publicHub)
    assert.equal(spec.widgets!.find((w) => w.id === id)!.articulation!.operator, 'auto')
    assert.ok(spec.widgets!.find((w) => w.id === id)!.articulation!.anchors!.length)
    if (id === 'teapot') assert.equal(spec.ecs!.find((e) => e.id === id)?.transfer?.operator, 'auto')
    assert.equal(
      liveWorldIR(ir, spec, spec.meta.skin).objects.find((o) => o.id === id)!.operator,
      'auto',
    )
  }
  assert.throws(() =>
    parseWorldIR({ ...island, objects: island.objects.map((o) => ({ ...o, operator: 'unknown' })) }),
  )
})

test('malformed and unbound anchors are rejected before mounting', async () => {
  const base = { id: 'grip', kind: 'handle', part: 'missing', position: [0, 0, 0] }
  for (const bad of [
    { position: [0, 1] },
    { normal: [0, 0, 0] },
    { approach: [0, Infinity, 0] },
    { kind: 'look' },
  ]) {
    assert.throws(() =>
      parseScene({
        objects: [{ id: 'cup', position: [0, 0, 0], articulation: { anchors: [{ ...base, ...bad }] } }],
      }),
    )
  }
  const ir = parseWorldIR(workshop)
  const entry = await publicHub.fetch('asset://forma/smart-oven@1')
  ir.objects[0].articulation = structuredClone(entry.articulation!)
  ir.objects[0].articulation.anchors![0].part = 'missing'
  await assert.rejects(assembleAssets(ir, publicHub), /未知部件/)
})

test('the forged rods themselves are centred on the anchors and leave room for fingers', async () => {
  const { gunzipSync } = await import('node:zlib')
  const { importGlb } = await import('../src/spatial/glb')
  const models: string[] = JSON.parse(readFileSync('public/assets/hub/mechanics-models.json', 'utf8'))
  for (const [i, uri] of ['asset://forma/smart-oven@1', 'asset://forma/archive-drawer@1'].entries()) {
    const { response } = JSON.parse(gunzipSync(Buffer.from(models[i].slice(3), 'base64')).toString())
    const asset = await importGlb(new Uint8Array(Buffer.from(response.glb, 'base64')), {
      identityMode: 'file-only',
    })
    const { articulation } = await publicHub.fetch(uri)
    const anchor = articulation!.anchors![0]
    const { primitives } = asset.parts.find((part) => part.name === anchor.part)!
    const { proxy } = asset.parts.find((part) => part.name === (i ? 'drawer' : 'door'))!
    // The round ends are outside both standoffs. Use their actual vertices,
    // not the bounds of the union of the cylinder with its two supports.
    const caps: number[][] = [[], [], []]
    for (const { positions } of primitives)
      for (let k = 0; k < positions.length; k += 3) {
        const axis = i ? 0 : 1
        const halfLength = i ? 0.072 : 0.103
        if (Math.abs(positions[k + axis] - anchor.position[axis]) < halfLength - 1e-6) continue
        for (let j = 0; j < 3; j++) caps[j].push(positions[k + j])
      }
    for (let j = 0; j < 3; j++) {
      assert.ok(caps[j].length >= 24)
      close((Math.max(...caps[j]) + Math.min(...caps[j])) / 2, anchor.position[j])
    }
    const gap = Math.min(...caps[2]) - (proxy.z + proxy.d / 2)
    assert.ok(gap > 0.032 && gap < 0.035, uri + ' finger clearance ' + gap)
  }
})
