import test from 'node:test'
import assert from 'node:assert/strict'
import { radiusAt, vesselSolid, vesselStats, vesselSTL, type Vessel } from '../src/places/pottery.ts'
const v: Vessel = { height: 0.2, base: 0.04, belly: 0.08, lip: 0.05, waistHeight: 0.45, wall: 0.004 }
const close = (a: number, b: number, eps = 1e-8) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)
test('尺寸、剖面和渲染合同', () => {
  close(radiusAt(v, 0), v.base)
  close(radiusAt(v, v.waistHeight), v.belly)
  close(radiusAt(v, 1), v.lip)
  close(radiusAt(v, -5), v.base)
  close(radiusAt(v, 2), v.lip)
  const s = vesselSolid(v, 0x9b7755)
  assert.deepEqual(s.at, [0, 0.1, 0])
  assert.deepEqual(s.size, [0.16, 0.2, 0.16])
  assert.deepEqual(s.profile, [0.04, 0.08, 0.05, 0.45, 0.004])
  assert.throws(() => radiusAt({ ...v, wall: 0.001 }, 0.5))
  assert.throws(() => vesselSolid({ ...v, base: 0.005 }, 0))
  assert.throws(() => vesselSolid(v, -1))
  assert.throws(() => radiusAt(v, NaN))
  for (const p of [
    { height: 0.07, base: 0.013, belly: 0.03, lip: 0.013, waistHeight: 0.2, wall: 0.01 },
    { height: 0.5, base: 0.18, belly: 0.18, lip: 0.18, waistHeight: 0.8, wall: 0.002 },
  ])
    assert.ok(vesselStats(p).capacityMl > 0)
})
test('近似圆柱容积、实底和径向壁厚', () => {
  const p = { height: 0.2, base: 0.08, belly: 0.08, lip: 0.08, waistHeight: 0.5, wall: 0.004 }
  const stats = vesselStats(p),
    cylindrical = Math.PI * (0.08 - 0.004) ** 2 * (0.2 - 0.004) * 1e6
  assert.ok(Math.abs(stats.capacityMl / cylindrical - 1) < 0.003)
  assert.ok(stats.clayCm3 > 0 && stats.capacityMl > 0)
})
test('二进制 STL 闭合、朝向一致、毫米尺寸和体积', () => {
  const data = vesselSTL(v),
    view = new DataView(data.buffer, data.byteOffset, data.byteLength),
    n = view.getUint32(80, true)
  assert.equal(data.length, 84 + n * 50)
  assert.match(new TextDecoder().decode(data.subarray(0, 80)), /^Forma vessel \| mm \| Z up/)
  let signed = 0,
    minZ = Infinity,
    maxZ = -Infinity,
    maxR = 0
  const edges = new Map<string, { count: number; balance: number }>()
  const vertex = (offset: number) => [0, 1, 2].map((i) => view.getFloat32(offset + i * 4, true))
  const key = (p: number[]) => p.map((x) => (Object.is(x, -0) ? 0 : x)).join(',')
  const edge = (a: number[], b: number[]) => {
    const x = key(a),
      y = key(b),
      k = x < y ? `${x}|${y}` : `${y}|${x}`,
      e = edges.get(k) ?? { count: 0, balance: 0 }
    e.count++
    e.balance += x < y ? 1 : -1
    edges.set(k, e)
  }
  for (let i = 0; i < n; i++) {
    const off = 84 + i * 50,
      norm = vertex(off),
      a = vertex(off + 12),
      b = vertex(off + 24),
      c = vertex(off + 36)
    assert.ok(norm.every(Number.isFinite))
    const ab = b.map((x, j) => x - a[j]),
      ac = c.map((x, j) => x - a[j])
    const cr = [
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0],
    ]
    assert.ok(cr[0] * norm[0] + cr[1] * norm[1] + cr[2] * norm[2] > 0)
    signed +=
      (a[0] * (b[1] * c[2] - b[2] * c[1]) +
        a[1] * (b[2] * c[0] - b[0] * c[2]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])) /
      6
    for (const p of [a, b, c]) {
      minZ = Math.min(minZ, p[2])
      maxZ = Math.max(maxZ, p[2])
      maxR = Math.max(maxR, Math.hypot(p[0], p[1]))
    }
    edge(a, b)
    edge(b, c)
    edge(c, a)
  }
  assert.ok([...edges.values()].every((e) => e.count === 2 && e.balance === 0))
  close(minZ, 0)
  close(maxZ, 200, 0.001)
  close(maxR, 80, 0.02)
  assert.ok(signed > 0)
  const volumeCm3 = signed / 1000
  assert.ok(
    Math.abs(volumeCm3 / vesselStats(v).clayCm3 - 1) < 0.005,
    `${volumeCm3} vs ${vesselStats(v).clayCm3}`,
  )
})
