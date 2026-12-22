import test from 'node:test'
import assert from 'node:assert/strict'
import { pigments, profileFor, prop, type Kind, type Tone } from '../src/places/props.ts'
import { vesselStats } from '../src/places/pottery.ts'
import type { Solid } from '../src/places/solid.ts'

const kinds: Kind[] = ['vase', 'bowl', 'cup', 'bottle', 'book', 'lamp', 'sculpture', 'planter', 'clock']
const tones: Tone[] = ['jade', 'ink', 'milk', 'ember', 'ocean', 'honey']
const materials = new Set([
  'matte',
  'wood',
  'stone',
  'paper',
  'cloth',
  'brass',
  'glaze',
  'clay',
  'leaves',
  'skin',
  'hair',
  'light',
  'leather',
  'ink',
  'floor',
  'plaster',
  'steel',
  'woven',
])
function bounds(p: Solid) {
  const [a, b, c] = p.rot ?? [0, 0, 0],
    sp = Math.sin(a),
    cp = Math.cos(a),
    sy = Math.sin(b),
    cy = Math.cos(b),
    sr = Math.sin(c),
    cr = Math.cos(c)
  const axes = [
    [cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr],
    [-cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr],
    [sy * cp, -sp, cy * cp],
  ]
  const extent = [0, 1, 2].map((k) => axes.reduce((s, v, i) => s + (Math.abs(v[k]) * p.size[i]) / 2, 0))
  return { lo: p.at.map((x, i) => x - extent[i]), hi: p.at.map((x, i) => x + extent[i]) }
}
test('全部类别、色系和种子的 Solid 符合协议和桌面尺寸', () => {
  for (const k of kinds)
    for (const t of tones)
      for (const seed of [0, 7, -15.5]) {
        const items = prop(k, t, seed)
        assert.ok(
          items.length > 0 && items.length <= (k === 'planter' ? 80 : 40),
          `${k} ${items.length}`,
        )
        let low = Infinity,
          high = -Infinity,
          x = 0,
          z = 0
        for (const p of items) {
          assert.ok(p.at.every(Number.isFinite) && p.size.every((v) => Number.isFinite(v) && v > 0))
          assert.ok(p.rot === undefined || p.rot.every(Number.isFinite))
          assert.ok(
            Number.isInteger(p.color) &&
              p.color >= 0 &&
              p.color <= 0xffffff &&
              materials.has(p.material),
          )
          assert.ok(p.detail === undefined || (p.detail >= 0 && p.detail <= 1))
          const b = bounds(p)
          low = Math.min(low, b.lo[1])
          high = Math.max(high, b.hi[1])
          x = Math.max(x, Math.abs(b.lo[0]), Math.abs(b.hi[0]))
          z = Math.max(z, Math.abs(b.lo[2]), Math.abs(b.hi[2]))
        }
        assert.ok(low >= -1e-8 && low < 0.001, `${k} bottom ${low}`)
        assert.ok(high <= (k === 'planter' ? 0.5 : 0.55), `${k} height ${high}`)
        assert.ok(x * 2 < 0.48 && z * 2 < 0.48, `${k} extent ${x * 2},${z * 2}`)
      }
  assert.equal(new Set(Object.values(pigments)).size, 6)
})
test('四种陶器为单体中空釉面且剖面可导出', () => {
  for (const k of ['vase', 'bowl', 'cup', 'bottle'] as Kind[]) {
    const v = profileFor(k, 15)
    assert.ok(v)
    assert.ok(vesselStats(v).capacityMl > 0)
    const s = prop(k, 'jade', 15)
    assert.equal(s.length, 1)
    assert.equal(s[0].shape, 'vessel')
    assert.equal(s[0].material, 'glaze')
    assert.deepEqual(s[0].profile, [v.base, v.belly, v.lip, v.waistHeight, v.wall])
    if (k === 'vase') {
      assert.ok(v.height >= 0.36 && v.height <= 0.44)
      assert.ok(v.belly >= 0.115 && v.belly <= 0.16)
    }
  }
  const custom = { height: 0.3, base: 0.05, belly: 0.09, lip: 0.04, waistHeight: 0.5, wall: 0.005 }
  assert.deepEqual(
    prop('vase', 'ember', 0, { vessel: custom })[0].profile,
    [0.05, 0.09, 0.04, 0.5, 0.005],
  )
  assert.equal(profileFor('lamp', 0), undefined)
})
test('种子可重复且影响轮廓，书封与灯光选项', () => {
  assert.deepEqual(prop('vase', 'jade', 42), prop('vase', 'jade', 42))
  assert.notDeepEqual(profileFor('vase', 42), profileFor('vase', 43))
  const book = prop('book', 'ocean', 2, { print: 'cover-art' }),
    printed = book.filter((p) => p.print)
  assert.equal(printed.length, 1)
  assert.equal(printed[0].shape, 'box')
  assert.equal(printed[0].print, 'cover-art')
  assert.ok(printed[0].at[2] > 0)
  assert.ok(prop('lamp', 'milk', 2, { lit: true }).some((p) => p.material === 'light'))
  assert.ok(!prop('lamp', 'milk', 2, { lit: false }).some((p) => p.material === 'light'))
  assert.throws(() => prop('vase', 'jade', NaN))
  assert.throws(() => prop('book', 'jade', 0, { print: 'a'.repeat(257) }))
})

test('盆栽尺寸、枝叶连接与右前土壤区域', () => {
  for (let seed = 0; seed < 32; seed++) {
    const parts = prop('planter', 'jade', seed)
    assert.ok(parts.length >= 45 && parts.length <= 80)
    assert.equal(parts.filter((p) => p.shape === 'vessel').length, 1)
    const leaves = parts.filter((p) => p.material === 'leaves'),
      stems = parts.filter((p) => p.shape === 'capsule')
    assert.ok(leaves.length >= 20)
    assert.ok(new Set(leaves.map((p) => p.color)).size >= 3)
    for (const p of parts) {
      const b = bounds(p)
      assert.ok(b.hi[1] <= 0.5 + 1e-9)
      const maxR = Math.max(
        ...[b.lo[0], b.hi[0]].flatMap((x) => [b.lo[2], b.hi[2]].map((z) => Math.hypot(x, z))),
      )
      assert.ok(maxR <= 0.19 + 1e-9, `seed ${seed}: radius ${maxR}`)
    }
    const segment = (s: Solid) => {
      const [pitch, yaw, roll] = s.rot ?? [0, 0, 0],
        sp = Math.sin(pitch),
        cp = Math.cos(pitch),
        sy = Math.sin(yaw),
        cy = Math.cos(yaw),
        sr = Math.sin(roll),
        cr = Math.cos(roll)
      const axis = [-cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr]
      return [
        s.at.map((v, i) => v - (axis[i] * s.size[1]) / 2),
        s.at.map((v, i) => v + (axis[i] * s.size[1]) / 2),
      ]
    }
    for (const leaf of leaves) {
      const [start] = segment(leaf)
      const gap = Math.min(
        ...stems.flatMap((s) =>
          segment(s).map((end) => Math.hypot(...end.map((v, i) => v - start[i]))),
        ),
      )
      assert.ok(gap < 0.012, `floating leaf gap ${gap}`)
    }
    // Only stems close to the pot's soil surface must avoid the sprout position.
    for (const s of stems) {
      const b = bounds(s)
      if (b.lo[1] > 0.155) continue
      assert.ok(Math.hypot(s.at[0] - 0.07, s.at[2] - 0.03) > 0.025)
    }
  }
})

test('时钟按分钟数计算时针和分针，边界合法', () => {
  const check = (time: number, hour: number, minute: number) => {
    const s = prop('clock', 'jade', 1, { timeMinutes: time })
    assert.equal(s.length, 19)
    const ticks = s.slice(4, 16)
    assert.equal(ticks.length, 12)
    const [m, h] = s.slice(16, 18)
    assert.ok(Math.abs(m.rot![2] + minute) < 1e-10)
    assert.ok(Math.abs(h.rot![2] + hour) < 1e-10)
  }
  check(0, 0, 0)
  check(15, Math.PI / 24, Math.PI / 2)
  check(390, (13 * Math.PI) / 12, Math.PI)
  check(1439, (719 * Math.PI) / 360, (59 * Math.PI) / 30)
  for (const time of [-1, 1440, NaN, Infinity])
    assert.throws(() => prop('clock', 'ink', 0, { timeMinutes: time }))
  assert.deepEqual(prop('clock', 'ink', 2), prop('clock', 'ink', 2))
})
