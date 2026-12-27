import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertPlacement, boxesOverlap, slotPosition, type Box } from '../src/physics/geometry'
import type { PhysicsObservation, PhysicsScene } from '../src/physics/types'

const obs = (
  joints: Record<string, number> = {},
  slots: Record<string, string | null> = {},
  heights: Record<string, number> = {},
): PhysicsObservation => ({ joints, slots, heights, sleeping: true })
const box = (center: Box['center'], half: Box['half'], angle = 0): Box => ({
  center,
  half,
  axes: [
    [Math.cos(angle), 0, -Math.sin(angle)],
    [0, 1, 0],
    [Math.sin(angle), 0, Math.cos(angle)],
  ],
})

test('AABB and oriented boxes separate, overlap, and allow face contact', () => {
  assert.equal(boxesOverlap(box([0, 0, 0], [1, 1, 1]), box([2, 0, 0], [1, 1, 1])), false)
  assert.equal(boxesOverlap(box([0, 0, 0], [1, 1, 1]), box([1.9, 0, 0], [1, 1, 1])), true)
  // Rotating a long thin box avoids a small box inside its axis-aligned bounds.
  const diagonal = box([0, 0, 0], [1, 0.5, 0.1], Math.PI / 4)
  assert.equal(boxesOverlap(diagonal, box([0.65, 0, 0.65], [0.1, 0.1, 0.1])), false)
  assert.equal(boxesOverlap(diagonal, box([0.5, 0, -0.5], [0.1, 0.1, 0.1])), true)
})

const scene: PhysicsScene = {
  objects: [
    {
      id: 'cabinet',
      position: [2, 0, 0],
      articulation: {
        joints: [
          {
            id: 'door',
            type: 'revolute',
            part: 'door',
            axis: [0, 1, 0],
            pivot: [-0.5, 0, 0.5],
            range: [0, 90],
            initial: 0,
          },
          {
            id: 'drawer',
            type: 'prismatic',
            part: 'drawer',
            axis: [0, 0, 1],
            range: [0, 1],
            initial: 0,
          },
        ],
        colliders: [{ part: 'door', center: [0, 0.5, 0.5], size: [1, 1, 0.1] }],
        slots: [
          { id: 'shelf', position: [0, 0, 0.4], size: [0.6, 0.8, 0.4] },
          { id: 'drawer-slot', part: 'drawer', position: [0, 0, 0], size: [0.6, 0.8, 0.4] },
        ],
      },
    },
    { id: 'item', position: [5, 0, 0], size: [0.2, 0.2, 0.2] },
  ],
}

test('closed door blocks placement; open door permits it', () => {
  assert.throws(
    () => assertPlacement(scene, obs({ cabinet_door: 0 }), 'cabinet', 'shelf', 'item'),
    /碰撞/,
  )
  assert.doesNotThrow(() =>
    assertPlacement(scene, obs({ cabinet_door: 90 }), 'cabinet', 'shelf', 'item'),
  )
})

test('drawer slot follows its part from zero pose and catches other objects', () => {
  const cabinet = scene.objects[0]
  const slot = cabinet.articulation!.slots[1]
  assert.deepEqual(slotPosition(cabinet, slot, obs({ cabinet_drawer: 0.8 })), [2, 0, 0.8])
  const withObstacle: PhysicsScene = {
    objects: [...scene.objects, { id: 'obstacle', position: [2, 0, 0.8], size: [0.2, 0.2, 0.2] }],
  }
  assert.throws(
    () =>
      assertPlacement(
        withObstacle,
        obs({ cabinet_drawer: 0.8, cabinet_door: 90 }),
        'cabinet',
        'drawer-slot',
        'item',
      ),
    /碰撞/,
  )
  assert.doesNotThrow(() =>
    assertPlacement(
      withObstacle,
      obs({ cabinet_drawer: 0, cabinet_door: 90 }),
      'cabinet',
      'drawer-slot',
      'item',
    ),
  )
})

test('bounds and other items already in slots are checked at their actual heights', () => {
  const big: PhysicsScene = {
    objects: [scene.objects[0], { id: 'item', position: [5, 0, 0], size: [0.7, 0.2, 0.2] }],
  }
  assert.throws(
    () => assertPlacement(big, obs({ cabinet_door: 90 }), 'cabinet', 'shelf', 'item'),
    /边界/,
  )
  const occupied: PhysicsScene = {
    objects: [...scene.objects, { id: 'other', position: [8, 0, 0], size: [0.2, 0.2, 0.2] }],
  }
  assert.throws(
    () =>
      assertPlacement(
        occupied,
        obs({ cabinet_door: 90 }, { cabinet_shelf: 'other' }),
        'cabinet',
        'shelf',
        'item',
      ),
    /碰撞/,
  )
  assert.doesNotThrow(() =>
    assertPlacement(
      occupied,
      obs({ cabinet_door: 90 }, { cabinet_shelf: 'other' }, { cabinet_shelf: 0.3 }),
      'cabinet',
      'shelf',
      'item',
    ),
  )
})

test('swept drop detects an overhead obstacle and skips decoration without geometry', () => {
  const over: PhysicsScene = {
    objects: [
      ...scene.objects,
      { id: 'overhead', position: [2, 0.7, 0.4], size: [0.2, 0.2, 0.2] },
      { id: 'decoration', position: [0, 0, 0] },
    ],
  }
  assert.doesNotThrow(() =>
    assertPlacement(over, obs({ cabinet_door: 90 }), 'cabinet', 'shelf', 'item'),
  )
  assert.throws(
    () => assertPlacement(over, obs({ cabinet_door: 90 }), 'cabinet', 'shelf', 'item', 1),
    /碰撞/,
  )
})
