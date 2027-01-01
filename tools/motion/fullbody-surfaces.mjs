// Re-skin the two real actors on an independent 60 Hz clock. This probe
// measures vertices from the shipped shoes, not the IK ankle targets.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Group, PerspectiveCamera, Scene, Texture, Vector3 } from 'three'
import { plugins } from '../../src/plugins/catalog.ts'
import { motionPacks, clipKey } from '../../src/motion/community.ts'
import { MotionDirector } from '../../src/habitat/motion-director.ts'
import { createActor } from '../../plugins/actor-gnm-real/runtime.ts'
import { mountReal, resources } from '../../plugins/actor-gnm-real/index.ts'
import { decodePack } from '../../plugins/actor-gnm-real/pack.ts'
import { wear } from '../../plugins/actor-gnm-real/garment.ts'
import { mountedPilot } from '../../plugins/actor-anime-code/fixture.ts'

const dir = process.env.OUT || '.local/fullbody'
mkdirSync(dir, { recursive: true })
globalThis.location = new URL('http://127.0.0.1')
globalThis.__formaResource = async (key) => readFileSync('public' + key)
const output = {
  sampleRateHz: 60,
  method:
    'CPU re-skin of angular and linear VRMA samples through MotionDirector. Vertical minimum across shoe surfaces. Slip = farthest XZ displacement of the same low sole vertex during one uninterrupted support.',
  actors: {},
}
const point = new Vector3()
async function make(gnm) {
  const scene = new Scene(),
    root = new Group()
  scene.add(root)
  const indices = [[], []]
  let mesh, actor, secondary
  if (gnm) {
    const pack = decodePack(readFileSync('public' + resources[0]))
    const camera = new PerspectiveCamera()
    camera.position.set(0, 1.44, 2.5)
    const ctx = {
      root,
      camera,
      signal: new AbortController().signal,
      request() {},
      error(m) {
        throw Error(m)
      },
    }
    const g = createActor(ctx, pack, new Texture(), new Texture())
    actor = mountReal(ctx, async () => g)
    await new Promise((r) => setImmediate(r))
    actor.previewAppearance(wear({}, 'dress-garnet', plugins))
    secondary = (t) => {
      g.secondary(t, false)
      assert.equal(g.diagnostics().garment?.id, 'garnet')
    }
    mesh = g.root
    const seen = new Set()
    for (const [material, start, n] of pack.h.ranges) {
      if (!['patent', 'insole', 'shoeMetal'].includes(material)) continue
      for (const i of pack.triangles.subarray(start, start + n)) {
        if (seen.has(i) || pack.positions[i * 3 + 1] > 0.28) continue
        seen.add(i)
        indices[pack.positions[i * 3] > 0 ? 0 : 1].push(i)
      }
    }
  } else {
    const pilot = await mountedPilot(root)
    actor = pilot.actor
    mesh = root.getObjectByName('Legs')
    const skin = mesh.geometry.attributes.skinIndex
    for (let i = 0; i < skin.count; i++) {
      const name = mesh.skeleton.bones[skin.getX(i)].name
      if (/^(foot|ball)_[lr]$/.test(name)) indices[name.endsWith('_l') ? 0 : 1].push(i)
    }
  }
  assert.ok(indices.every((a) => a.length > 0))
  const director = new MotionDirector(
    {
      scene,
      actor: { active: true, call: (_, fn) => fn(actor) },
      position: () => ({ at: root.position.toArray(), yaw: root.rotation.y }),
      busy: () => false,
      request() {},
      cue() {},
      clear() {},
      reduced: false,
    },
    [],
  )
  const at = (i) => mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld)
  try {
    const results = { samplesPerShoe: indices.map((a) => a.length), actions: {} }
    for (const name of ['ajian-wave', 'ajian-jump', 'ajian-turn']) {
      const pack = motionPacks().find((p) => p.id === name)
      const start = await director.submit({
        id: name,
        op: 'clip',
        actorId: 'aiCompanion',
        v: 1,
        key: clipKey(pack),
        strength: 1,
      })
      assert.equal(start.event, 'started', JSON.stringify(start))
      const now = performance.now() / 1000
      const tracked = [],
        stats = {
          minMm: Infinity,
          maxAirMm: 0,
          plantErrorMm: 0,
          maxSlipMm: 0,
          supportRuns: [0, 0],
          landedSolesMm: [],
          frames: 0,
        }
      for (let i = 0; i < Math.round(pack.seconds * 60); i++) {
        const time = now + i / 60
        const state = director.step(time)
        if (!state.frame?.layers.length) continue
        actor.tick(time)
        secondary?.(time)
        root.updateMatrixWorld(true)
        const report = actor.motionReport()
        const heights = indices.map((values, k) => {
          let lowest = Infinity,
            id
          for (const j of values) {
            const y = at(j).y * 1000
            if (y < lowest) {
              lowest = y
              id = j
            }
          }
          if (report.support[k] || pack.mask === 'upperBody') {
            stats.plantErrorMm = Math.max(stats.plantErrorMm, Math.abs(lowest))
            if (!tracked[k]) {
              tracked[k] = { at: at(id).clone(), id }
              stats.supportRuns[k]++
            }
            const ref = tracked[k]
            const v = at(ref.id)
            stats.maxSlipMm = Math.max(
              stats.maxSlipMm,
              Math.hypot(v.x - ref.at.x, v.z - ref.at.z) * 1000,
            )
          } else tracked[k] = null
          return lowest
        })
        stats.frames++
        stats.minMm = Math.min(stats.minMm, ...heights)
        stats.maxAirMm = Math.max(stats.maxAirMm, Math.min(...heights))
        stats.landedSolesMm = heights
      }
      director.step(now + pack.seconds + 0.01)
      actor.tick(now + pack.seconds + 0.01)
      assert.equal(director.active(), false)
      assert.ok(
        stats.minMm >= -0.01 && stats.plantErrorMm < 0.01,
        name + ' ground: ' + JSON.stringify(stats),
      )
      assert.ok(
        stats.supportRuns.every((n) => n >= 1) && stats.maxSlipMm < 0.1,
        name + ' lock: ' + JSON.stringify(stats),
      )
      if (name === 'ajian-turn') assert.ok(stats.supportRuns.every((n) => n >= 2) && stats.maxAirMm < 1)
      if (name === 'ajian-jump')
        assert.ok(stats.maxAirMm > 100 && stats.landedSolesMm.every((n) => Math.abs(n) < 0.01))
      results.actions[name] = stats
      console.log(gnm ? 'GNM' : 'Pilot', name, JSON.stringify(stats))
    }
    return results
  } finally {
    director.dispose()
    actor.dispose()
  }
}
for (const [name, flag] of [
  ['gnm-real', true],
  ['anime-code', false],
])
  output.actors[name] = await make(flag)
writeFileSync(join(dir, 'surfaces.json'), JSON.stringify(output, null, 2) + '\n')
