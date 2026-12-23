import { frame, project, type FrameSpec } from './interior'
import { createGpuInterior } from './interior-gpu'
import { createCpuInterior } from './interior-cpu'
import { packAssembly, type Assembly } from './upholstery'
import type { InteriorFrame, InteriorRenderer } from './interior-backend'

const WIDTH = 260,
  HEIGHT = 136,
  WORK_SCALE = 2,
  MAX_QUEUE = 32
const STOPPED = '商品预览已停止'
type Job = { model: Assembly; resolve: (url: string) => void; reject: (error: Error) => void }
type PendingFrame = {
  revision: number
  resolve: (frame: InteriorFrame) => void
  reject: (error: Error) => void
}

/** Fit the actual rotated component envelopes, including tilted and loose pieces. */
function previewSpec(model: Assembly): FrameSpec {
  if (
    !model ||
    !Array.isArray(model.pieces) ||
    !model.pieces.length ||
    model.pieces.length > 220 ||
    !model.shape ||
    !Number.isFinite(model.shape.w) ||
    !Number.isFinite(model.shape.d) ||
    !Number.isFinite(model.height) ||
    model.shape.w < 0.05 ||
    model.shape.w > 10 ||
    model.shape.d < 0.05 ||
    model.shape.d > 10 ||
    model.height < 0.05 ||
    model.height > 5
  )
    throw new Error('商品预览的尺寸或部件无效')
  const orbit = {
    mode: 'inspect' as const,
    zoom: 1,
    slide: 0,
    panX: 0,
    panY: 0,
    angle: -0.38,
    pitch: 0.285,
  }
  const spec: FrameSpec = {
    room: { w: 5.6, d: 3.4, obstacles: [], route: [], clearance: 0.9 },
    source: { x: 0, y: 1.5, z: -3, u: 0.5, v: 0.25, f: 0.85, aspect: WIDTH / HEIGHT },
    sample: false,
    orbit,
    actors: [{ model, pose: { x: 0, z: 0, yaw: 0 }, owner: 1, alert: false }],
    guides: false,
    warn: false,
    debug: false,
  }
  const camera = frame(spec, WIDTH / HEIGHT).camera
  const packed = packAssembly(model, { x: 0, z: 0, yaw: orbit.angle }, 1, false)
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  for (let i = 0; i < packed.length; i += 18) {
    const [x, y, z, hx, hy, hz, yaw, tilt, roll, radius, puff, form, finish, color, , , stitch] =
      packed.slice(i, i + 18)
    if (
      Math.min(hx, hy, hz) < 0.001 ||
      Math.max(hx, hy, hz) > 10 ||
      Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > 64 ||
      radius < 0 ||
      radius > 10 ||
      puff < 0 ||
      puff > 0.25 ||
      !Number.isInteger(form) ||
      form < 0 ||
      form > 4 ||
      !Number.isInteger(finish) ||
      finish < 0 ||
      finish > 4 ||
      !Number.isInteger(color) ||
      color < 0 ||
      color > 0xffffff ||
      Math.abs(stitch) > 32
    )
      throw new Error('商品预览的部件尺寸无效')
    const cs = Math.cos(yaw),
      sn = Math.sin(yaw),
      ct = Math.cos(tilt),
      st = Math.sin(tilt),
      cr = Math.cos(roll),
      sr = Math.sin(roll)
    const axes = [
      [cs * cr, sr, sn * cr],
      [-cs * sr * ct - sn * st, cr * ct, -sn * sr * ct + cs * st],
      [cs * sr * st - sn * ct, -cr * st, sn * sr * st + cs * ct],
    ]
    for (let j = 0; j < 8; j++) {
      const p = [x, y, z],
        half = [hx, hy, hz]
      for (let k = 0; k < 3; k++)
        for (let n = 0; n < 3; n++) p[n] += axes[k][n] * half[k] * (j & (1 << k) ? 1 : -1)
      const dy = p[1] - camera.y,
        dz = p[2] - camera.z
      if (dz * Math.cos(camera.tilt) - dy * Math.sin(camera.tilt) <= 0.01)
        throw new Error('商品预览的部件超出镜头范围')
      const q = project(camera, { x: p[0], y: p[1], z: p[2] })
      minX = Math.min(minX, q.x)
      maxX = Math.max(maxX, q.x)
      minY = Math.min(minY, q.y)
      maxY = Math.max(maxY, q.y)
    }
  }
  const spanX = maxX - minX,
    spanY = maxY - minY
  if (![spanX, spanY].every(Number.isFinite) || spanX <= 0 || spanY <= 0)
    throw new Error('商品预览的投影无效')
  orbit.zoom = Math.min(0.91 / spanX, 0.76 / spanY, 4)
  orbit.panX = 0.5 - (camera.u + ((minX + maxX) / 2 - camera.u) * orbit.zoom)
  orbit.panY = 0.46 - (camera.v + ((minY + maxY) / 2 - camera.v) * orbit.zoom)
  return spec
}

/** Isolated, serialized previews; the renderer never owns the application's stage. */
export function productPreviews(): { render(model: Assembly): Promise<string>; stop(): void } {
  let canvas: HTMLCanvasElement | undefined, renderer: InteriorRenderer | undefined
  let stopped = false,
    processing = false,
    failedGpu = false,
    revision = 0,
    pending: PendingFrame | undefined
  let scheduled: ReturnType<typeof setTimeout> | undefined,
    deadline: ReturnType<typeof setTimeout> | undefined
  let idleHandle: number | undefined
  const queue: Job[] = []
  let active: Job | undefined
  const output = document.createElement('canvas')
  output.width = WIDTH
  output.height = HEIGHT
  const ctx = output.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('浏览器无法生成商品预览')
  const cancelDeadline = () => {
    if (deadline) clearTimeout(deadline)
    deadline = undefined
  }
  const armDeadline = () => {
    cancelDeadline()
    if (pending && !document.hidden)
      deadline = setTimeout(() => {
        const p = pending
        pending = undefined
        p?.reject(new Error('商品预览渲染超时'))
      }, 15000)
  }
  const visibility = () => armDeadline()
  document.addEventListener('visibilitychange', visibility)
  const frameDone = (f: InteriorFrame) => {
    if (pending?.revision === f.revision) {
      const p = pending
      pending = undefined
      cancelDeadline()
      p.resolve(f)
    }
  }
  const failure = (message: string) => {
    if (pending) {
      const p = pending
      pending = undefined
      cancelDeadline()
      p.reject(new Error(message))
    }
  }
  const dispose = () => {
    const gl = renderer?.kind === 'gpu' ? canvas?.getContext('webgl2') : null
    renderer?.stop()
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    renderer = undefined
    canvas?.remove()
    canvas = undefined
  }
  const makeCanvas = () => {
    const el = document.createElement('canvas')
    el.style.cssText = `position:fixed;left:-10000px;top:0;width:${WIDTH * WORK_SCALE}px;height:${HEIGHT * WORK_SCALE}px;visibility:hidden;pointer-events:none;contain:strict;`
    document.body.append(el)
    canvas = el
    return el
  }
  const start = async () => {
    if (renderer) return
    if (stopped) throw new Error(STOPPED)
    if (!document.body) throw new Error('页面尚未准备好生成商品预览')
    if (!failedGpu) {
      try {
        renderer = createGpuInterior(makeCanvas(), frameDone, failure)
        await renderer.start()
      } catch {
        dispose()
        failedGpu = true
      }
    }
    if (stopped) {
      dispose()
      throw new Error(STOPPED)
    }
    if (!renderer) {
      renderer = createCpuInterior(makeCanvas(), frameDone, failure)
      await renderer.start()
    }
    if (stopped) {
      dispose()
      throw new Error(STOPPED)
    }
    // Both backends require a photo even for their independent studio background.
    renderer.setPhoto(new ImageData(new Uint8ClampedArray(16).fill(255), 2, 2))
  }
  const draw = async (spec: FrameSpec) => {
    await start()
    const rev = ++revision
    const result = new Promise<InteriorFrame>((resolve, reject) => {
      pending = { revision: rev, resolve, reject }
      armDeadline()
    })
    try {
      renderer!.show(spec, rev, false)
    } catch (e) {
      failure(e instanceof Error ? e.message : String(e))
    }
    return result
  }
  const encode = (f: InteriorFrame) => {
    const depths = renderer!.readDepth()
    if (!canvas || !depths || depths.width !== f.width || depths.height !== f.height)
      throw new Error('商品预览深度数据不可用')
    ctx.clearRect(0, 0, WIDTH, HEIGHT)
    ctx.drawImage(canvas, 0, 0, WIDTH, HEIGHT)
    const image = ctx.getImageData(0, 0, WIDTH, HEIGHT),
      target = [247, 247, 245],
      c = f.camera
    // Retint the studio background while retaining the renderer's floor shadows.
    // The depth test leaves the upholstery's real material colors untouched.
    for (let y = 0; y < HEIGHT; y++)
      for (let x = 0; x < WIDTH; x++) {
        const sy = Math.min(f.height - 1, Math.floor(((y + 0.5) * f.height) / HEIGHT)),
          sx = Math.min(f.width - 1, Math.floor(((x + 0.5) * f.width) / WIDTH))
        const d = depths.depth[sy * f.width + sx],
          h = (c.v - (y + 0.5) / HEIGHT) / (c.f * c.aspect)
        const dy = Math.cos(c.tilt) * h - Math.sin(c.tilt),
          floor = dy < -0.00001 ? -c.y / dy : Infinity
        if (d < 63 && d < floor - 0.003) continue
        const base = 0.96 + 0.04 * Math.max(0, Math.min(1, 0.46 - dy * 1.2)),
          index = (y * WIDTH + x) * 4
        for (let k = 0; k < 3; k++)
          image.data[index + k] = Math.min(
            255,
            Math.round((image.data[index + k] * target[k]) / (255 * [0.955, 0.945, 0.921][k] * base)),
          )
      }
    ctx.putImageData(image, 0, 0)
    const url = output.toDataURL('image/webp', 0.9)
    if (!url.startsWith('data:image/webp;')) throw new Error('浏览器不支持 WebP 商品预览')
    return url
  }
  const schedule = () => {
    if (stopped || processing || scheduled || idleHandle !== undefined || !queue.length) return
    const run = () => {
      scheduled = undefined
      idleHandle = undefined
      void drain()
    }
    if (typeof requestIdleCallback === 'function')
      idleHandle = requestIdleCallback(run, { timeout: 250 })
    else scheduled = setTimeout(run, 0)
  }
  const drain = async () => {
    if (stopped || processing) return
    const job = queue.shift()
    if (!job) return
    active = job
    processing = true
    try {
      const spec = previewSpec(job.model)
      let url: string
      try {
        const f = await draw(spec)
        if (stopped) throw new Error(STOPPED)
        url = encode(f)
      } catch (e) {
        if (stopped || failedGpu || renderer?.kind !== 'gpu') throw e
        dispose()
        failedGpu = true
        const f = await draw(spec)
        if (stopped) throw new Error(STOPPED)
        url = encode(f)
      }
      job.resolve(url)
    } catch (e) {
      if (renderer?.kind === 'cpu') dispose()
      job.reject(e instanceof Error ? e : new Error(String(e)))
    } finally {
      active = undefined
      processing = false
      schedule()
    }
  }
  return {
    render(model) {
      if (stopped) return Promise.reject(new Error(STOPPED))
      if (queue.length + (active ? 1 : 0) >= MAX_QUEUE)
        return Promise.reject(new Error('商品预览队列已满'))
      try {
        const copy = structuredClone(model)
        return new Promise((resolve, reject) => {
          queue.push({ model: copy, resolve, reject })
          schedule()
        })
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)))
      }
    },
    stop() {
      if (stopped) return
      stopped = true
      if (scheduled) clearTimeout(scheduled)
      if (idleHandle !== undefined) cancelIdleCallback(idleHandle)
      scheduled = undefined
      idleHandle = undefined
      cancelDeadline()
      document.removeEventListener('visibilitychange', visibility)
      const error = new Error(STOPPED)
      for (const job of queue.splice(0)) job.reject(error)
      if (pending) {
        const p = pending
        pending = undefined
        p.reject(error)
      }
      active?.reject(error)
      dispose()
      output.width = output.height = 0
    },
  }
}
