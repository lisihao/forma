import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import * as T from 'three'
import { plugins, PluginRuntime } from '../src/plugins/catalog'
import type { ActorContext } from '../src/plugins/types'
import { chair } from '../src/motion/seats'
import type { MotionFrame } from '../src/motion/contracts'
import { seating } from '../plugins/world-coastal-valley/seats'
import { startingLooks } from '../plugins/actor-gnm-real/customize'
import { createActor } from '../plugins/actor-gnm-real/runtime'
import { decodePack, projectIdentity } from '../plugins/actor-gnm-real/pack'
import { bodySections, columns, expandRadially } from '../plugins/actor-gnm-real/sections'
import { colliders, gap } from '../plugins/actor-gnm-real/garment-contact'
import { gnrBinding } from '../plugins/actor-gnm-real/finish'
import { exposeFinishes } from '../plugins/actor-gnm-real/recipes'
import {
  garmentId,
  garmentSchema,
  garmentPlugin,
  houseSilk,
  wear,
} from '../plugins/actor-gnm-real/garment'
import garments from '../tools/garment/installed'

const raw = readFileSync('public/plugins/actor-gnm-real/gnm-bg3-pack.bin')
const pack = decodePack(raw)
const identity = (index: number, plus: number) =>
  expandRadially(pack, projectIdentity(pack, startingLooks[index].value.morphs), plus)
test('GNR1 chart measures the projected rest surface and radial growth', () => {
  assert.equal(createHash('sha256').update(raw).digest('hex'), gnrBinding.meshDigest)
  const a = bodySections(pack, identity(0, 0)),
    b = bodySections(pack, identity(0, 0.01))
  for (const height of [a.height, a.waist, 1.21]) {
    const d = b.torsoAt(height).rx - a.torsoAt(height).rx
    assert.ok(Math.abs(d - 0.01) < 0.00005)
  }
  for (const [fn, k] of [
    [a.armAt, 34],
    [a.legAt, 61],
  ] as const) {
    const h = identity(0, 0).joints[k * 3 + 1]
    const lo = fn(h - 1e-6),
      hi = fn(h + 1e-6)
    assert.ok(Math.abs(lo.rx - hi.rx) < 1e-5 && Math.abs(lo.rz - hi.rz) < 1e-5)
  }
  for (const [fn, h] of [
    [a.torsoAt, 1.14],
    [a.armAt, 1.325],
    [a.legAt, 0.48],
    [b.legAt, 0.63],
  ] as const) {
    const s = fn(h)
    assert.ok(s.rx > 0 && s.rz > 0 && s.allowance > 0)
    assert.ok(Math.abs(s.radius(0.4) - fn(h + 0.000001).radius(0.4)) < 0.0001)
    assert.ok(Math.abs(s.radius(0) - s.radius(2 * Math.PI)) < 1e-6)
  }
})
test('a garment folder contributes data and one removable tool, never executable content', async (t) => {
  const stop = exposeFinishes(() => ({ evening: true }))
  t.after(stop)
  const rt = new PluginRuntime()
  assert.throws(() => garmentSchema.parse({ ...houseSilk, run: 'eval()' }))
  assert.throws(() =>
    garmentSchema.parse({ ...houseSilk, bakedMotion: { url: 'https://example.com' } }),
  )
  assert.throws(() => garmentSchema.parse({ ...houseSilk, description: 'https://example.org/x' }))
  for (const g of garments) {
    const id = garmentId(g),
      tool = id + '.wear'
    assert.ok(rt.install(garmentPlugin(g)))
    assert.ok(rt.aiManifest().some((r) => r.tools.some((q) => q.id === tool)))
    assert.equal(
      await rt.invokeTool(
        tool,
        {},
        {
          allows: () => true,
          effect: (k, v) => {
            assert.equal(k, 'garment.preview')
            return v
          },
        },
      ),
      id,
    )
    assert.ok(rt.disable(id))
    assert.equal(rt.aiManifest().length, 0)
    assert.throws(() => wear(undefined, id, rt))
    assert.ok(rt.uninstall(id))
    assert.equal(rt.affordances.get(id), undefined)
  }
  rt.dispose()
})

test('real skinned panels clear the support volumes in standing, seated and both crossed poses', async (t) => {
  const scene = new T.Scene(),
    root = new T.Group(),
    camera = new T.PerspectiveCamera()
  scene.add(root)
  camera.position.set(0, 1.5, 2.6)
  const c = new AbortController()
  const actor = createActor(
    {
      root,
      camera,
      signal: c.signal,
      request() {},
      error(m: string) {
        assert.fail(m)
      },
    } as unknown as ActorContext,
    pack,
    new T.Texture(),
    new T.Texture(),
  )
  const body = actor.root
  root.add(body)
  const chairModel = chair(scene, seating[0])
  const seat = chairModel.sample('measurement')
  t.after(() => {
    actor.dispose()
    chairModel.dispose()
    c.abort()
  })
  for (const [name, value] of [
    ['location', new URL('http://127.0.0.1/')],
    ['__formaResource', async (path: string) => readFileSync('public' + path)],
  ] as const) {
    const was = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (was) Object.defineProperty(globalThis, name, was)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  const samples = []
  for (const [index, expand, label] of [
    [0, 0, 'flax'],
    [0, 0.01, 'flax+10mm'],
    [1, 0, 'ember'],
  ] as const) {
    const shape = bodySections(pack, identity(index, expand))
    const base = startingLooks[index].value
    for (const g of garments) {
      const id = garmentId(g)
      const look = { ...base, garments: { ...base.garments, radial: expand ? 'plus10' : 'standard' } }
      actor.paint(wear({ adapterData: { 'gnm-real': look } }, id, plugins))
      await actor.prepareMotion(['mesh-sitting-idle'], c.signal)
      const shell = body.getObjectByName('Bias cut · L1') as T.SkinnedMesh
      assert.ok(shell.visible && shell.skeleton === body.skeleton)
      for (const pose of ['standing', 'closed', 'crossL', 'crossR'] as const) {
        const stack = pose === 'crossL' || pose === 'crossR'
        const frame: MotionFrame | null =
          pose === 'standing'
            ? null
            : {
                epoch: 1,
                requestId: 'fit',
                phase: 'seated',
                u: 1,
                phaseS: 0,
                rootOwner: 'seat',
                seat,
                yaw: seating[0].yaw,
                root: seat.standWorldM,
                pose,
                goal: pose,
                seated: 1,
                hands: stack ? 'stack' : 'separate',
                base: { id: 'mesh-sitting-idle', weight: 1, tS: 0.45 },
                layers: [],
                swing: 1,
                travel: 0,
                stride: 0,
                mode: 'live',
                clearance: stack ? 1 : 0,
                ...(stack && { stack: { lower: pose === 'crossL' ? 'L' : 'R', lowerW: 1, upperW: 1 } }),
              }
        root.rotation.y = frame?.yaw ?? 0
        root.position.fromArray(frame?.root ?? [0, 0, 0])
        actor.setMotion(frame)
        actor.tick(1, null)
        actor.secondary(1, false)
        root.updateMatrixWorld(true)
        const guide = actor.diagnostics().garment!
        assert.equal(guide.nativeSatin, false)
        assert.equal(guide.method, 'L1')
        assert.ok(guide.minSignedClearanceMm! >= 0, JSON.stringify(guide))
        for (const key of [
          'chest',
          'waist',
          'strap',
          'hip',
          'thigh',
          'calf',
          ...(frame ? ['seat'] : []),
        ]) {
          const value = guide.gapMm![key]
          assert.ok(typeof value === 'number' && value >= 0, key)
        }
        // Independently resample the *drawn* geometry and the centres of
        // all triangle edges. A safe pair of vertices may straddle a knee.
        const set = colliders(body, shape, frame)
        const geometry = shell.geometry,
          idx = geometry.index!
        const pts = Array.from({ length: geometry.attributes.position.count }, (_, i) =>
          shell.getVertexPosition(i, new T.Vector3()),
        )
        // Find the turned edge by its weft coordinate. Measure the real
        // skinned ring so a single overstretched corner cannot hide behind
        // a collision-free result.
        const at = pts.findIndex((_, i) => geometry.attributes.uv.getY(i) === 0)
        assert.ok(at > 0)
        const hem = pts.slice(at, at + columns)
        const edges = hem.map((p, i) => new T.Vector3().subVectors(hem[(i + 1) % columns], p))
        const longestEdgeMm = 1000 * Math.max(...edges.map((e) => e.length()))
        const turnDeg = Math.max(
          ...edges.map((e, i) => T.MathUtils.radToDeg(e.angleTo(edges[(i + 1) % columns]))),
        )
        if (stack) {
          assert.ok(
            longestEdgeMm < 100 && turnDeg < 60,
            JSON.stringify({ label, pose, id, longestEdgeMm, turnDeg }),
          )
        }
        let min = Infinity,
          count = 0
        const sample = (p: T.Vector3) => {
          for (const b of set.bodies) min = Math.min(min, gap(p, b))
          min = Math.min(min, set.cushion(p))
          count++
        }
        pts.forEach(sample)
        const p = new T.Vector3()
        for (let i = 0; i < idx.count; i += 3) {
          const a = pts[idx.getX(i)],
            b = pts[idx.getX(i + 1)],
            c = pts[idx.getX(i + 2)]
          sample(p.lerpVectors(a, b, 0.5))
          sample(p.lerpVectors(a, c, 0.5))
          sample(p.lerpVectors(b, c, 0.5))
          sample(
            p
              .copy(a)
              .add(b)
              .add(c)
              .multiplyScalar(1 / 3),
          )
        }
        assert.ok(min >= 0, JSON.stringify({ label, pose, id, min }))
        samples.push({
          label,
          pose,
          id,
          measurements: count,
          hem: { longestEdgeMm, turnDeg },
          renderedCapsuleGapMm: min * 1000,
          ...guide,
        })
      }
    }
  }
  actor.setMotion(null)
  actor.tick(3, null)
  for (let i = 0; i <= 36; i++) actor.secondary(3 + i / 30, true)
  assert.ok(Math.abs(actor.diagnostics().garment!.tipMm) > 0.05)
  for (let i = 37; i < 130; i++) actor.secondary(3 + i / 30, false)
  assert.equal(actor.secondary(8, false), false)
  assert.equal(actor.diagnostics().garment!.tipMm, 0)
  if (process.env.FORMA_GARMENT_EVIDENCE)
    writeFileSync(
      process.env.FORMA_GARMENT_EVIDENCE,
      JSON.stringify({ meshDigest: gnrBinding.meshDigest, samples }, null, 2),
    )
})
