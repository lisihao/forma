import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { partTransform, pieceMatrix } from '../src/spatial/asset-view'
import { worldPiece } from '../src/spatial/soft-parts'
import type { Piece } from '../src/spatial/upholstery'

const piece: Piece = {
  role: 'module',
  x: 0.7,
  y: 0.5,
  z: -0.3,
  w: 0.4,
  h: 0.3,
  d: 0.6,
  yaw: 0.2,
  tilt: 0.3,
  roll: -0.1,
  r: 0,
  puff: 0,
  form: 0,
  finish: 0,
  color: 0,
  stitching: 0,
  ground: false,
}
function close(a: THREE.Vector3, b: THREE.Vector3) {
  assert.ok(a.distanceTo(b) < 1e-9, `${a.toArray()} != ${b.toArray()}`)
}

test('unchanged part geometry follows the workspace yaw convention', () => {
  const pose = { x: 4, z: 3, yaw: Math.PI / 2 }
  const p = new THREE.Vector3(1, 0.2, 0).applyMatrix4(partTransform(piece, piece, pose))
  close(p, new THREE.Vector3(4, 0.2, 4))
})

test('moved, tilted part carries real vertices relative to its original proxy center', () => {
  const pose = { x: 2, z: 3, yaw: 0.7 },
    current = { ...piece, x: -1, y: 0.9, z: 0.4, yaw: -0.6, tilt: 0.8, roll: 0.3 }
  const source = new THREE.Vector3(piece.x, piece.y, piece.z)
  const moved = source.clone().applyMatrix4(partTransform(piece, current, pose)),
    world = worldPiece(current, pose)
  close(moved, new THREE.Vector3(world.x, world.y, world.z))
  const sourcePoint = new THREE.Vector3(0.2, 0.3, -0.1).applyMatrix4(pieceMatrix(piece))
  const expected = new THREE.Vector3(0.2, 0.3, -0.1)
    .applyMatrix4(pieceMatrix(current))
    .applyMatrix4(new THREE.Matrix4().makeRotationY(-pose.yaw).setPosition(pose.x, 0, pose.z))
  close(sourcePoint.applyMatrix4(partTransform(piece, current, pose)), expected)
})

test('triangle picking honors depth and transformed actual geometry', () => {
  const triangle = new THREE.BufferGeometry()
  triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 0, 1, 0], 3))
  triangle.setIndex([0, 1, 2])
  const near = new THREE.Mesh(triangle, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })),
    far = new THREE.Mesh(triangle, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  near.position.z = 1
  near.updateMatrixWorld()
  far.updateMatrixWorld()
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 0.2, 3), new THREE.Vector3(0, 0, -1))
  assert.equal(ray.intersectObjects([far, near])[0].object, near)
  assert.equal(
    new THREE.Raycaster(new THREE.Vector3(0.9, 0.9, 3), new THREE.Vector3(0, 0, -1)).intersectObjects([
      near,
      far,
    ]).length,
    0,
  )
})

test('stage previews drag, cancels stale gestures, and notifies after camera and resize', async () => {
  const { mountAssetView } = await import('../src/spatial/asset-view')
  const { solids } = await import('../src/spatial/space-contract')
  const proxy = { role: 'module', x: 0, y: 0.5, z: 0, w: 1, h: 1, d: 1, color: 0xffffff } as const
  const original = solids([proxy]).pieces[0]
  const pose = { x: 0, z: 0, yaw: 0 }
  const row = {
    id: 'o1',
    item: { key: 'a', name: 'A', model: { pieces: [original] } },
    object: { pose },
    actor: { model: { pieces: [original] } },
  }
  const projection = {
    rows: [row],
    room: { w: 4, d: 4 },
  } as unknown as import('../src/spatial/layout').Projection
  const primitive = {
    positions: new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    geometryKey: 'triangle',
    color: 0xffffff,
  }
  const assets = { a: { parts: [{ key: 'part', primitives: [primitive] }] } }
  class Canvas extends EventTarget {
    style = { cssText: '' }
    tabIndex = 0
    width = 100
    height = 100
    setAttribute() {}
    setPointerCapture() {}
    remove() {}
    replaceWith() {}
    getBoundingClientRect() {
      return { width: 100, height: 100, left: 0, top: 0 }
    }
    getContext() {
      return {
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
      }
    }
  }
  let canvas: Canvas | undefined, resize: (() => void) | undefined
  const priorDocument = globalThis.document,
    priorObserver = globalThis.ResizeObserver
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => (canvas = new Canvas()) },
  })
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      constructor(cb: () => void) {
        resize = cb
      }
      observe() {}
      disconnect() {}
    },
  })
  const events: import('../src/spatial/space-contract').Change[] = []
  let renders = 0
  try {
    const element = {
      appendChild() {},
      getBoundingClientRect: () => ({ width: 100, height: 100 }),
    } as unknown as HTMLElement
    const stage = mountAssetView(element, {
      backend: 'cpu',
      onChange: (change) => events.push(change),
      onRender: () => renders++,
      insets: () => ({ top: 10, right: 0, bottom: 0, left: 20 }),
    })
    stage.show(projection, assets, 1)
    const before = stage.projectPart('o1', 'part', 0, 0.3, 0)!
    assert.equal(stage.hit(before.x, before.y)?.partKey, 'part')
    function pointer(type: string, x: number, y: number) {
      const event = new Event(type)
      Object.assign(event, { button: 0, pointerId: 1, clientX: x, clientY: y, shiftKey: false })
      canvas!.dispatchEvent(event)
    }
    pointer('pointerdown', before.x, before.y)
    pointer('pointermove', before.x + 12, before.y)
    const preview = stage.projectPart('o1', 'part', 0, 0.3, 0)!
    assert.ok(Math.abs(preview.x - before.x) > 5)
    assert.equal(events.length, 0)
    pointer('pointercancel', before.x + 12, before.y)
    assert.ok(Math.abs(stage.projectPart('o1', 'part', 0, 0.3, 0)!.x - before.x) < 1e-8)
    pointer('pointerdown', before.x, before.y)
    pointer('pointermove', before.x + 12, before.y)
    stage.show(projection, assets, 2)
    pointer('pointerup', before.x + 12, before.y)
    assert.equal(events.length, 0)
    pointer('pointerdown', before.x, before.y)
    pointer('pointermove', before.x + 12, before.y)
    pointer('pointerup', before.x + 12, before.y)
    assert.equal(events[0]?.op, 'drop')
    const count = renders
    stage.topDown(true)
    stage.zoom(0.9)
    resize?.()
    assert.ok(renders >= count + 3)
    stage.dispose()
  } finally {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: priorDocument })
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: priorObserver })
  }
})
