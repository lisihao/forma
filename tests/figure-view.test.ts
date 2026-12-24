import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import { WorldFigures, type WorldCast } from '../src/spatial/world-figure'
import { samples } from '../src/home/selection'
import type { Projection } from '../src/spatial/layout'

const raw = readFileSync('public/guide/lin.fgm')
const fgm = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer
const face = { width: 1254, height: 1254 } as HTMLImageElement
const wardrobe = { width: 1024, height: 1536 } as HTMLImageElement
const baseCast = (): WorldCast => ({
  assets: { fgm, face, wardrobe },
  specs: [
    {
      id: 'guide',
      name: 'Guide',
      pose: { x: 1, z: 1, yaw: 0 },
      greeting: 'Hello',
      lines: [],
      canWalk: true,
      canSit: true,
    },
  ],
  states: [{ id: 'guide', pose: { x: 1, z: 1, yaw: 0 } }],
})
const room = { w: 7, d: 7, clearance: 0, route: [], obstacles: [] }
const empty = { room, rows: [], clear: true, totalFen: 0 } as Projection
const eye = new THREE.Vector3(3, 2, 7)
function documentStub() {
  const old = globalThis.document
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage() {},
          getImageData: (_x: number, _y: number, width: number, height: number) => ({
            width,
            height,
            data: new Uint8ClampedArray(width * height * 4),
          }),
        }),
      }),
    },
  })
  return () => Object.defineProperty(globalThis, 'document', { configurable: true, value: old })
}

test('persistent character walks without unrelated show resetting the motion and stops when idle', () => {
  const restore = documentStub(),
    root = new THREE.Group(),
    errors: string[] = []
  try {
    const figures = new WorldFigures(root, (e) => errors.push(e)),
      cast = baseCast()
    figures.update(empty, cast, eye, 0)
    const start = figures.characters()[0].head
    const walking = { ...cast, states: [{ id: 'guide', pose: { x: 3, z: 1, yaw: 0.7 } }] }
    figures.update(empty, walking, eye, 1)
    assert.equal(figures.characters()[0].phase, 'walking')
    figures.tick(2, eye)
    const middle = figures.characters()[0]
    assert.ok(middle.head.x > start.x + 0.1)
    figures.update({ ...empty, totalFen: 500 }, walking, eye, 2)
    assert.equal(figures.characters()[0].phase, 'walking')
    assert.ok(Math.abs(figures.characters()[0].head.x - middle.head.x) < 1e-6)
    figures.tick(30, eye)
    assert.equal(figures.characters()[0].phase, 'standing')
    assert.equal(figures.characters()[0].live, false)
    assert.ok(Math.abs(figures.characters()[0].head.x - 3) < 0.3)
    figures.speak('guide', 31)
    assert.equal(figures.tick(31.2, eye), true)
    assert.equal(figures.meshes().length, 1)
    assert.ok((figures.meshes()[0].material as THREE.MeshStandardMaterial).map)
    assert.deepEqual(errors, [])
    figures.clear()
    assert.equal(root.children.length, 0)
    assert.deepEqual(figures.characters(), [])
  } finally {
    restore()
  }
})

test('character approaches and sits on actual projected host', () => {
  const restore = documentStub(),
    errors: string[] = []
  try {
    const model = samples().find((c) => c.model)?.model!
    const actor = { owner: 1, model, pose: { x: 3.5, z: 3.5, yaw: 0 }, alert: false }
    const projection = { ...empty, rows: [{ id: 'sofa', actor }] } as unknown as Projection
    const cast = baseCast()
    cast.specs = [{ ...cast.specs[0], pose: { x: 3.5, z: 1.3, yaw: 0 } }]
    cast.states = [{ id: 'guide', pose: { x: 3.5, z: 1.3, yaw: 0 }, sittingOn: 'sofa' }]
    const figures = new WorldFigures(new THREE.Group(), (e) => errors.push(e))
    figures.update(projection, cast, eye, 0)
    let seated = false
    for (let time = 0.1; time < 30; time += 0.2) {
      figures.tick(time, eye)
      if (figures.characters()[0].phase === 'seated') {
        seated = true
        break
      }
    }
    assert.equal(seated, true, errors.join('; '))
    assert.deepEqual(errors, [])
    figures.clear()
  } finally {
    restore()
  }
})

test('changing the requested destination during travel replans from the live position', () => {
  const restore = documentStub()
  try {
    const figures = new WorldFigures(new THREE.Group()),
      cast = baseCast()
    figures.update(empty, cast, eye, 0)
    const first = { ...cast, states: [{ id: 'guide', pose: { x: 4, z: 1, yaw: 0 } }] }
    figures.update(empty, first, eye, 1)
    figures.tick(2, eye)
    const before = figures.characters()[0].head
    const second = { ...cast, states: [{ id: 'guide', pose: { x: 1, z: 3, yaw: 0 } }] }
    figures.update(empty, second, eye, 2)
    const after = figures.characters()[0].head
    assert.ok(Math.hypot(before.x - after.x, before.z - after.z) < 0.2)
    figures.tick(30, eye)
    const arrived = figures.characters()[0]
    assert.equal(arrived.phase, 'standing')
    assert.ok(Math.hypot(arrived.head.x - 1, arrived.head.z - 3) < 0.3)
    figures.clear()
  } finally {
    restore()
  }
})

test('gestures draw immediately while idle and share an active figure frame', async () => {
  const { mountAssetView } = await import('../src/spatial/asset-view')
  class Canvas extends EventTarget {
    style = { cssText: '' }
    tabIndex = 0
    width = 320
    height = 240
    setAttribute() {}
    setPointerCapture() {}
    remove() {}
    replaceWith() {}
    getBoundingClientRect() {
      return { width: 320, height: 240, left: 0, top: 0 }
    }
    getContext() {
      return {
        drawImage() {},
        getImageData: (_x: number, _y: number, width: number, height: number) => ({
          data: new Uint8ClampedArray(width * height * 4),
          width,
          height,
        }),
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
      }
    }
  }
  const oldDocument = globalThis.document,
    oldObserver = globalThis.ResizeObserver
  const original = ['requestAnimationFrame', 'cancelAnimationFrame'].map(
    (k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const,
  )
  const callbacks = new Map<number, FrameRequestCallback>()
  let id = 0
  Object.defineProperties(globalThis, {
    requestAnimationFrame: {
      configurable: true,
      value: (cb: FrameRequestCallback) => {
        callbacks.set(id, cb)
        return id++
      },
    },
    cancelAnimationFrame: { configurable: true, value: (handle: number) => callbacks.delete(handle) },
  })
  let canvas: Canvas
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { createElement: () => (canvas = new Canvas()) },
  })
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe() {}
      disconnect() {}
    },
  })
  try {
    const element = {
      appendChild() {},
      getBoundingClientRect: () => ({ width: 320, height: 240 }),
    } as unknown as HTMLElement
    const stage = mountAssetView(element, { backend: 'cpu', onChange() {} })
    stage.show(empty, {}, 1)
    assert.deepEqual(stage.characters(), [])
    const before = stage.project(0, 0, 0)
    stage.walk(0.5, 0.3)
    const after = stage.project(0, 0, 0)
    assert.ok(Math.hypot(before.x - after.x, before.y - after.y) > 1)
    const pointer = (type: string, pointerId: number, x: number, y: number) => {
      const e = new Event(type)
      Object.assign(e, {
        pointerId,
        pointerType: 'touch',
        button: 0,
        clientX: x,
        clientY: y,
        shiftKey: false,
      })
      canvas.dispatchEvent(e)
    }
    const scaleBefore = stage.project(1, 0, 0)
    pointer('pointerdown', 1, 80, 160)
    pointer('pointerdown', 2, 160, 160)
    pointer('pointermove', 2, 220, 160)
    pointer('pointerup', 2, 220, 160)
    pointer('pointerup', 1, 80, 160)
    const scaleAfter = stage.project(1, 0, 0)
    assert.ok(Math.hypot(scaleBefore.x - scaleAfter.x, scaleBefore.y - scaleAfter.y) > 1)
    const idle = stage.draws
    stage.zoom(1.1)
    assert.equal(stage.draws, idle + 1)
    const surface = canvas!
    stage.show(empty, {}, 2, baseCast())
    stage.speak('guide')
    assert.equal(callbacks.size, 1)
    assert.ok(callbacks.has(0), 'a frame handle of zero is valid')
    const active = stage.draws
    canvas = surface
    pointer('pointerdown', 3, 15, 24)
    pointer('pointermove', 3, 45, 25)
    stage.zoom(0.98)
    assert.equal(stage.draws, active)
    const tick = callbacks.get(0)!
    callbacks.delete(0)
    tick(performance.now())
    assert.equal(stage.draws, active + 1)
    pointer('pointerup', 3, 45, 25)
    stage.dispose()
    assert.equal(callbacks.size, 0)
  } finally {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    Object.defineProperty(globalThis, 'document', { configurable: true, value: oldDocument })
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: oldObserver })
  }
})

test('GNM reflected triangles retain the outward skinned-normal orientation', () => {
  const restore = documentStub()
  try {
    const figures = new WorldFigures(new THREE.Group()),
      cast = baseCast()
    figures.update(empty, cast, eye, 0)
    const mesh = figures.meshes()[0],
      geom = mesh.geometry
    const index = geom.getIndex()!,
      pos = geom.getAttribute('position'),
      normal = geom.getAttribute('normal')
    let positive = 0,
      negative = 0
    const a = new THREE.Vector3(),
      b = new THREE.Vector3(),
      c = new THREE.Vector3(),
      n = new THREE.Vector3()
    for (let i = 0; i < index.count; i += 3) {
      const ia = index.getX(i),
        ib = index.getX(i + 1),
        ic = index.getX(i + 2)
      a.fromBufferAttribute(pos, ia)
      b.fromBufferAttribute(pos, ib)
      c.fromBufferAttribute(pos, ic)
      n.fromBufferAttribute(normal, ia)
        .add(new THREE.Vector3().fromBufferAttribute(normal, ib))
        .add(new THREE.Vector3().fromBufferAttribute(normal, ic))
      const dot = b.sub(a).cross(c.sub(a)).dot(n)
      if (dot > 1e-9) positive++
      if (dot < -1e-9) negative++
    }
    assert.ok(positive > 10000 && positive > negative * 3, `positive=${positive}, negative=${negative}`)
    assert.equal((mesh.material as THREE.MeshStandardMaterial).side, THREE.DoubleSide)
    figures.clear()
  } finally {
    restore()
  }
})

test('same character ID in a different world gets a fresh timeline', () => {
  const restore = documentStub()
  try {
    const model = samples().find((c) => c.model)?.model!
    const actor = { owner: 1, model, pose: { x: 3.5, z: 3.5, yaw: 0 }, alert: false }
    const projection = { ...empty, rows: [{ id: 'sofa', actor }] } as unknown as Projection
    const cast = baseCast(),
      firstWorld = {},
      secondWorld = {}
    cast.worldId = firstWorld
    cast.specs = [{ ...cast.specs[0], pose: { x: 3.5, z: 1.3, yaw: 0 } }]
    cast.states = [{ id: 'guide', pose: { x: 3.5, z: 1.3, yaw: 0 }, sittingOn: 'sofa' }]
    const figures = new WorldFigures(new THREE.Group())
    figures.update(projection, cast, eye, 0)
    figures.tick(20, eye)
    assert.equal(figures.characters()[0].phase, 'seated')
    const formerMesh = figures.meshes()[0]
    const newCast = {
      ...cast,
      worldId: secondWorld,
      specs: [{ ...cast.specs[0], name: 'New guide', pose: { x: 1, z: 1, yaw: 0 } }],
      states: [{ id: 'guide', pose: { x: 1, z: 1, yaw: 0 } }],
    }
    figures.update({ ...empty, room: { ...room, w: 6 } }, newCast, eye, 21)
    assert.equal(figures.characters()[0].phase, 'standing')
    assert.equal(figures.characters()[0].name, 'New guide')
    assert.notEqual(figures.meshes()[0], formerMesh)
    assert.ok(Math.hypot(figures.characters()[0].head.x - 1, figures.characters()[0].head.z - 1) < 0.3)
    figures.clear()
  } finally {
    restore()
  }
})

test('speech attends to the current visitor without moving the character', async () => {
  const { GuideMotion } = await import('../src/spatial/motion')
  const restore = documentStub(),
    original = GuideMotion.prototype.attend
  const targets: { x: number; y: number; z: number }[] = []
  GuideMotion.prototype.attend = function (target, time) {
    targets.push({ ...target })
    return original.call(this, target, time)
  }
  try {
    const figures = new WorldFigures(new THREE.Group()),
      cast = baseCast()
    const visitor = eye.clone()
    figures.update(empty, cast, visitor, 0)
    figures.tick(10, visitor)
    const before = figures.characters()[0]
    // A camera walk can mutate the camera position without an animation tick.
    visitor.set(5, 1.5, 2)
    figures.speak('guide', 11)
    figures.tick(11.7, visitor)
    const after = figures.characters()[0]
    assert.deepEqual(targets, [{ x: 5, y: 1.5, z: 2 }])
    assert.equal(after.phase, 'standing')
    assert.equal(after.live, true)
    assert.ok(Math.hypot(after.head.x - before.head.x, after.head.z - before.head.z) < 0.3)
    figures.clear()
  } finally {
    GuideMotion.prototype.attend = original
    restore()
  }
})

test('world identity alone separates otherwise identical scenes', () => {
  const restore = documentStub()
  try {
    const figures = new WorldFigures(new THREE.Group()),
      cast = { ...baseCast(), worldId: {} }
    figures.update(empty, cast, eye, 0)
    const destination = { ...cast, states: [{ id: 'guide', pose: { x: 4, z: 1, yaw: 0 } }] }
    figures.update(empty, destination, eye, 1)
    figures.tick(2, eye)
    const middle = figures.characters()[0].head.x,
      oldMesh = figures.meshes()[0]
    figures.update(empty, { ...destination, worldId: {} }, eye, 2)
    assert.notEqual(figures.meshes()[0], oldMesh)
    assert.ok(figures.characters()[0].head.x < middle - 0.1)
    assert.equal(figures.characters()[0].phase, 'walking')
    figures.clear()
  } finally {
    restore()
  }
})

test('legacy caller changing the named identity cannot inherit old motion', () => {
  const restore = documentStub()
  try {
    const figures = new WorldFigures(new THREE.Group()),
      cast = baseCast()
    figures.update(empty, cast, eye, 0)
    figures.update(empty, { ...cast, states: [{ id: 'guide', pose: { x: 4, z: 1, yaw: 0 } }] }, eye, 1)
    figures.tick(2, eye)
    const old = figures.meshes()[0]
    const changed = { ...cast, specs: [{ ...cast.specs[0], name: 'Another guide' }] }
    figures.update({ ...empty, room: { ...room, w: 6 } }, changed, eye, 2)
    assert.notEqual(figures.meshes()[0], old)
    assert.equal(figures.characters()[0].phase, 'standing')
    assert.equal(figures.characters()[0].name, 'Another guide')
    figures.clear()
  } finally {
    restore()
  }
})
