import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mountAssetView, type ViewAsset } from '../src/spatial/asset-view'
import { solids } from '../src/spatial/space-contract'
import type { Projection } from '../src/spatial/layout'

// A cached mesh whose transform and camera change must match a freshly built
// mesh at the same pose, including the interaction result and raster pixels.
test('software raster invalidates moved geometry and shades newly visible triangles', () => {
  class Canvas extends EventTarget {
    style = { cssText: '' }
    tabIndex = 0
    width = 320
    height = 240
    last?: Uint8ClampedArray
    setAttribute() {}
    setPointerCapture() {}
    remove() {}
    replaceWith() {}
    getBoundingClientRect() {
      return { width: 320, height: 240, left: 0, top: 0 }
    }
    getContext() {
      return {
        createImageData: (width: number, height: number) => ({
          width,
          height,
          data: new Uint8ClampedArray(width * height * 4),
        }),
        putImageData: (image: ImageData) => {
          this.last = image.data.slice()
        },
      }
    }
  }
  const oldDocument = globalThis.document,
    oldObserver = globalThis.ResizeObserver
  let canvas!: Canvas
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
    const proxy = { role: 'module', x: 0, y: 0.5, z: 0, w: 1, h: 1, d: 1, color: 0xaa8833 } as const
    const piece = solids([proxy]).pieces[0]
    const pose = { x: 0, z: 0, yaw: 0 }
    const row = {
      id: 'i1',
      item: { key: 'item', name: 'Item', model: { pieces: [piece] } },
      object: { pose },
      actor: { model: { pieces: [piece] } },
    }
    const projection = { rows: [row], room: { w: 4, d: 4 } } as unknown as Projection
    const primitive = {
      positions: new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0, 0.5, 0, 0.4]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0]),
      indices: new Uint32Array([0, 1, 2, 1, 3, 2]),
      geometryKey: 'part',
      color: 0xaa8833,
    }
    const asset = (p: typeof primitive): Record<string, ViewAsset> => ({
      item: { parts: [{ key: 'part', primitives: [p] }] },
    })
    const stage = mountAssetView(element, { backend: 'cpu', onChange() {} })
    stage.show(projection, asset(primitive), 1)
    stage.setView({ azimuth: -1.2, elevation: 0.4 })
    const moved = {
      ...projection,
      rows: [{ ...row, object: { pose: { x: 0.35, z: 0.2, yaw: 0.3 } } }],
    } as unknown as Projection
    stage.show(moved, asset(primitive), 2)
    stage.walk(0.2, 0.15)
    const cachedPixels = canvas.last!.slice()
    const at = stage.projectPart('i1', 'part', 0, 0.3, 0)!
    const cachedHit = stage.hit(at.x, at.y)
    const rebuilt = {
      ...primitive,
      positions: primitive.positions.slice(),
      normals: primitive.normals.slice(),
      indices: primitive.indices.slice(),
    }
    stage.show(moved, asset(rebuilt), 3)
    assert.deepEqual(canvas.last, cachedPixels)
    assert.deepEqual(stage.hit(at.x, at.y), cachedHit)
    assert.equal(cachedHit?.id, 'i1')
    stage.dispose()
  } finally {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: oldDocument })
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: oldObserver })
  }
})
