import * as T from 'three'
import { offsetsX, offsetsY, type Volume } from './guide'
import type { sceneAssemblies } from './bake'
import { exportAssemblyGLB } from '../widget-assembly/export'

// Match an off-axis aperture with a symmetric physical camera. Every texel
// is projected back onto the same window plane as its WebGL depth sample.
export async function refine(
  items: ReturnType<typeof sceneAssemblies>['items'],
  size: Volume,
  signal: AbortSignal,
) {
  if (
    location.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) ||
    document.getElementById('portable')
  )
    throw Error('精烘需要本机开发服务。')
  if (items.length !== 1) throw Error('路径追踪请先合成一件装配。多物件场景可用快速烘焙。')
  const glb = await exportAssemblyGLB(items[0].config, items[0])
  const ticket = crypto.randomUUID()
  const [sx, sy, sz] = size
  return async (i: number, j: number, w: number, h: number) => {
    signal.throwIfAborted()
    const eye: Volume = [-offsetsX[i] * sx, (0.5 + offsetsY[j]) * sy, sz]
    const target: Volume = [0, sy / 2, 0]
    const cam = new T.PerspectiveCamera(45, 1, 0.01, 200)
    cam.position.set(...eye)
    cam.lookAt(...target)
    cam.updateMatrixWorld(true)
    const corners = [-sx / 2, sx / 2].flatMap((x) =>
      [0, sy].map((y) => new T.Vector3(x, y, 0).applyMatrix4(cam.matrixWorldInverse)),
    )
    if (corners.some((p) => p.z >= 0)) throw Error('取景角度超出透视范围。')
    const rx = Math.max(...corners.map((v) => Math.abs(v.x / v.z))),
      ry = Math.max(...corners.map((v) => Math.abs(v.y / v.z)))
    const width = 640,
      height = T.MathUtils.clamp(2 * Math.round((320 * ry) / rx), 256, 768)
    const fov = 2 * T.MathUtils.radToDeg(Math.atan(1.02 * Math.max((rx * height) / width, ry)))
    if (fov > 110) throw Error('场景太浅，超出本机镜头视场。请增加深度。')
    cam.aspect = width / height
    cam.fov = Math.max(8, fov)
    cam.updateProjectionMatrix()
    const params = {
      width,
      height,
      camera: { position: eye, target, fov: cam.fov },
      samples: 24,
      bounces: 5,
      denoise: true,
    }
    const r = await fetch('/api/design/lumen', {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal,
      body: glb,
      headers: {
        'Content-Type': 'model/gltf-binary',
        'X-Forma-Operation': 'render',
        'X-Forma-Selection': ticket,
        'X-Forma-Interior-Camera': JSON.stringify(params),
      },
    })
    if (!r.ok) throw Error((await r.json()).error ?? '本机精烘未完成')
    const bitmap = await createImageBitmap(await r.blob())
    const image = document.createElement('canvas')
    image.width = width
    image.height = height
    const ctx = image.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const rgba = ctx.getImageData(0, 0, width, height).data
    const dst = ctx.createImageData(w, h)
    const p = new T.Vector3()
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        p.set(sx * ((x + 0.5) / w - 0.5), sy * (1 - (y + 0.5) / h), 0).project(cam)
        const u = ((p.x + 1) * width) / 2 - 0.5,
          v = ((1 - p.y) * height) / 2 - 0.5
        const l = Math.floor(u),
          t = Math.floor(v),
          dx = u - l,
          dy = v - t,
          q = (t * width + l) * 4
        for (let c = 0; c < 3; c++) {
          const a = q + c,
            b = a + 4 * width
          dst.data[4 * (y * w + x) + c] =
            (rgba[a] * (1 - dx) + rgba[a + 4] * dx) * (1 - dy) +
            (rgba[b] * (1 - dx) + rgba[b + 4] * dx) * dy
        }
        dst.data[4 * (y * w + x) + 3] = 255
      }
    image.width = w
    image.height = h
    ctx.putImageData(dst, 0, 0)
    return {
      image,
      receipt: {
        i,
        j,
        backend: 'Metal',
        spp: Number(r.headers.get('X-Forma-Samples')),
        bounces: Number(r.headers.get('X-Forma-Bounces')),
        oidn: r.headers.get('X-Forma-OIDN'),
        elapsedMs: Number(r.headers.get('X-Forma-Elapsed')),
      },
    }
  }
}
