import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { sampleSurface } from '../src/fields/surface'
import { createSplats } from '../src/fields/splats'
import { lookAt } from '../src/places/camera'

const flat = { height: () => 0, color: () => 0x996633 }

test('surface sampling covers bounds, calculates normals and returns compact attributes', () => {
  const normals: number[][] = []
  const cloud = sampleSurface(
    {
      height: (x, z) => 2 * x - z,
      color: (_x, _y, _z, n) => {
        normals.push(n)
        return 0x123456
      },
    },
    2,
    3,
  )
  assert.equal(cloud.radii.length, 9)
  assert.deepEqual(Array.from(cloud.positions.slice(0, 3)), [-2, -2, -2])
  assert.deepEqual(Array.from(cloud.positions.slice(-3)), [2, 2, 2])
  assert.deepEqual(Array.from(cloud.colors.slice(0, 3)), [0x12, 0x34, 0x56])
  for (const n of normals) {
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-12)
    assert.ok(Math.abs(n[0] + 2 / Math.sqrt(6)) < 1e-12)
    assert.ok(Math.abs(n[2] - 1 / Math.sqrt(6)) < 1e-12)
  }
  assert.ok(cloud.radii[0] > Math.SQRT2)
})

test('sampling rejects invalid arguments and bad field output', () => {
  for (const [extent, count] of [
    [0, 3],
    [NaN, 3],
    [1, 1],
    [1, 513],
    [1, 2.5],
  ])
    assert.throws(() => sampleSurface(flat, extent, count))
  assert.throws(() => sampleSurface({ ...flat, height: () => Infinity }, 1, 2), /height/)
  assert.throws(() => sampleSurface({ ...flat, color: () => 0x1000000 }, 1, 2), /color/)
})

test('CPU renderer projects nearest opaque splat and clears between frames', () => {
  let result: Uint8ClampedArray | undefined
  const context = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (image: { data: Uint8ClampedArray }) => {
      result = image.data
    },
  }
  const canvas = { width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement
  const renderer = createSplats(canvas, 'cpu')
  const eye = lookAt([0, 0, 5], [0, 0, 0], 46)
  const cloud = {
    positions: Float32Array.from([0, 0, 0, 0, 0, 1]),
    colors: Uint8Array.from([255, 0, 0, 0, 0, 255]),
    radii: Float32Array.from([1, 1]),
  }
  renderer.draw(cloud, eye, 64, 64)
  assert.ok(result)
  const center = (32 * 64 + 32) * 4
  assert.equal(result[center], 0)
  assert.ok(result[center + 2] > 200)
  assert.deepEqual(Array.from(result.slice(0, 4)), [239, 239, 235, 255])
  renderer.draw(
    { positions: new Float32Array(), colors: new Uint8Array(), radii: new Float32Array() },
    eye,
    64,
    64,
  )
  assert.deepEqual(Array.from(result!.slice(center, center + 4)), [239, 239, 235, 255])
  assert.throws(() => renderer.draw(cloud, eye, 1, 64), /dimensions/)
  renderer.dispose()
  assert.throws(() => renderer.draw(cloud, eye, 64, 64), /disposed/)
})

test('automatic mode probes on a separate canvas before falling back to 2D', () => {
  const requested: string[] = []
  const context = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => {},
  }
  const probe = {
    getContext: (kind: string) => {
      assert.equal(kind, 'webgl2')
      return null
    },
  }
  const canvas = {
    ownerDocument: { createElement: () => probe },
    getContext: (kind: string) => {
      requested.push(kind)
      return context
    },
  } as unknown as HTMLCanvasElement
  const renderer = createSplats(canvas, 'auto')
  assert.equal(renderer.kind, 'cpu')
  assert.deepEqual(requested, ['2d'])
  renderer.dispose()
})

test('multiplying a field by ten leaves the surface and signed distance fixed', async () => {
  const { planeReading } = await import('../src/fields/surface')
  const a = planeReading(1, 1),
    b = planeReading(1, 10)
  assert.equal(a.field * 10, b.field)
  assert.equal(a.distance, 1 / Math.sqrt(2))
  assert.equal(a.distance, b.distance)
  assert.deepEqual(a.foot, [0.5, 0.5])
  assert.equal(planeReading(0, 1).distance, 1)
  assert.throws(() => planeReading(Infinity, 1))
})
