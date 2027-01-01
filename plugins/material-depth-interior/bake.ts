import * as T from 'three'
import type { z } from 'zod'
import type { bakeInput } from './index'
import type { ToolHost } from '../../src/plugins/ai-manifest'
import type { WidgetState } from '../../src/plugins/types'
import { plugins } from '../../src/plugins/catalog'
import { parseWorldIR } from '../../src/world-ir/ir'
import { assemblySchema, type AssemblyConfig } from '../../src/composer/assembly'
import { captureRenderer } from '../../src/spatial/renderer-lifetime'
import { studioEnvironment } from '../../src/spatial/studio-environment'
import { finishes } from '../material-matsynth/library'
import { distanceGuide, offsetsX, offsetsY, type Volume } from './guide'
import { packRoom } from './archive'
import { registerRoom } from './store'

type Recipe = z.infer<typeof bakeInput>
const pixelSide = [576, 320] as const
export function captureCamera([w, h, d]: Volume, kx: number, ky: number) {
  const camera = new T.PerspectiveCamera(45, w / h, d, d * 2.005)
  camera.position.set(-kx * w, (0.5 + ky) * h, d)
  camera.projectionMatrix.makePerspective(
    (kx - 0.5) * w,
    (kx + 0.5) * w,
    (0.5 - ky) * h,
    (-0.5 - ky) * h,
    camera.near,
    camera.far,
  )
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  camera.updateMatrixWorld(true)
  return camera
}
export function sceneAssemblies(raw: unknown) {
  const source = parseWorldIR(raw)
  const items = source.objects.map((o) => {
    if (o.kind !== 'widget' || o.type !== 'assembly')
      throw Error('当前烘焙器支持由 Forma 装配物件组成的室内 World IR。')
    const config = assemblySchema.parse(o.config)
    if (config.design.steps.some((step) => step.pieces.some((p) => p.interior)))
      throw Error('不允许递归窗景。请直接使用原室内场景。')
    return { id: o.id, title: o.title ?? o.id, config }
  })
  return { source, items }
}
export function mountRoom(
  scene: T.Scene,
  items: ReturnType<typeof sceneAssemblies>['items'],
  request: () => void,
) {
  const roots: T.Group[] = []
  const leases: { dispose(): void }[] = []
  const dispose = () => {
    for (const l of leases) l.dispose()
    for (const r of roots) r.removeFromParent()
  }
  try {
    for (const item of items) {
      const root = new T.Group()
      roots.push(root)
      scene.add(root)
      const instance = plugins.widgets.mount(
        'assembly',
        (entry, signal) =>
          entry.mount({
            id: item.id,
            title: item.title,
            root,
            signal,
            request,
            desk: { x: 0, z: 0, top: 0 },
            dispatch: () => false,
          }),
        () => root.removeFromParent(),
      )
      if (!instance?.active) throw Error('室内装配插件不可用')
      leases.push(instance)
      instance.call('update', (w) => w.update({ config: item.config } as WidgetState<AssemblyConfig>))
      if (!instance.active) throw Error('室内装配无效')
    }
    const key = new T.DirectionalLight(0xffebc8, 2.42)
    key.position.set(-2.7, 4.3, 3.6)
    key.target.position.set(0, 0.34, -2.15)
    key.castShadow = true
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 4.5, bottom: -4.5, near: 0.1, far: 17 })
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.mapSize.set(1024, 1024)
    key.shadow.bias = -0.00064
    key.shadow.normalBias = 0.012
    const bounce = new T.HemisphereLight(0xfff6e6, 0xa68467, 0.57)
    scene.add(key, key.target, bounce)
    return () => {
      key.shadow.dispose()
      key.removeFromParent()
      key.target.removeFromParent()
      bounce.removeFromParent()
      dispose()
    }
  } catch (e) {
    dispose()
    throw e
  }
}
const webp = (c: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) =>
    c.toBlob(
      async (b) => {
        if (!b) return reject(Error('当前浏览器无法压缩图集'))
        resolve(new Uint8Array(await b.arrayBuffer()))
      },
      'image/webp',
      0.93,
    ),
  )
export async function bakeRoom(args: Recipe, signal: AbortSignal) {
  const { source, items } = sceneAssemblies(args.roomSceneIr)
  const size: Volume = [...args.windowSize, args.depthMeters]
  const [w, h] = pixelSide,
    n = w * h
  const start = performance.now()
  const canvas = document.createElement('canvas')
  const { renderer: r, release } = captureRenderer(
    canvas,
    () => new T.WebGLRenderer({ canvas, antialias: true, alpha: false }),
  )
  const scene = new T.Scene()
  const atlas = document.createElement('canvas')
  atlas.width = w * 5
  atlas.height = h * 5
  const pen = atlas.getContext('2d', { alpha: false })!
  const measured = new T.WebGLRenderTarget(w, h, {
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  })
  const flat = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { range: { value: size[2] } },
    vertexShader:
      'varying float axis;void main(){vec4 v=modelViewMatrix*vec4(position,1.);axis=-v.z;gl_Position=projectionMatrix*v;}',
    fragmentShader:
      'varying float axis;uniform float range;void main(){float z=floor(65535.*clamp((axis-range)/range,0.,1.)+.5);gl_FragColor=vec4(floor(z/256.),mod(z,256.),0.,255.)/255.;}',
  })
  const depth = new Uint16Array(25 * n)
  const rgba = new Uint8Array(4 * n)
  const env = studioEnvironment(r)
  let unmount: (() => void) | undefined
  const receipts: unknown[] = []
  try {
    r.setSize(w, h, false)
    r.toneMapping = T.AgXToneMapping
    r.toneMappingExposure = 1.04
    r.shadowMap.enabled = true
    r.shadowMap.type = T.PCFShadowMap
    r.shadowMap.autoUpdate = false
    r.shadowMap.needsUpdate = true
    scene.environment = env?.texture ?? null
    scene.environmentIntensity = 0.37
    scene.background = new T.Color('#b7d4db')
    unmount = mountRoom(scene, items, () => {})
    const born = performance.now()
    while (finishes.diagnostics().phase === 'loading' && performance.now() - born < 12000) {
      signal.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 12))
    }
    if (finishes.diagnostics().phase === 'error') throw Error('室内材质生成失败。')
    const pt =
      args.quality === 'lumen-pt' ? await (await import('./pt')).refine(items, size, signal) : undefined
    for (let iy = 0; iy < 5; iy++)
      for (let ix = 0; ix < 5; ix++) {
        signal.throwIfAborted()
        const k = iy * 5 + ix,
          camera = captureCamera(size, offsetsX[ix], offsetsY[iy])
        r.setRenderTarget(null)
        if (pt) {
          const { image, receipt } = await pt(ix, iy, w, h)
          pen.drawImage(image, ix * w, iy * h, w, h)
          receipts.push(receipt)
        } else {
          r.render(scene, camera)
          pen.drawImage(canvas, ix * w, iy * h)
        }
        scene.overrideMaterial = flat
        scene.background = new T.Color(0xffff00)
        r.setRenderTarget(measured)
        r.render(scene, camera)
        r.readRenderTargetPixels(measured, 0, 0, w, h, rgba)
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const a = ((h - y - 1) * w + x) * 4
            depth[k * n + y * w + x] = rgba[a] * 256 + rgba[a + 1]
          }
        scene.overrideMaterial = null
        scene.background = new T.Color('#b7d4db')
        if (ix === 4) await new Promise((resolve) => setTimeout(resolve, 0))
      }
  } finally {
    unmount?.()
    env?.dispose()
    flat.dispose()
    r.setRenderTarget(null)
    measured.dispose()
    release()
  }
  signal.throwIfAborted()
  const colourPromise = webp(atlas)
  const guide = distanceGuide(depth, w, h, size)
  const colour = await colourPromise
  const bundle = await packRoom(
    { uri: 'depth-interior://' + args.packId, title: args.title, tags: args.tags ?? [] },
    size,
    w,
    h,
    args.quality,
    source,
    colour,
    depth,
    guide,
  )
  return { ...bundle, receipts, elapsedMs: Math.round(performance.now() - start) }
}
export async function bakeAndRegister(args: Recipe, signal: AbortSignal, host: ToolHost) {
  if (args.quality === 'lumen-pt' && !host.allows('make', 'depth-interior.lumen-pt'))
    throw Error('请先允许本机路径追踪。')
  const b = await bakeRoom(args, signal)
  signal.throwIfAborted()
  const persisted = await registerRoom(b)
  return {
    meta: b.meta,
    sha256: b.sha256,
    bytes: b.bytes.byteLength,
    elapsedMs: b.elapsedMs,
    persisted,
    receipts: b.receipts,
  }
}
