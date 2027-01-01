import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import * as THREE from 'three'
import type { ActorContext } from '../../src/plugins/types'
import type { HabitatView } from '../../src/composer/habitat'
import { mountReal, resources } from './index'
import { morphGroups, startingLooks } from './customize'
import { decodePack, express, projectIdentity } from './pack'
import { createActor } from './runtime'
import { Spring } from './motion'
import { poreMap } from './complexion'

const bytes = readFileSync(new URL('../../public' + resources[0], import.meta.url))
const pack = decodePack(bytes)
const ids = (name: string) => {
  const [, i, n] = pack.h.ranges.find((r) => r[0] === name)!
  return [...new Set(pack.triangles.slice(i, i + n))]
}
const point = (points: Float32Array, i: number) => new THREE.Vector3().fromArray(points, 3 * i)
test('both outfits omit the underlying trunk and keep a covered hosiery surface', () => {
  assert.ok(bytes.length <= 4500000)
  assert.ok(gzipSync(bytes, { level: 9 }).length <= 3500000)
  assert.throws(() => decodePack(bytes.subarray(0, bytes.length - 3)))
  const copy = Uint8Array.from(bytes)
  copy[0] = 0
  assert.throws(() => decodePack(copy))
  assert.equal(pack.h.bones.length, 88)
  assert.equal(pack.h.parents.length, 64)
  const twisted = new Set<number>()
  for (let i = 0; i < pack.weights.length; i++) {
    if (pack.weights[i] > 0 && pack.indices[i] >= 64) twisted.add(pack.indices[i])
  }
  assert.equal(twisted.size, 24)
  const hosiery = new Set(ids('hosiery'))
  for (let i = 0; i < pack.h.skin; i++) {
    const { x, y } = point(pack.positions, i)
    assert.ok(y > 1.265 || (Math.abs(x) > 0.13 && y > 0.8) || hosiery.has(i))
    if (hosiery.has(i)) assert.ok(y < 0.706)
  }
  for (const name of ['satin', 'patent', 'shoulders', 'hosiery']) assert.ok(ids(name).length > 500)
  for (const name of ['knit', 'leather', 'slacks']) {
    const section = ids(name)
    assert.ok(section.length > 500)
    assert.ok(section.every((i) => i >= pack.h.skin))
  }
  assert.deepEqual(
    morphGroups.flatMap((g) => g.sliders.map((f) => f.id)),
    pack.dials.map((d) => d.name),
  )
  assert.deepEqual([pack.h.lower.length, pack.h.upper.length], [2, 2])
  assert.equal(pack.deltas.length, pack.dials.length * 64 * 3)
})
test('the open throat exposes continuous hosiery, while the toe box covers the stocking', () => {
  const actor = scene().make()
  actor.paint({})
  actor.tick(1, null)
  const mesh = actor.root
  const ankle = mesh.skeleton.bones[62]
  const pivot = ankle.getWorldPosition(new THREE.Vector3())
  const level = new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.563)
    .multiply(ankle.getWorldQuaternion(new THREE.Quaternion()).invert())
  const local = (i: number) =>
    mesh.localToWorld(mesh.getVertexPosition(i, new THREE.Vector3())).sub(pivot).applyQuaternion(level)
  // Probe the actual skinned instep along the length of the shoe.
  // Checking only the lowest shoe vertex would accept a solid lid.
  const top = (name: string, z: number) => {
    const [, start, count] = pack.h.ranges.find((r) => r[0] === name)!
    const ray = new THREE.Ray(new THREE.Vector3(0, 0.08, z), new THREE.Vector3(0, -1, 0))
    const hit = new THREE.Vector3()
    let h = -Infinity
    for (let i = start; i < start + count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((n) => local(pack.triangles[i + n]))
      if (ray.intersectTriangle(a, b, c, false, hit)) h = Math.max(h, hit.y)
    }
    return h
  }
  for (const z of [0.045, 0.055, 0.08, 0.1]) {
    const instep = top('hosiery', z)
    assert.ok(Number.isFinite(instep) && instep > top('insole', z) + 0.01 && instep > top('patent', z))
  }
  const toe = top('hosiery', 0.132)
  assert.ok(Number.isFinite(toe) && top('patent', 0.132) > toe && toe > top('insole', 0.132))
  actor.dispose()
})

test('each semantic identity updates mirrored vertices and its own joint projection, including both eye pivots', () => {
  const shell = ids('cornea')
  const list = pack.dials.map((d) => d.name)
  const pivotOffsets = (v: ReturnType<typeof projectIdentity>) =>
    [6, 7].map((j) => {
      const globe = shell.filter((i) => pack.positions[3 * i] > 0 === (j === 6))
      const avg = new THREE.Vector3()
      for (const i of globe) avg.add(point(v.rest, i))
      return avg.divideScalar(globe.length).sub(point(v.joints, j))
    })
  const base = projectIdentity(pack, {}),
    offsets = pivotOffsets(base)
  let max = 0
  for (const name of list)
    for (const weight of [-1, -0.5, 0.5, 1]) {
      const value = projectIdentity(pack, { [name]: weight })
      assert.ok(
        value.rest.some((n, i) => Math.abs(n - base.rest[i]) > 0.0005),
        name,
      )
      assert.ok(value.joints.some((n, i) => Math.abs(n - base.joints[i]) > 1e-6))
      for (const [i, current] of pivotOffsets(value).entries())
        max = Math.max(max, offsets[i].distanceTo(current))
      for (let i = 0; i < pack.pairs.length; i += 2) {
        const l = 3 * pack.pairs[i],
          r = 3 * pack.pairs[i + 1],
          p = value.rest
        if (
          Math.abs(p[l] + p[r]) > 1e-6 ||
          Math.abs(p[l + 1] - p[r + 1]) > 1e-6 ||
          Math.abs(p[l + 2] - p[r + 2]) > 1e-6
        )
          assert.fail(name + ' split the mirror')
      }
    }
  for (const look of startingLooks) {
    const v = projectIdentity(pack, look.value.morphs)
    for (const [i, current] of pivotOffsets(v).entries())
      max = Math.max(max, offsets[i].distanceTo(current))
  }
  assert.ok(max < 0.0002, 'cornea centre drift: ' + max)
  const tall = projectIdentity(pack, { height: 1 })
  assert.ok(tall.joints[5 * 3 + 1] - base.joints[5 * 3 + 1] > 0.06)
  const garment = ids('knit')
  const width = (v: Float32Array) =>
    Math.max(
      ...garment
        .filter((i) => v[i * 3 + 1] > 1.05 && v[i * 3 + 1] < 1.13 && Math.abs(v[i * 3]) < 0.2)
        .map((i) => v[i * 3]),
    )
  assert.ok(width(base.rest) - width(projectIdentity(pack, { waistCurve: 1 }).rest) > 0.005)
})
test('independent lids, pupils, real teeth and a four-channel periodic pore field', () => {
  const p = pack.positions,
    out = p.slice()
  const [l, r] = pack.h.upper.map((ring) => ring[5])
  for (const [name, i, j] of [
    ['blinkL', l, r],
    ['blinkR', r, l],
  ] as const) {
    express(pack, p, out, { [name]: 1 })
    assert.ok(p[i * 3 + 1] - out[i * 3 + 1] > 0.004)
    assert.ok(Math.abs(p[j * 3 + 1] - out[j * 3 + 1]) < 0.00045)
  }
  express(pack, p, out, { jawOpen: 1 })
  const teeth = ids('teeth'),
    dy = teeth.map((i) => out[3 * i + 1] - p[3 * i + 1])
  assert.ok(
    dy.filter((y) => y < -0.006).length > 700 && dy.filter((y) => Math.abs(y) < 1e-6).length > 700,
  )
  express(pack, p, out, { pupils_000: 1 })
  assert.ok(ids('eye').some((i) => point(out, i).distanceTo(point(p, i)) > 0.0005))
  assert.ok(ids('cornea').every((i) => point(out, i).distanceTo(point(p, i)) < 0.00001))
  const tile = poreMap(64)
  const arr = tile.image.data as Uint8Array
  for (let c = 0; c < 4; c++) assert.ok(new Set(arr.filter((_, i) => i % 4 === c)).size > 20)
  tile.dispose()
})
function scene() {
  const root = new THREE.Group(),
    camera = new THREE.PerspectiveCamera()
  camera.position.set(0, 1.62, 2.8)
  const controller = new AbortController()
  const ctx = {
    root,
    camera,
    signal: controller.signal,
    request() {},
    ready() {},
    error(message: string) {
      assert.fail(message)
    },
  } as unknown as ActorContext
  const make = () => createActor(ctx, pack, new THREE.Texture(), new THREE.Texture())
  return { root, controller, ctx, make }
}
test('finite critically damped motion, dressed hot swaps, spatial point and deterministic release', async () => {
  const spring = new Spring()
  for (let i = 0; i < 100; i++) assert.ok(spring.step(1, 13, 1 / 60) <= 1)
  assert.ok(spring.x > 0.999)
  const { ctx, controller, root, make } = scene()
  const a = mountReal(ctx, async () => make())
  a.update({ guide: { pose: { x: 0, z: 0, yaw: Math.PI } }, spec: { character: {} } } as HabitatView)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(a.pendingFrame?.(), false)
  assert.equal(root.children.length, 1)
  const mesh = root.children[0] as THREE.SkinnedMesh
  assert.equal(mesh.skeleton.bones.length, 88)
  for (const preset of startingLooks) {
    a.previewAppearance?.({ adapterData: { 'gnm-real': preset.value } })
    assert.ok(a.head!()!.y > 1.39)
    assert.ok(mesh.skeleton.bones.every((b) => b.matrixWorld.elements.every(Number.isFinite)))
  }
  a.previewAppearance?.(undefined)
  const end = new THREE.Vector3(-0.41, 1.23, 0.42)
  const before = a.fingertip!()!.distanceTo(end)
  a.perform!({
    intent: 'point',
    id: 'sample',
    startedAt: 20,
    durationMs: 2500,
    target: () => end.clone(),
  })
  a.tick!(21.1)
  assert.ok(a.fingertip!()!.distanceTo(end) < Math.min(0.014, before * 0.1))
  a.perform!(null)
  controller.abort()
  a.dispose()
  assert.equal(root.children.length, 0)
  const b = scene()
  let resolve!: (actor: ReturnType<typeof createActor>) => void
  const suspended = mountReal(
    b.ctx,
    () =>
      new Promise((r) => {
        resolve = r
      }),
  )
  const late = b.make()
  let disposed = 0
  late.root.geometry.addEventListener('dispose', () => disposed++)
  suspended.dispose()
  resolve(late)
  await new Promise((r) => setImmediate(r))
  assert.equal(disposed, 1)
  assert.equal(b.root.children.length, 0)
})

test('the clothed actor always renders exactly one silhouette and preserves both planted shoes', () => {
  const { ctx, make, root } = scene()
  const actor = make()
  root.add(actor.root)
  const mesh = actor.root
  const pos = mesh.geometry.getAttribute('position')
  for (const item of startingLooks)
    for (const cut of ['evening', 'day']) {
      actor.paint({
        adapterData: { 'gnm-real': { ...item.value, garments: { ...item.value.garments, cut } } },
      })
      actor.tick(2.8, null)
      assert.equal(actor.diagnostics().outfit, cut)
      const visible = (name: string) =>
        mesh.material[pack.h.ranges.findIndex((r) => r[0] === name)].visible
      assert.equal(visible('satin'), cut === 'evening')
      assert.equal(visible('patent'), visible('hosiery'))
      assert.equal(visible('insole'), visible('patent'))
      assert.equal(visible('knit'), !visible('satin'))
      assert.equal(visible('slacks'), visible('knit'))
      const shoes =
        cut === 'evening' ? [...ids('patent'), ...ids('insole'), ...ids('shoeMetal')] : ids('leather')
      const floors = [Infinity, Infinity]
      const patches = Array(4).fill(Infinity)
      const ankles = [58, 62].map((k) => mesh.skeleton.bones[k].getWorldPosition(new THREE.Vector3()))
      for (const i of shoes) {
        const side = pos.getX(i) < 0 ? 0 : 1
        const v = mesh.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(pos, i))
        floors[side] = Math.min(floors[side], v.y)
        const patch = 2 * side + Number(v.z - ankles[side].z > 0.035)
        patches[patch] = Math.min(patches[patch], v.y)
      }
      if (cut === 'evening')
        assert.ok(
          patches.every((y) => Math.abs(y) < 0.00001),
          JSON.stringify([item.id, patches]),
        )
      assert.ok(
        floors.every((y) => Math.abs(y) < 0.001),
        JSON.stringify([item.id, cut, floors]),
      )
    }
  ctx.root.remove(mesh)
  actor.dispose()
})

test('four fitted looks share a relaxed stance, tucked thumbs, short wrist twists and soft satin', () => {
  const { root, make } = scene()
  const actor = make()
  root.add(actor.root)
  const mesh = actor.root
  const bones = mesh.skeleton.bones
  const at = (i: number) => bones[i].getWorldPosition(new THREE.Vector3())
  const shoulders = ids('shoulders')
  const positions = mesh.geometry.getAttribute('position')
  const satin = mesh.material[
    pack.h.ranges.findIndex((r) => r[0] === 'satin')
  ] as THREE.MeshPhysicalMaterial
  assert.ok(
    satin.metalness <= 0.08 && satin.roughness >= 0.32 && satin.roughness <= 0.42 && satin.sheen > 0,
  )
  for (const look of startingLooks) {
    actor.paint({ adapterData: { 'gnm-real': look.value } })
    actor.tick(3, null)
    const right = at(9),
      left = at(33)
    assert.ok(right.y < at(8).y && left.y < at(32).y)
    assert.ok((right.y - left.y) * (at(56).y - at(60).y) < 0)
    const cap = shoulders
      .map((i) => mesh.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(positions, i)))
      .filter((p) => p.y > Math.min(left.y, right.y) - 0.019 && p.y < Math.max(left.y, right.y) + 0.085)
    const width = Math.max(...cap.map((p) => p.x)) - Math.min(...cap.map((p) => p.x))
    assert.ok(width > 0.33 && width < 0.42, look.id + ' shoulder span ' + width)
    assert.ok(at(58).z - at(62).z > 0.1 && at(57).z > at(58).z)
    for (const wrist of [11, 35]) {
      assert.ok(at(wrist + 4).distanceTo(at(wrist + 5)) < 0.052)
      assert.ok(at(wrist + 8).y < at(wrist + 5).y - 0.06)
      assert.ok(at(wrist + 16).y < at(wrist + 13).y - 0.045)
    }
    for (const b of bones.filter((b) => b.name.includes('elbow_twist'))) {
      assert.ok(b.quaternion.angleTo(new THREE.Quaternion()) < 0.86)
    }
  }
  actor.dispose()
})
