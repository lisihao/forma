import assert from 'node:assert/strict'
import { test } from 'node:test'
import { referenceDetails } from '../src/habitat/reference-detail'

test('a change of input detail steers the lens, excluding letterbox edges', () => {
  const patch = (y: number) => {
    const data = new Uint8ClampedArray(768 * 480 * 4)
    for (let j = y; j < y + 52; j++)
      for (let i = 514; i < 580; i++) {
        if ((j + i) % 2 === 0) data.fill(255, (j * 768 + i) * 4, (j * 768 + i + 1) * 4)
      }
    return referenceDetails({ width: 768, height: 480, data }, 600, 400)
  }
  assert.ok(patch(140)[0].y > 0)
  assert.ok(patch(276)[0].y < 0)
  assert.deepEqual(patch(140)[1], patch(276)[1])
})
