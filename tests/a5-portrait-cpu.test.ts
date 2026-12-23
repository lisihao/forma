import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createPortraitCpu } from '../src/spatial/portrait-cpu'
import type { Camera } from '../src/spatial/interior'
import type { PortraitMesh } from '../src/spatial/portrait-types'
class MockImageData {
  data: Uint8ClampedArray
  width: number
  height: number
  constructor(width: number, height: number) {
    this.width = width
    this.height = height
    this.data = new Uint8ClampedArray(width * height * 4)
  }
}
Object.defineProperty(globalThis, 'ImageData', { value: MockImageData, configurable: true })
const camera: Camera = {
  x: 0,
  y: 0,
  z: 0,
  u: 0.5,
  v: 0.5,
  f: 0.5,
  aspect: 1,
  mode: 'room',
  tilt: 0,
  yaw: 0,
}
function setup(mesh: PortraitMesh, texture: ImageData) {
  const w = 32,
    h = 32,
    visible = new Uint8ClampedArray(w * h * 4)
  const ctx = {
    clearRect(left: number, top: number, width: number, height: number) {
      for (let y = top; y < top + height; y++)
        visible.fill(0, (y * w + left) * 4, (y * w + left + width) * 4)
    },
    putImageData(
      image: ImageData,
      _x: number,
      _y: number,
      left: number,
      top: number,
      width: number,
      height: number,
    ) {
      for (let y = top; y < top + height; y++)
        visible.set(
          image.data.subarray((y * w + left) * 4, (y * w + left + width) * 4),
          (y * w + left) * 4,
        )
    },
  }
  const canvas = { width: w, height: h, getContext: () => ctx } as unknown as HTMLCanvasElement
  const renderer = createPortraitCpu(canvas, mesh, texture)
  const pixel = (x: number, y: number) => [...visible.slice((y * w + x) * 4, (y * w + x) * 4 + 4)]
  return { renderer, pixel, visible }
}
function triangle(): PortraitMesh {
  return {
    positions: new Float32Array([-2, -2, 2, 2, -2, 2, 0, 2, 2]),
    normals: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]),
    colors: new Uint8Array(9).fill(255),
    uv: new Float32Array([0, 1, 1, 1, 1, 1, 0.5, 0, 1]),
    indices: new Uint16Array([0, 1, 2]),
  }
}
function texture() {
  const image = new MockImageData(2, 2)
  image.data.set([255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255])
  return image as ImageData
}
test('samples top-oriented texture with smooth UV interpolation and clears old pixels', () => {
  const { renderer, pixel } = setup(triangle(), texture())
  renderer.draw(camera)
  const top = pixel(16, 8),
    bottom = pixel(16, 23),
    middle = pixel(16, 16)
  assert.ok(top[0] > top[2] && bottom[2] > bottom[0])
  assert.ok(middle[0] > 40 && middle[2] > 40)
  assert.equal(top[3], 255)
  renderer.clear()
  assert.equal(pixel(16, 8)[3], 0)
  renderer.stop()
  renderer.draw(camera)
  assert.equal(pixel(16, 8)[3], 0)
})
test('uses room depth and independent nearest portrait depth, with either winding', () => {
  const m = triangle(),
    front = [...m.positions],
    back = front.map((v, i) => (i % 3 === 2 ? 3 : v * 1.5))
  m.positions = new Float32Array([...front, ...back])
  m.normals = new Float32Array([...m.normals, ...m.normals])
  m.colors = new Uint8Array([
    255, 30, 30, 255, 30, 30, 255, 30, 30, 30, 255, 30, 30, 255, 30, 30, 255, 30,
  ])
  m.uv = new Float32Array(18)
  m.indices = new Uint16Array([0, 2, 1, 3, 4, 5])
  const { renderer, pixel } = setup(m, texture())
  renderer.draw(camera)
  assert.ok(pixel(16, 16)[0] > pixel(16, 16)[1])
  renderer.draw(camera, { width: 1, height: 1, depth: new Float32Array([1]) })
  assert.equal(pixel(16, 16)[3], 0)
  renderer.draw(camera, { width: 1, height: 1, depth: new Float32Array([0]) })
  assert.equal(pixel(16, 16)[3], 255)
  renderer.draw({ ...camera, mode: 'plan' })
  assert.equal(pixel(16, 16)[3], 0)
})
test('clips triangles crossing the near plane and projects yaw and tilt', () => {
  const mesh = triangle()
  mesh.positions[2] = -0.2
  const { renderer, visible } = setup(mesh, texture())
  renderer.draw({ ...camera, yaw: 0.1, tilt: 0.05 })
  assert.ok(visible.some((n, i) => i % 4 === 3 && n === 255))
})

test('preserves perspective-correct color and camera-forward depth for a slanted triangle', () => {
  const mesh = triangle()
  mesh.positions.set([0, 4, 4], 6)
  mesh.colors.set([0, 0, 0, 0, 0, 0, 255, 0, 0])
  mesh.uv.fill(0)
  const { renderer, pixel } = setup(mesh, texture())
  renderer.draw(camera)
  // At (16.5, 16.5), top-vertex screen barycentric weight is 15.5/32;
  // perspective division weights that vertex by 1/4 and the others by 1/2.
  // With the red vertex farther away, perspective correction keeps red well
  // below the 123 produced by plain screen-space interpolation.
  assert.ok(pixel(16, 16)[0] > 60 && pixel(16, 16)[0] < 110)
  renderer.draw(camera, { width: 1, height: 1, depth: new Float32Array([2.5]) })
  assert.equal(pixel(16, 16)[3], 0)
  renderer.draw(camera, { width: 1, height: 1, depth: new Float32Array([2.8]) })
  assert.equal(pixel(16, 16)[3], 255)
})

test('keeps backlit skin luminous and softens only the visible silhouette', () => {
  const mesh = triangle()
  mesh.uv.fill(0)
  mesh.colors.fill(200)
  for (let i = 0; i < mesh.normals.length; i += 3) mesh.normals.set([0, 1, 1], i)
  const { renderer, pixel, visible } = setup(mesh, texture())
  renderer.draw(camera)
  assert.ok(pixel(16, 16)[0] > 120, 'backlit surfaces must not fall into a flat dark block')
  assert.equal(pixel(16, 16)[3], 255)
  assert.ok(
    visible.some((n, i) => i % 4 === 3 && n > 0 && n < 255),
    'silhouette has fractional coverage',
  )
  renderer.draw(camera, { width: 1, height: 1, depth: new Float32Array([1]) })
  assert.ok(!visible.some((n, i) => i % 4 === 3 && n), 'room occlusion cannot leak a filtered edge')
})

test('filters minified high-frequency texture instead of retaining a single texel', () => {
  const mesh = triangle()
  const size = 128,
    image = new MockImageData(size, size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = (x + y) % 2 ? 255 : 0,
        i = (y * size + x) * 4
      image.data.set([v, v, v, 255], i)
    }
  const { renderer, pixel } = setup(mesh, image as ImageData)
  renderer.draw(camera)
  const p = pixel(16, 16)
  assert.ok(p[0] > 75 && p[0] < 190, `filtered checker: ${p}`)
})

test('silhouette coverage cannot spread into a nearer room occluder', () => {
  const { renderer, pixel } = setup(triangle(), texture())
  const depth = new Float32Array(32).fill(4)
  depth.fill(1, 16)
  renderer.draw(camera, { width: 32, height: 1, depth })
  assert.ok(pixel(15, 16)[3] > 0)
  assert.equal(pixel(16, 16)[3], 0)
})

test('fast motion path keeps soft light and opaque raster edges when switching quality', () => {
  const mesh = triangle()
  mesh.uv.fill(0)
  mesh.colors.fill(200)
  for (let i = 0; i < mesh.normals.length; i += 3) mesh.normals.set([0, 1, 1], i)
  const { renderer, pixel, visible } = setup(mesh, texture())
  renderer.draw(camera)
  assert.ok(visible.some((v, i) => i % 4 === 3 && v > 0 && v < 255))
  renderer.draw(camera, undefined, { center: { x: 0, y: 0, z: 0 }, right: false, detail: false })
  assert.ok(pixel(16, 16)[0] > 120)
  assert.ok(!visible.some((v, i) => i % 4 === 3 && v > 0 && v < 255))
  renderer.draw(camera)
  assert.ok(visible.some((v, i) => i % 4 === 3 && v > 0 && v < 255))
})
