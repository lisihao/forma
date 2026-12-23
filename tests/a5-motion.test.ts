import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { GnmActor, restPose } from '../src/spatial/gnm'
import { GuideMotion, perform, type MotionScene } from '../src/spatial/motion'
import { samples } from '../src/home/selection'
import { walk } from '../src/spatial/approach'
import type { Actor } from '../src/spatial/interior'
import type { Point } from '../src/spatial/floor'
const raw = readFileSync('public/guide/lin.fgm')
const asset = () => raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer
const model = () => new GnmActor(asset())
const d = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
const diff = (a: Float32Array, b: Float32Array) => {
  let max = 0,
    count = 0
  for (let i = 0; i < a.length; i++) {
    const v = Math.abs(a[i] - b[i])
    if (v > 1e-6) count++
    max = Math.max(max, v)
  }
  return { max, count }
}
const room = { w: 7, d: 7, clearance: 0.9, route: [], obstacles: [] }
const eye = { x: 3.5, y: 1.5, z: 0 }
const catalogue = samples()
function setup(index: number, yaw: number) {
  const entry = catalogue[index]
  assert.ok(entry.model)
  const a: Actor = { owner: 1, pose: { x: 3.5, z: 3.5, yaw }, model: entry.model, alert: false }
  const from = { x: 3.5 + 2.2 * Math.sin(yaw), z: 3.5 - 2.2 * Math.cos(yaw) }
  const scene: MotionScene = { room, actors: [a], eye, revision: 1 }
  const motion = new GuideMotion(scene, from, 0)
  return { a, from, scene, motion }
}
function reach(motion: GuideMotion, phase: string, start = 0) {
  for (let i = 0; i < 500; i++) {
    const t = start + i * 0.025,
      f = motion.frame(t)
    if (f.phase === phase) return { t, f }
  }
  throw Error(`phase ${phase} not reached`)
}
test('dressed asset decodes, deforms and returns to its initial pose', () => {
  const actor = model(),
    p = restPose({ x: 2, z: 2 })
  const initial = actor.pose(p),
    rest = actor.mesh.positions.slice()
  assert.ok(rest.length > 100 && actor.mesh.indices.length > 100)
  assert.ok(Number.isFinite(initial.top) && initial.top > 1.3 && initial.top < 2.2)
  actor.pose({ ...p, walking: 1, cycle: 0.25, face: { smile: 1 } })
  const change = diff(rest, actor.mesh.positions)
  assert.ok(change.count > 100 && change.max > 0.03, JSON.stringify(change))
  actor.pose(p)
  assert.ok(diff(rest, actor.mesh.positions).max < 1e-6)
  actor.pose({ ...p, face: { smile: 1 } })
  const expression = diff(rest, actor.mesh.positions)
  assert.ok(expression.count > 0 && expression.max > 1e-5, `expression ${JSON.stringify(expression)}`)
  actor.pose(p)
  assert.ok(diff(rest, actor.mesh.positions).max < 1e-6)
  assert.throws(() => actor.pose({ ...p, walking: NaN }))
})
test('invalid and truncated assets fail before animation', () => {
  assert.throws(() => new GnmActor(new ArrayBuffer(12)))
  assert.throws(() => new GnmActor(asset().slice(0, 100)))
  const bad = asset()
  new DataView(bad).setUint32(4, 999999, true)
  assert.throws(() => new GnmActor(bad))
  const corrupt = asset()
  new Uint8Array(corrupt)[0] = 0
  assert.throws(() => new GnmActor(corrupt))
  const weights = asset(),
    v = new DataView(weights),
    n = v.getUint32(4, true),
    metadata = JSON.parse(new TextDecoder().decode(new Uint8Array(weights, 8, n)))
  let cursor = 8 + n
  const skip = (bytes: number) => {
    cursor = (cursor + 3) & ~3
    const start = cursor
    cursor += bytes
    return start
  }
  skip(metadata.vertices * 3 * 4)
  skip(metadata.triangles * 3 * 2)
  skip(metadata.vertices * 3)
  skip(metadata.vertices * 3 * 2)
  skip(metadata.vertices * 4)
  const weightStart = skip(metadata.vertices * 4)
  new Uint8Array(weights)[weightStart] ^= 1
  assert.throws(() => new GnmActor(weights), /权重/)
})
test('walking feet alternate support without penetrating the floor', () => {
  const actor = model(),
    p = restPose({ x: 2, z: 2 })
  let high = 0,
    low = Infinity,
    maxSupport = 0
  for (let i = 0; i <= 20; i++) {
    const c = actor.pose({ ...p, walking: 1, cycle: i / 20 })
    low = Math.min(low, ...c.footMin)
    high = Math.max(high, ...c.footMin)
    maxSupport = Math.max(maxSupport, Math.min(...c.footMin))
  }
  assert.ok(low > -0.015, `foot penetration ${low}`)
  assert.ok(maxSupport < 0.015, `both feet airborne ${maxSupport}`)
  assert.ok(high > 0.015, `no foot lift ${high}`)
})
for (const index of [0, 1])
  for (const yaw of [0, Math.PI / 2])
    test(`catalogue ${catalogue[index].item.name} yaw ${yaw}: walk, sit and rise`, () => {
      const { motion, from } = setup(index, yaw),
        actor = model()
      motion.act('sit', 1, 0)
      const samples = [] as { t: number; f: ReturnType<GuideMotion['frame']> }[]
      for (let i = 0; i < 400; i++) {
        const t = i * 0.025,
          f = motion.frame(t)
        samples.push({ t, f })
        if (f.phase === 'seated') break
      }
      const last = samples.at(-1)!
      assert.equal(last.f.phase, 'seated')
      assert.ok(last.f.target)
      const target = last.f.target!,
        seated = actor.pose(last.f.pose)
      assert.ok(
        Math.abs(seated.seatedMin - target.surface.y) < 0.015,
        `seat error ${seated.seatedMin - target.surface.y}`,
      )
      assert.ok(
        seated.footMin.every((y) => Math.abs(y) < 0.015),
        `feet ${seated.footMin}`,
      )
      assert.ok(d(from, target.front) > 0.2)
      const moving = samples.filter(({ f }) => f.phase === 'walking'),
        mid = moving.filter(({ f }) => f.pose.walking > 0.9)
      assert.ok(mid.length > 3)
      for (let i = 1; i < mid.length; i++) {
        const speed = d(mid[i - 1].f.pose.origin, mid[i].f.pose.origin) / (mid[i].t - mid[i - 1].t)
        assert.ok(speed > 0.6 && speed < 1.3, `speed ${speed}`)
        const a = mid[i - 1].f.pose.origin,
          b = mid[i].f.pose.origin,
          heading = Math.atan2(b.x - a.x, a.z - b.z)
        const mismatch = Math.abs(
          Math.atan2(Math.sin(heading - mid[i].f.pose.yaw), Math.cos(heading - mid[i].f.pose.yaw)),
        )
        assert.ok(mismatch < 0.6, `heading mismatch ${mismatch}`)
        const delta = Math.atan2(
          Math.sin(mid[i].f.pose.yaw - mid[i - 1].f.pose.yaw),
          Math.cos(mid[i].f.pose.yaw - mid[i - 1].f.pose.yaw),
        )
        assert.ok(Math.abs(delta) < 0.6, `yaw jump ${delta}`)
      }
      for (const { f } of samples.filter(({ f }, i) => f.phase === 'sitting' && i % 8 === 0)) {
        const contact = actor.pose(f.pose)
        assert.ok(
          contact.footMin.every((y) => y > -0.015),
          `transition foot penetration ${contact.footMin}`,
        )
      }
      for (let i = 1; i < samples.length; i++)
        if (samples[i - 1].f.phase !== samples[i].f.phase) {
          const prev = actor.pose(samples[i - 1].f.pose),
            next = actor.pose(samples[i].f.pose)
          assert.ok(
            Math.abs(prev.hips.y - next.hips.y) < 0.04,
            `transition hip jump ${prev.hips.y - next.hips.y}`,
          )
          assert.ok(d(prev.hips, next.hips) < 0.08)
        }
      motion.act('stand', 1, last.t)
      const rising = motion.frame(last.t + 0.1)
      assert.equal(rising.phase, 'rising')
      const up = reach(motion, 'standing', last.t + 0.1)
      const stand = actor.pose(up.f.pose)
      assert.ok(stand.footMin.every((y) => Math.abs(y) < 0.015))
      assert.equal(up.f.pose.sit, 0)
      assert.ok(d(up.f.pose.origin, target.front) < 1e-8)
    })
test('speech animates face and recovers after speech without accumulation', () => {
  const actor = model(),
    eye = { x: 2, y: 1.6, z: 0 },
    pose = () => restPose({ x: 2, z: 2 })
  const a = pose()
  perform(a, eye, 1, { start: 0, until: 4, affect: 'delighted' })
  actor.pose(a)
  const first = actor.mesh.positions.slice()
  const b = pose()
  perform(b, eye, 1.2, { start: 0, until: 4, affect: 'delighted' })
  actor.pose(b)
  assert.ok(diff(first, actor.mesh.positions).max > 1e-4)
  assert.ok(Math.abs((a.face.open ?? 0) - (b.face.open ?? 0)) > 0.001)
  const recovered = pose()
  perform(recovered, eye, 5, { start: 0, until: 4, affect: 'delighted' })
  assert.equal(recovered.speak, 0)
  assert.equal(recovered.face.concern, 0)
  actor.pose(a)
  assert.ok(diff(first, actor.mesh.positions).max < 1e-6)
})
test('stopping during sitting preserves pose rather than snapping to seated', () => {
  const { motion } = setup(0, 0)
  motion.act('sit', 1, 0)
  const start = reach(motion, 'sitting').t,
    t = start + 0.6,
    before = motion.frame(t),
    actor = model(),
    b = actor.pose(before.pose)
  assert.ok(before.pose.sit > 0.35 && before.pose.sit < 0.9)
  motion.act('stop', 1, t)
  const after = motion.frame(t),
    a = actor.pose(after.pose)
  const dy = Math.abs(a.hips.y - b.hips.y),
    dx = d(a.hips, b.hips)
  assert.ok(
    dy < 0.04 && dx < 0.04,
    `stop snaps hips horizontally ${dx.toFixed(3)} m, vertically ${dy.toFixed(3)} m; sit ${before.pose.sit.toFixed(3)} -> ${after.pose.sit.toFixed(3)}`,
  )
})
test('revision change interrupts stale target and relocates to a safe stand', () => {
  const { motion, scene } = setup(0, 0)
  motion.act('sit', 1, 0)
  const t = reach(motion, 'sitting').t + 0.3,
    old = motion.frame(t)
  const changed = { ...scene, revision: 2, actors: [] }
  motion.update(changed, t)
  const after = motion.frame(t)
  assert.equal(after.revision, 2)
  assert.equal(after.phase, 'standing')
  assert.equal(after.target, undefined)
  assert.equal(walk(changed.room, changed.actors, after.pose.origin, after.pose.origin).kind, 'path')
  assert.ok(old.target)
})
test('unreachable seat is rejected without starting a partial action', () => {
  const { scene, from } = setup(0, 0)
  const r = { ...scene.room, obstacles: [{ x: 3.5, z: 2, w: 7, d: 0.4, yaw: 0 }] }
  const m = new GuideMotion({ ...scene, room: r }, from, 0)
  assert.throws(() => m.act('sit', 1, 0))
  assert.equal(m.frame(0.1).phase, 'standing')
})

test('an obstruction with a new revision cancels the old route', () => {
  const { motion, scene } = setup(0, 0)
  motion.act('sit', 1, 0)
  const before = motion.frame(0.8)
  assert.equal(before.phase, 'walking')
  const obstacle = { x: before.pose.origin.x, z: before.pose.origin.z, w: 0.7, d: 0.7, yaw: 0 }
  const revised = { ...scene, revision: 2, room: { ...room, obstacles: [obstacle] } }
  motion.update(revised, 0.8)
  const after = motion.frame(0.8)
  assert.equal(after.revision, 2)
  assert.equal(after.phase, 'standing')
  assert.equal(after.target, undefined)
  assert.equal(walk(revised.room, revised.actors, after.pose.origin, after.pose.origin).kind, 'path')
  assert.equal(motion.frame(10).phase, 'standing')
})
test('stop walking holds position and does not resume the old route', () => {
  const { motion } = setup(0, 0)
  motion.act('sit', 1, 0)
  const before = motion.frame(0.8)
  assert.equal(before.phase, 'walking')
  motion.act('stop', 1, 0.8)
  const now = motion.frame(0.8),
    later = motion.frame(10)
  assert.equal(now.phase, 'standing')
  assert.equal(later.phase, 'standing')
  assert.ok(d(now.pose.origin, before.pose.origin) < 1e-8)
  assert.ok(d(later.pose.origin, now.pose.origin) < 1e-8)
})
test('stop while rising reverses continuously back to the seat', () => {
  const { motion } = setup(0, 0)
  motion.act('sit', 1, 0)
  const seated = reach(motion, 'seated'),
    t = seated.t + 0.45
  motion.act('stand', 1, seated.t)
  const before = motion.frame(t)
  assert.equal(before.phase, 'rising')
  motion.act('stop', 1, t)
  const after = motion.frame(t)
  assert.ok(Math.abs(after.pose.sit - before.pose.sit) < 1e-9)
  assert.ok(d(after.pose.origin, before.pose.origin) < 1e-9)
  assert.equal(reach(motion, 'seated', t).f.pose.sit, 1)
})
test('repeated stop while returning to support does not restart sitting', () => {
  const { motion } = setup(0, 0)
  motion.act('sit', 1, 0)
  const t = reach(motion, 'sitting').t + 0.6
  motion.act('stop', 1, t)
  const first = motion.frame(t)
  assert.equal(first.phase, 'rising')
  motion.act('stop', 1, t)
  const repeated = motion.frame(t)
  assert.equal(repeated.phase, 'rising')
  assert.equal(reach(motion, 'standing', t).f.pose.sit, 0)
})

test('in every sample room approach the planted ankle remains fixed through turns and strides', async () => {
  const { sunroom, preferred } = await import('../src/home/sunroom')
  const { hostSpot } = await import('../src/home/frame')
  const actor = model()
  for (const item of catalogue) {
    const sofa: Actor = { owner: 1, alert: false, model: item.model!, pose: preferred(sunroom, item) }
    const motion = new GuideMotion(
      { room: sunroom.room, actors: [sofa], eye: { x: 2.72, y: 1.52, z: -2.5 }, revision: 1 },
      hostSpot(sunroom),
    )
    motion.act('sit', 1, 0)
    let support = 0,
      changed = 0
    let previous: ReturnType<GuideMotion['frame']> | undefined
    let contacts: ReturnType<GnmActor['pose']> | undefined
    for (let i = 0; i < 360; i++) {
      const frame = motion.frame(i / 60)
      if (frame.phase !== 'walking') break
      const next = actor.pose(frame.pose)
      assert.ok(frame.pose.feet?.some((f) => f.planted))
      assert.ok(next.footMin.every((y) => y > -0.015) && Math.min(...next.footMin) < 0.015)
      for (let k = 0; k < 2; k++) {
        if (!previous?.pose.feet || !contacts) continue
        if (previous.pose.feet[k].planted !== frame.pose.feet![k].planted) changed++
        if (!previous.pose.feet[k].planted || !frame.pose.feet![k].planted) continue
        support++
        const drift = d(contacts.ankles[k], next.ankles[k])
        assert.ok(drift < 0.001, item.item.id + ' · planted ankle moved ' + drift + ' m')
        assert.ok(Math.abs(next.hips.y - contacts.hips.y) < 0.015)
      }
      previous = frame
      contacts = next
    }
    assert.ok(support > 10 && changed >= 3)
    const seated = reach(motion, 'seated', previous!.pose.time)
    const final = actor.pose(seated.f.pose)
    assert.ok(Math.abs(final.seatedMin - seated.f.target!.surface.y) < 0.015)
    assert.ok(final.footMin.every((y) => Math.abs(y) < 0.015))
  }
})

test('directing a person to a floor point validates the whole route before rising', () => {
  const { motion, from } = setup(0, 0)
  motion.go({ kind: 'seat', owner: 1 }, 0)
  const seated = reach(motion, 'seated')
  assert.throws(() => motion.go({ kind: 'floor', at: { x: 3.5, z: 3.5 } }, seated.t), /无法走到/)
  assert.equal(motion.frame(seated.t + 0.5).phase, 'seated')
  motion.go({ kind: 'floor', at: from }, seated.t + 0.6)
  assert.equal(motion.frame(seated.t + 0.7).phase, 'rising')
  const back = reach(motion, 'walking', seated.t + 0.7)
  const done = reach(motion, 'standing', back.t)
  assert.ok(d(from, done.f.pose.origin) < 0.001)
})
test('stopping a directed departure discards the old walking destination', () => {
  const { motion, from } = setup(0, 0)
  motion.act('sit', 1, 0)
  const seated = reach(motion, 'seated')
  motion.go({ kind: 'floor', at: from }, seated.t)
  motion.act('stop', 1, seated.t + 0.4)
  assert.equal(motion.frame(seated.t + 15).phase, 'seated')
})

test('an engaged face can still blink, and leaving close-up returns to a sleeping room', () => {
  const { motion } = setup(0, 0)
  assert.equal(motion.frame(8).live, false)
  let blink = 0
  for (let t = 8; t < 14; t += 0.025) {
    const f = motion.frame(t, true)
    assert.equal(f.live, true)
    blink = Math.max(blink, f.pose.face.blink ?? 0)
  }
  assert.ok(blink > 0.86)
  assert.equal(motion.frame(14.1).live, true)
  assert.equal(motion.frame(16).live, false)
  assert.equal(motion.frame(16).pose.face.open, 0.015)
})
