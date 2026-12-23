import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeAnnotation, type Box2 } from '../src/spatial/annotation'

test('wall tools reserve the existing viewport controls and each other', () => {
  const frame = { x: 12, y: 18, w: 1416, h: 530 },
    labels: Box2[] = [{ x: 18, y: 18, w: 457, h: 46 }]
  for (const [w, h] of [
    [350, 58],
    [223, 46],
    [185, 46],
    [263, 47],
  ]) {
    const slot = placeAnnotation(frame, { x: 611 - w / 2, y: 18, w, h }, labels)
    assert.ok(slot && slot.y >= 18 && slot.y + slot.h <= 548)
    assert.ok(
      labels.every(
        (b) =>
          slot.x >= b.x + b.w + 8 ||
          slot.x + slot.w + 8 <= b.x ||
          slot.y >= b.y + b.h + 8 ||
          slot.y + slot.h + 8 <= b.y,
      ),
    )
    labels.push(slot)
  }
})
test('crowded or invalid projections are reported, not silently clipped', () => {
  const frame = { x: 0, y: 0, w: 340, h: 205 }
  assert.equal(placeAnnotation(frame, frame, [frame]), undefined)
  assert.throws(() => placeAnnotation(frame, { ...frame, x: NaN }, []))
  assert.deepEqual(placeAnnotation(frame, { ...frame, y: 50 }, []), frame)
})
