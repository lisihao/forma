import test from 'node:test'
import assert from 'node:assert/strict'
import { cast } from '../src/places/cast.ts'

const styles = ['potter', 'reader'] as const
for (const style of styles) {
  test(`${style}: metric standing figure and finite primitives`, () => {
    const parts = cast(style)
    assert.ok(parts.length >= 100 && parts.length <= 150, `count ${parts.length}`)
    for (const p of parts) {
      assert.ok(p.size.every((v) => Number.isFinite(v) && v > 0))
      assert.ok(p.at.every(Number.isFinite))
      assert.ok((p.rot ?? [0, 0, 0]).every(Number.isFinite))
      assert.ok(Number.isInteger(p.color) && p.color >= 0 && p.color <= 0xffffff)
    }
    // The lowest sole is tangent to y=0; the hair cap sets a human-scale height.
    assert.ok(parts.some((p) => Math.abs(p.at[1] - p.size[1] / 2) < 1e-9))
    const top = Math.max(...parts.map((p) => p.at[1] + p.size[1] / 2))
    assert.ok(top >= 1.68 && top <= 1.79, `height ${top}`)
  })
  test(`${style}: pose changes continuously and bad numeric input stays finite`, () => {
    const sample = (t: number) => cast(style, { wave: t, blink: t, talk: t, turn: t, step: t })
    const a = sample(0.4),
      b = sample(0.40001)
    assert.equal(a.length, b.length)
    assert.ok(a.some((p, i) => p.at.some((v, j) => Math.abs(v - b[i]!.at[j]!) > 1e-8)))
    for (let i = 0; i < a.length; i++) {
      const left = a[i]!,
        right = b[i]!
      assert.ok(left.at.every((v, j) => Math.abs(v - right.at[j]!) < 0.001))
      assert.ok(left.size.every((v, j) => Math.abs(v - right.size[j]!) < 0.001))
    }
    for (const p of cast(style, {
      wave: NaN,
      blink: Infinity,
      talk: -Infinity,
      turn: NaN,
      step: Infinity,
      apron: NaN,
    })) {
      assert.ok([...p.at, ...p.size, ...(p.rot ?? [])].every(Number.isFinite))
    }
  })
  test(`${style}: explicit neutral pose matches default`, () => {
    assert.deepEqual(cast(style), cast(style, { wave: 0, blink: 0, talk: 0, turn: 0, step: 0 }))
  })
}
test('apron color applies to the potter only', () => {
  const color = 0x13579b
  assert.ok(cast('potter', { apron: color }).some((p) => p.color === color))
  assert.deepEqual(cast('reader', { apron: color }), cast('reader'))
})
