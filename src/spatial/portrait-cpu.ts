import type { Camera } from './interior'
import type { PortraitMesh, PortraitRenderer, RoomDepth, FigureLight } from './portrait-types'

// Camera-space x/y/z, world normal, sRGB color, texture u/v/blend.
type Vertex = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]
type ScreenVertex = { x: number; y: number; iz: number; a: Vertex }
type Bounds = { left: number; top: number; right: number; bottom: number }
const NEAR = 0.025
const MAX_PIXELS = 3500000
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
function intersect(a: Vertex, b: Vertex): Vertex {
  const t = (NEAR - a[2]) / (b[2] - a[2])
  return a.map((v, i) => v + (b[i] - v) * t) as Vertex
}
function clip(a: Vertex, b: Vertex, c: Vertex): Vertex[] {
  const input = [a, b, c],
    output: Vertex[] = []
  for (let i = 0; i < 3; i++) {
    const prev = input[(i + 2) % 3],
      cur = input[i]
    const pin = prev[2] >= NEAR,
      cin = cur[2] >= NEAR
    if (pin !== cin) output.push(intersect(prev, cur))
    if (cin) output.push(cur)
  }
  return output
}

class SoftwarePortrait implements PortraitRenderer {
  readonly kind = 'cpu' as const
  private context: CanvasRenderingContext2D
  private pixels?: ImageData
  private z?: Float32Array
  private previous?: Bounds
  private stopped = false
  private texture: Uint8ClampedArray
  private lightX = -0.36
  constructor(privateCanvas: HTMLCanvasElement, privateMesh: PortraitMesh, texture: ImageData) {
    this.canvas = privateCanvas
    this.mesh = privateMesh
    const ctx = privateCanvas.getContext('2d', { alpha: true })
    if (!ctx) throw new Error('此浏览器不支持人物画布')
    this.context = ctx
    const n = privateMesh.positions.length / 3
    this.vertexCount = n
    if (
      !Number.isInteger(n) ||
      n < 1 ||
      n > 65536 ||
      privateMesh.normals.length !== n * 3 ||
      privateMesh.colors.length !== n * 3 ||
      privateMesh.uv.length !== n * 3 ||
      privateMesh.indices.length % 3 ||
      privateMesh.indices.length > 600000 ||
      privateMesh.indices.some((i) => i >= n) ||
      !privateMesh.uv.every(Number.isFinite)
    )
      throw new Error('无效的人物网格')
    if (
      !Number.isInteger(texture.width) ||
      !Number.isInteger(texture.height) ||
      texture.width < 1 ||
      texture.height < 1 ||
      texture.width > 4096 ||
      texture.height > 4096 ||
      texture.width * texture.height > MAX_PIXELS ||
      texture.data.length !== texture.width * texture.height * 4
    )
      throw new Error('无效的人物纹理')
    this.textureWidth = texture.width
    this.textureHeight = texture.height
    this.texture = new Uint8ClampedArray(texture.data)
  }
  private canvas: HTMLCanvasElement
  private mesh: PortraitMesh
  private vertexCount: number
  private textureWidth: number
  private textureHeight: number
  clear() {
    if (this.previous && this.pixels && this.z) {
      const { left, top, right, bottom } = this.previous,
        w = this.pixels.width
      for (let y = top; y <= bottom; y++) {
        this.pixels.data.fill(0, (y * w + left) * 4, (y * w + right + 1) * 4)
        this.z.fill(Infinity, y * w + left, y * w + right + 1)
      }
      this.context.clearRect(left, top, right - left + 1, bottom - top + 1)
      this.previous = undefined
    }
  }
  stop() {
    if (!this.stopped) {
      this.clear()
      this.stopped = true
      this.pixels = undefined
      this.z = undefined
    }
  }
  draw(camera: Camera, room?: RoomDepth, light?: FigureLight) {
    if (this.stopped) return
    this.lightX = light?.right ? 0.36 : -0.36
    const w = this.canvas.width,
      h = this.canvas.height
    if (
      this.mesh.positions.length !== this.vertexCount * 3 ||
      this.mesh.normals.length !== this.vertexCount * 3 ||
      this.mesh.colors.length !== this.vertexCount * 3 ||
      this.mesh.uv.length !== this.vertexCount * 3
    )
      throw new Error('人物网格尺寸已改变')
    if (
      !Number.isInteger(w) ||
      !Number.isInteger(h) ||
      w < 1 ||
      h < 1 ||
      w > 4096 ||
      h > 4096 ||
      w * h > MAX_PIXELS
    )
      throw new Error('人物画布尺寸超出限制')
    if (
      ![
        camera.x,
        camera.y,
        camera.z,
        camera.u,
        camera.v,
        camera.f,
        camera.aspect,
        camera.tilt,
        camera.yaw ?? 0,
      ].every(Number.isFinite) ||
      camera.f <= 0 ||
      camera.aspect <= 0
    )
      throw new Error('无效的人物相机')
    if (
      room &&
      (!Number.isInteger(room.width) ||
        !Number.isInteger(room.height) ||
        room.width < 1 ||
        room.height < 1 ||
        room.width * room.height > MAX_PIXELS ||
        room.depth.length !== room.width * room.height)
    )
      throw new Error('无效的室内深度')
    if (!this.pixels || this.pixels.width !== w || this.pixels.height !== h) {
      this.context.clearRect(0, 0, w, h)
      this.pixels = new ImageData(w, h)
      this.z = new Float32Array(w * h)
      this.z.fill(Infinity)
      this.previous = undefined
    } else this.clear()
    if (camera.mode === 'plan') return
    const sy = Math.sin(camera.yaw ?? 0),
      cy = Math.cos(camera.yaw ?? 0)
    const st = Math.sin(camera.tilt),
      ct = Math.cos(camera.tilt)
    const { positions, normals, uv, colors, indices } = this.mesh
    const vertices: (Vertex | undefined)[] = new Array(positions.length / 3)
    for (let i = 0; i < vertices.length; i++) {
      const j = i * 3,
        dx = positions[j] - camera.x,
        dy = positions[j + 1] - camera.y,
        dz = positions[j + 2] - camera.z
      const forward = dz * cy - dx * sy
      const v: Vertex = [
        dx * cy + dz * sy,
        dy * ct + forward * st,
        forward * ct - dy * st,
        normals[j],
        normals[j + 1],
        normals[j + 2],
        colors[j],
        colors[j + 1],
        colors[j + 2],
        uv[j],
        uv[j + 1],
        uv[j + 2],
      ]
      if (v.every(Number.isFinite)) vertices[i] = v
    }
    const screen = (a: Vertex): ScreenVertex => ({
      x: (camera.u + (camera.f * a[0]) / a[2]) * w,
      y: (camera.v - (camera.f * camera.aspect * a[1]) / a[2]) * h,
      iz: 1 / a[2],
      a,
    })
    const projected = vertices.map((v) => (v && v[2] >= NEAR ? screen(v) : undefined))
    let bounds: Bounds | undefined
    const include = (r: Bounds | undefined) => {
      if (!r) return
      if (!bounds) bounds = r
      else {
        bounds.left = Math.min(bounds.left, r.left)
        bounds.top = Math.min(bounds.top, r.top)
        bounds.right = Math.max(bounds.right, r.right)
        bounds.bottom = Math.max(bounds.bottom, r.bottom)
      }
    }
    for (let i = 0; i < indices.length; i += 3) {
      const a = vertices[indices[i]],
        b = vertices[indices[i + 1]],
        c = vertices[indices[i + 2]]
      if (!a || !b || !c || (a[2] < NEAR && b[2] < NEAR && c[2] < NEAR)) continue
      if (a[2] >= NEAR && b[2] >= NEAR && c[2] >= NEAR) {
        include(
          this.triangle(
            projected[indices[i]]!,
            projected[indices[i + 1]]!,
            projected[indices[i + 2]]!,
            room,
          ),
        )
      } else {
        const poly = clip(a, b, c)
        if (poly.length < 3) continue
        const p = screen(poly[0])
        for (let j = 1; j + 1 < poly.length; j++)
          include(this.triangle(p, screen(poly[j]), screen(poly[j + 1]), room))
      }
    }
    if (bounds) {
      this.previous = bounds
      this.context.putImageData(
        this.pixels,
        0,
        0,
        bounds.left,
        bounds.top,
        bounds.right - bounds.left + 1,
        bounds.bottom - bounds.top + 1,
      )
    }
  }
  private triangle(
    a: ScreenVertex,
    b: ScreenVertex,
    c: ScreenVertex,
    room?: RoomDepth,
  ): Bounds | undefined {
    const image = this.pixels!,
      zbuf = this.z!,
      w = image.width,
      h = image.height
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    if (!Number.isFinite(area) || Math.abs(area) < 1e-8) return
    const left = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x))),
      right = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x, c.x)))
    const top = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y))),
      bottom = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y, c.y)))
    if (left > right || top > bottom) return
    const inv = 1 / area
    const e0x = (b.y - c.y) * inv,
      e0y = (c.x - b.x) * inv
    const e1x = (c.y - a.y) * inv,
      e1y = (a.x - c.x) * inv
    let row0 =
      ((b.x - (left + 0.5)) * (c.y - (top + 0.5)) - (b.y - (top + 0.5)) * (c.x - (left + 0.5))) * inv
    let row1 =
      ((c.x - (left + 0.5)) * (a.y - (top + 0.5)) - (c.y - (top + 0.5)) * (a.x - (left + 0.5))) * inv
    const tex = this.texture,
      tw = this.textureWidth,
      th = this.textureHeight
    for (let y = top; y <= bottom; y++, row0 += e0y, row1 += e1y) {
      let l0 = row0,
        l1 = row1
      for (let x = left; x <= right; x++, l0 += e0x, l1 += e1x) {
        const l2 = 1 - l0 - l1
        if (l0 < -1e-7 || l1 < -1e-7 || l2 < -1e-7) continue
        const q0 = l0 * a.iz,
          q1 = l1 * b.iz,
          q2 = l2 * c.iz,
          q = q0 + q1 + q2
        if (q <= 0) continue
        const depth = 1 / q,
          index = y * w + x
        if (depth >= zbuf[index]) continue
        if (room) {
          const rx = Math.min(room.width - 1, Math.floor(((x + 0.5) * room.width) / w))
          const ry = Math.min(room.height - 1, Math.floor(((y + 0.5) * room.height) / h))
          const rz = room.depth[ry * room.width + rx]
          if (Number.isFinite(rz) && rz > 0 && depth > rz + 0.001) continue
        }
        const weight0 = q0 / q,
          weight1 = q1 / q,
          weight2 = q2 / q
        const aa = a.a,
          bb = b.a,
          cc = c.a
        const nx = aa[3] * weight0 + bb[3] * weight1 + cc[3] * weight2
        const ny = aa[4] * weight0 + bb[4] * weight1 + cc[4] * weight2
        const nz = aa[5] * weight0 + bb[5] * weight1 + cc[5] * weight2
        const length = Math.hypot(nx, ny, nz) || 1
        const diffuse = Math.max(0, (this.lightX * nx + 0.65 * ny - 0.67 * nz) / length)
        const light = 0.45 + 0.78 * diffuse
        const highlight = Math.pow(diffuse, 16) * 9
        const tx = clamp(aa[9] * weight0 + bb[9] * weight1 + cc[9] * weight2, 0, 1) * (tw - 1)
        const ty = clamp(aa[10] * weight0 + bb[10] * weight1 + cc[10] * weight2, 0, 1) * (th - 1)
        const x0 = Math.floor(tx),
          y0 = Math.floor(ty),
          x1 = Math.min(tw - 1, x0 + 1),
          y1 = Math.min(th - 1, y0 + 1)
        const fx = tx - x0,
          fy = ty - y0
        const t00 = (y0 * tw + x0) * 4,
          t10 = (y0 * tw + x1) * 4,
          t01 = (y1 * tw + x0) * 4,
          t11 = (y1 * tw + x1) * 4
        const blend = clamp(aa[11] * weight0 + bb[11] * weight1 + cc[11] * weight2, 0, 1),
          out = index * 4
        for (let k = 0; k < 3; k++) {
          const top = tex[t00 + k] * (1 - fx) + tex[t10 + k] * fx
          const bottom = tex[t01 + k] * (1 - fx) + tex[t11 + k] * fx
          const sample = top * (1 - fy) + bottom * fy
          const base = aa[6 + k] * weight0 + bb[6 + k] * weight1 + cc[6 + k] * weight2
          const mixed = base * (1 - blend) + blend * sample
          const wrap = light + blend * (0.94 + 0.095 * diffuse - light)
          image.data[out + k] = mixed * wrap + highlight * (k === 0 ? 1 : k === 1 ? 0.88 : 0.72)
        }
        image.data[out + 3] = 255
        zbuf[index] = depth
      }
    }
    return { left, top, right, bottom }
  }
}
export function createPortraitCpu(
  canvas: HTMLCanvasElement,
  mesh: PortraitMesh,
  texture: ImageData,
): PortraitRenderer {
  return new SoftwarePortrait(canvas, mesh, texture)
}
