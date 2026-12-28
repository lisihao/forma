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
      if (w.asset === 'asset://forma/mist-teapot@1')
        assert.deepEqual(
          w.articulation?.anchors?.map((a) => a.id),
          ['handle', 'spout'],
        )
      if (w.asset === 'asset://forma/porcelain-cup@1')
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
  const potEntry = await publicHub.fetch('asset://forma/mist-teapot@1')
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
