import { test } from 'node:test'
import assert from 'node:assert/strict'
import { screenBounds } from '../src/studio/viewport'
import { placeAnnotation } from '../src/spatial/annotation'

test('world label reservation clips a moving subject to the visible viewport', () => {
  const body = screenBounds(
    [
      { x: -25, y: 80, visible: true },
      { x: 55, y: 220, visible: true },
      { x: 3000, y: 3000, visible: false },
    ],
    390,
    844,
  )
  assert.deepEqual(body, { x: 0, y: 80, w: 55, h: 140 })
  const label = placeAnnotation(
    { x: 9, y: 7, w: 372, h: 830 },
    { x: 30, y: 100, w: 90, h: 44 },
    [body!],
    6,
  )
  assert.ok(label)
  assert.ok(label.x >= 61 || label.y + label.h + 6 <= body!.y || label.y >= body!.y + body!.h + 6)
})

test('a subject beyond the camera or viewport reserves no label space', () => {
  assert.equal(screenBounds([{ x: 5, y: 6, visible: false }], 390, 844), undefined)
  assert.equal(
    screenBounds(
      [
        { x: 400, y: 10, visible: true },
        { x: 500, y: 50, visible: true },
      ],
      390,
      844,
    ),
    undefined,
  )
})
