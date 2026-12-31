import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { bladeLayout, shadeSamples } from '../plugins/widget-facade/shade'
import { facadeSchema, type FacadeConfig } from '../plugins/widget-facade/model'
import { solarTime } from '../plugins/world-coastal-valley/sky'

const west = facadeSchema.parse({ angle: 7, width: 2400, radius: 160, pitch: 160 })
const east = facadeSchema.parse({ angle: -7, width: 1700, radius: 320, pitch: 160 })
const eye: [number, number, number] = [-1.03, 1.35, 1.09]

test('blades are positioned consistently with facade pitch and dimensions', () => {
  for (const c of [west, east]) {
    const blades = bladeLayout(c)
    const w = c.width / 1000,
      width = w * 0.36,
      n = Math.max(2, Math.ceil(width / (c.pitch / 1000)))
    const spacing = width / n,
      left = w / 2 - width - 0.045
    assert.equal(blades.length, n)
    for (const [i, b] of blades.entries()) {
      assert.ok(Math.abs(b.x - (left + (i + 0.5) * spacing)) < 1e-12)
      assert.equal(b.y, 0.3 + 0.18 + 2.35 / 2)
      assert.equal(b.z, 0.23 / 2 + 0.11)
      assert.equal(b.width, Math.min(0.052, spacing * 0.32))
      assert.equal(b.depth, Math.min(0.12, spacing * 0.9))
      assert.equal(b.height, 2.35 - 0.12)
    }
  }
})

// Independent oracle uses Three's ray/box intersection and an explicit rounded
// opening formula. It does not call the production CSG field or slab algorithm.
function oracle(c: FacadeConfig, minutes: number, angle: number) {
  const solar = solarTime(minutes),
    yaw = THREE.MathUtils.degToRad(c.angle)
  const sun = solar.direction
    .clone()
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw)
    .normalize()
  const width = c.width / 1000,
    strip = 0.36 * width
  const center = width / 2 - strip / 2 - 0.045,
    left = center - strip / 2,
    h = 2.35,
    cy = 0.3 + 0.18 + h / 2
  const count = Math.max(2, Math.ceil(strip / (c.pitch / 1000))),
    step = strip / count
  const bladeWidth = Math.min(0.052, step * 0.32),
    bladeDepth = Math.min(0.12, step * 0.9)
  const box = new THREE.Box3(
    new THREE.Vector3(-bladeWidth / 2, -(h - 0.12) / 2, -bladeDepth / 2),
    new THREE.Vector3(bladeWidth / 2, (h - 0.12) / 2, bladeDepth / 2),
  )
  const inverses = Array.from({ length: count }, (_, i) =>
    new THREE.Matrix4()
      .compose(
        new THREE.Vector3(left + (i + 0.5) * step, cy, 0.225),
        new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          THREE.MathUtils.degToRad(angle),
        ),
        new THREE.Vector3(1, 1, 1),
      )
      .invert(),
  )
  const covered = (origin: THREE.Vector3, direction: THREE.Vector3, max: number) =>
    inverses.some((matrix) => {
      const ray = new THREE.Ray(origin.clone(), direction.clone()).applyMatrix4(matrix)
      const hit = ray.intersectBox(box, new THREE.Vector3())
      return hit !== null && hit.distanceTo(ray.origin) <= max + 1e-8
    })
  const through = (origin: THREE.Vector3, direction: THREE.Vector3) => {
    for (const z of [0.115 - 0.00001, 0, -0.115 + 0.00001]) {
      const t = (z - origin.z) / direction.z
      if (t < 0) return false
      const x = origin.x + direction.x * t,
        y = origin.y + direction.y * t
      const radius = c.radius / 1000
      const dx = Math.max(Math.abs(x) - width / 2 + radius, 0)
      const dy = Math.max(Math.abs(y - cy) - h / 2 + radius, 0)
      const field =
        Math.hypot(dx, dy) +
        Math.min(Math.max(Math.abs(x) - width / 2 + radius, Math.abs(y - cy) - h / 2 + radius), 0) -
        radius
      if (field >= -1e-7) return false
    }
    return true
  }
  const eye = new THREE.Vector3(-1.03, 1.35, 1.09)
  let sunTotal = 0,
    sunBlocked = 0,
    viewTotal = 0,
    viewClear = 0
  for (let row = 0; row < 36; row++)
    for (let col = 0; col < 120; col++) {
      const x = left + ((col + 0.5) * strip) / 120
      const y = cy - (h - 0.12) / 2 + ((row + 0.5) * (h - 0.12)) / 36
      const start = new THREE.Vector3(x, y, 0.23 / 2 + 0.11 + 0.09)
      if (through(start, sun)) {
        sunTotal++
        if (covered(start, sun, (start.z + 0.115) / -sun.z)) sunBlocked++
      }
    }
  for (let row = 0; row < 36; row++)
    for (let col = 0; col < 120; col++) {
      const x = -width / 2 + ((col + 0.5) * width) / 120
      const y = cy - h / 2 + ((row + 0.5) * h) / 36
      const direction = new THREE.Vector3(x, y, 0.225).sub(eye).normalize()
      if (
        Math.abs(Math.atan2(direction.x, -direction.z)) > THREE.MathUtils.degToRad(70) ||
        Math.abs(Math.atan2(direction.y, Math.hypot(direction.x, direction.z))) >
          THREE.MathUtils.degToRad(35)
      )
        continue
      if (!through(eye, direction)) continue
      viewTotal++
      if (!covered(eye, direction, (eye.z + 0.115) / -direction.z)) viewClear++
    }
  assert.ok(sunTotal > 0 && viewTotal > 0)
  return {
    shade: Math.round((sunBlocked / sunTotal) * 100),
    view: Math.round((viewClear / viewTotal) * 100),
  }
}

test('independent Three ray oracle agrees for both facades and extreme and centre angles', () => {
  for (const c of [west, east])
    for (const angle of [-70, -60, 0, 50, 70]) {
      const actual = shadeSamples(c, 960, eye)
      assert.equal(actual.active, true)
      const row = actual.samples.find((s) => s.angle === angle)!
      assert.deepEqual({ shade: row.shade, view: row.view }, oracle(c, 960, angle))
    }
})

test('solar time, facade yaw, bounded integer percentages, and no available threshold', () => {
  for (const c of [west, east]) {
    for (const t of [565, 960, 1020, 1300]) {
      const v = shadeSamples(c, t, eye)
      assert.equal(v.active, t === 960 || t === 1020)
      assert.equal(v.altitudeDeg, solarTime(t).elevation)
      assert.equal(v.samples.length, 29)
      for (const [i, s] of v.samples.entries()) {
        assert.equal(s.angle, -70 + 5 * i)
        assert.ok(Number.isInteger(s.shade) && s.shade >= 0 && s.shade <= 100)
        assert.ok(Number.isInteger(s.view) && s.view >= 0 && s.view <= 100)
        if (!v.active) assert.equal(s.shade, 0)
      }
      assert.ok(v.samples.some((s) => s.view >= 50))
    }
  }
  assert.equal(shadeSamples({ ...west, angle: 180 }, 960, eye).active, false)
  assert.notDeepEqual(
    shadeSamples(west, 960, eye).samples.map((s) => s.shade),
    shadeSamples({ ...west, angle: 60 }, 960, eye).samples.map((s) => s.shade),
  )
  assert.throws(() => shadeSamples(west, NaN, eye), RangeError)
  assert.throws(() => shadeSamples(west, 960, [NaN, 1, 1]), TypeError)
})

test('whole-window sightline supports real tradeoffs for both windows', () => {
  for (const t of [960, 1020]) {
    const w = shadeSamples(west, t, eye)
    const e = shadeSamples(east, t, eye)
    assert.ok(w.samples.some((s) => s.shade >= 80 && s.view >= 80))
    assert.ok(e.samples.some((s) => s.shade >= 80 && s.view >= 80))
    assert.equal(
      w.samples.some((s) => s.view >= 90),
      false,
    )
    assert.ok(e.samples.some((s) => s.shade >= 80 && s.view >= 90))
    assert.equal(
      w.samples.some((s) => s.shade >= 95 && s.view >= 95),
      false,
    )
    assert.equal(
      e.samples.some((s) => s.shade >= 95 && s.view >= 95),
      false,
    )
  }
})

test('changing the authoritative seated eye changes the view without changing sunlight', () => {
  const original = shadeSamples(west, 960, eye)
  const moved = shadeSamples(west, 960, [0.7, 1.35, 1.09])
  assert.notDeepEqual(
    original.samples.map((s) => s.view),
    moved.samples.map((s) => s.view),
  )
  assert.deepEqual(
    original.samples.map((s) => s.shade),
    moved.samples.map((s) => s.shade),
  )
  const invalidView = shadeSamples(west, 960, [0, 1.35, -2])
  assert.ok(invalidView.samples.every((s) => s.view === 0))
})
