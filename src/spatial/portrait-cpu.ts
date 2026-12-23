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
const KEY_INV = 1 / Math.hypot(0.84, 0.76, 0.66)
const FILL_INV = 1 / Math.hypot(0.58, 0.36, 0.38)
const EDGE_INV = 1 / Math.hypot(0.86, 0.64, 0.32)
const NEUTRAL = [0.61, 0.607, 0.604],
  KEY = [0.435, 0.419, 0.391]
const TEXTURED = [0.814, 0.805, 0.808],
  RIM_COLOR = [1, 0.872, 0.713]
type TextureLevel = { width: number; height: number; data: Uint8ClampedArray }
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
  private levels: TextureLevel[]
  private lightSide = -1
  private detailed = true
  private viewRotation = { sy: 0, cy: 1, st: 0, ct: 1 }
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
    this.levels = [
      { width: texture.width, height: texture.height, data: new Uint8ClampedArray(texture.data) },
    ]
  }
  private buildLevels() {
    if (this.levels.length > 1 || (this.levels[0].width === 1 && this.levels[0].height === 1)) return
    while (this.levels.at(-1)!.width > 1 || this.levels.at(-1)!.height > 1) {
      const previous = this.levels.at(-1)!
      const width = Math.max(1, Math.floor(previous.width / 2)),
        height = Math.max(1, Math.floor(previous.height / 2))
      const data = new Uint8ClampedArray(width * height * 4)
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          for (let k = 0; k < 4; k++) {
            let sum = 0,
              count = 0
            const left = Math.floor((x * previous.width) / width),
              right = Math.floor(((x + 1) * previous.width) / width)
            const top = Math.floor((y * previous.height) / height),
              bottom = Math.floor(((y + 1) * previous.height) / height)
            for (let py = top; py < bottom; py++)
              for (let px = left; px < right; px++) {
                sum += previous.data[(py * previous.width + px) * 4 + k]
                count++
              }
            data[(y * width + x) * 4 + k] = sum / count
          }
      this.levels.push({ width, height, data })
    }
  }
  private canvas: HTMLCanvasElement
  private mesh: PortraitMesh
  private vertexCount: number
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
    this.lightSide = light?.right ? 1 : -1
    this.detailed = light?.detail !== false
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
    if (this.detailed) this.buildLevels()
    const sy = Math.sin(camera.yaw ?? 0),
      cy = Math.cos(camera.yaw ?? 0)
    const st = Math.sin(camera.tilt),
      ct = Math.cos(camera.tilt)
    this.viewRotation = { sy, cy, st, ct }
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
      if (this.detailed) bounds = this.softenEdges(bounds, room)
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
  // A one-pixel coverage estimate smooths silhouettes without leaking across room depth.
  private softenEdges(bounds: Bounds, room?: RoomDepth): Bounds {
    const image = this.pixels!,
      w = image.width,
      h = image.height
    const left = Math.max(0, bounds.left - 1),
      right = Math.min(w - 1, bounds.right + 1)
    const top = Math.max(0, bounds.top - 1),
      bottom = Math.min(h - 1, bounds.bottom + 1)
    const width = right - left + 1,
      height = bottom - top + 1
    const alpha = new Uint8Array(width * height)
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++)
        alpha[(y - top) * width + x - left] = image.data[(y * w + x) * 4 + 3]
    const zbuf = this.z!
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const i = (y - top) * width + x - left,
          index = y * w + x
        const l = x > left && !!alpha[i - 1],
          r = x < right && !!alpha[i + 1]
        const u = y > top && !!alpha[i - width],
          d = y < bottom && !!alpha[i + width]
        if (alpha[i]) {
          const missing = Number(!l) + Number(!r) + Number(!u) + Number(!d)
          if (missing) image.data[index * 4 + 3] = 255 - 17 * missing
          continue
        }
        if (!l && !r && !u && !d) continue
        const neighbors = [l ? i - 1 : -1, r ? i + 1 : -1, u ? i - width : -1, d ? i + width : -1]
        let n = 0,
          z = Infinity,
          red = 0,
          green = 0,
          blue = 0
        for (const adjacent of neighbors) {
          if (adjacent < 0 || !alpha[adjacent]) continue
          const nx = left + (adjacent % width),
            ny = top + Math.floor(adjacent / width),
            j = ny * w + nx
          red += image.data[j * 4]
          green += image.data[j * 4 + 1]
          blue += image.data[j * 4 + 2]
          z = Math.min(z, zbuf[j])
          n++
        }
        if (!n || !Number.isFinite(z)) continue
        if (room) {
          const rx = Math.min(room.width - 1, Math.floor(((x + 0.5) * room.width) / w))
          const ry = Math.min(room.height - 1, Math.floor(((y + 0.5) * room.height) / h))
          const depth = room.depth[ry * room.width + rx]
          if (Number.isFinite(depth) && depth > 0 && z > depth + 0.001) continue
        }
        image.data[index * 4] = red / n
        image.data[index * 4 + 1] = green / n
        image.data[index * 4 + 2] = blue / n
        image.data[index * 4 + 3] = 16 * n
        zbuf[index] = z
      }
    return { left, top, right, bottom }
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
    let level = this.levels[0]
    if (this.detailed) {
      // Small skin triangles have modest perspective variation; magnification stays at level zero.
      const dux = e0x * a.a[9] + e1x * b.a[9] - (e0x + e1x) * c.a[9]
      const duy = e0y * a.a[9] + e1y * b.a[9] - (e0y + e1y) * c.a[9]
      const dvx = e0x * a.a[10] + e1x * b.a[10] - (e0x + e1x) * c.a[10]
      const dvy = e0y * a.a[10] + e1y * b.a[10] - (e0y + e1y) * c.a[10]
      const scale = Math.max(
        Math.hypot(dux * level.width, dvx * level.height),
        Math.hypot(duy * level.width, dvy * level.height),
        1,
      )
      level = this.levels[Math.min(this.levels.length - 1, Math.floor(Math.log2(scale)))]
    }
    const tex = level.data,
      tw = level.width,
      th = level.height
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
        const ix = nx / length,
          iy = ny / length,
          iz = nz / length
        const side = this.lightSide
        const lx = side * 0.84 * KEY_INV,
          ly = 0.76 * KEY_INV,
          lz = -0.66 * KEY_INV
        const key = ix * lx + iy * ly + iz * lz
        const t = clamp((key + 0.6) / 1.6, 0, 1),
          soft = t * t * (3 - 2 * t)
        const fill = Math.max(0, (-side * 0.58 * ix + 0.36 * iy - 0.38 * iz) * FILL_INV)
        const edge = Math.max(0, (side * 0.86 * ix + 0.64 * iy + 0.32 * iz) * EDGE_INV)
        let rim = 0,
          gloss = 0
        if (this.detailed) {
          const px = aa[0] * weight0 + bb[0] * weight1 + cc[0] * weight2
          const py = aa[1] * weight0 + bb[1] * weight1 + cc[1] * weight2
          const pz = aa[2] * weight0 + bb[2] * weight1 + cc[2] * weight2
          const { sy, cy, st, ct } = this.viewRotation
          const forward = py * st + pz * ct,
            worldY = py * ct - pz * st
          const dx = px * cy - forward * sy,
            dz = px * sy + forward * cy
          const vlen = Math.hypot(dx, worldY, dz) || 1
          const vx = -dx / vlen,
            vy = -worldY / vlen,
            vz = -dz / vlen
          const facing = Math.max(0, ix * vx + iy * vy + iz * vz)
          rim = Math.pow(edge, 2.6) * (0.85 - 0.65 * facing)
          const hx = lx + vx,
            hy = ly + vy,
            hz = lz + vz
          const halfLength = Math.hypot(hx, hy, hz) || 1
          gloss = Math.pow(Math.max(0, (ix * hx + iy * hy + iz * hz) / halfLength), 28)
        }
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
        const redTop = tex[t00] * (1 - fx) + tex[t10] * fx
        const redBottom = tex[t01] * (1 - fx) + tex[t11] * fx
        const redTexture = redTop * (1 - fy) + redBottom * fy
        const redVertex = aa[6] * weight0 + bb[6] * weight1 + cc[6] * weight2
        const baseRed = (redVertex * (1 - blend) + redTexture * blend) / 255
        for (let k = 0; k < 3; k++) {
          const top = tex[t00 + k] * (1 - fx) + tex[t10 + k] * fx
          const bottom = tex[t01 + k] * (1 - fx) + tex[t11 + k] * fx
          const sample = top * (1 - fy) + bottom * fy
          const base = aa[6 + k] * weight0 + bb[6 + k] * weight1 + cc[6 + k] * weight2
          const mixed = base * (1 - blend) + blend * sample
          const neutral = NEUTRAL[k] + KEY[k] * soft + 0.091 * fill
          const textured = TEXTURED[k] + 0.213 * soft + 0.063 * fill
          const light = neutral + blend * (textured - neutral)
          const rimColor = RIM_COLOR[k]
          image.data[out + k] =
            mixed * light + 255 * rimColor * rim * (0.08 + 0.115 * (1 - baseRed)) + 255 * 0.023 * gloss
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
