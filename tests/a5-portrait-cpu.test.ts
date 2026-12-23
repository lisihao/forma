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
  const t = 15.5 / 32
  const weight = t / 4 / (t / 4 + (1 - t) / 2)
  const diffuse = 0.67
  const expected = 255 * weight * (0.45 + 0.78 * diffuse) + 9 * diffuse ** 16
  assert.ok(Math.abs(pixel(16, 16)[0] - expected) <= 1)
  renderer.draw(camera, { width: 1, height: 1, depth: new Float32Array([2.5]) })
  assert.equal(pixel(16, 16)[3], 0)
  renderer.draw(camera, { width: 1, height: 1, depth: new Float32Array([2.8]) })
  assert.equal(pixel(16, 16)[3], 255)
})
