// Browser half of atelier-backends.mjs. The real Forma compiler and
// widgetSurface manage the same S0 instances for both backends.
import * as THREE from 'three'
import { WebGPURenderer } from 'three/webgpu'
import blueprint from '../examples/habitat/seaside-atelier.world.json'
import { parseWorldIR } from '../src/world-ir/ir'
import { assembleAssets } from '../src/world-ir/compiler'
import { habitatProject, readHabitat, widgetConfig, desk } from '../src/composer/habitat'
import { StudioSession } from '../src/composer/studio'
import { widgetSurface } from '../src/habitat/widget-surface'
import { plugins } from '../src/plugins/catalog'
import { createWritingDesk } from '../src/spatial/desk-furnishings'
import { finishes } from '../plugins/material-matsynth/library'

type BenchCounters = { raf: number; callbacks: number; glDraws: number; gpuSubmits: number }
type ProbeAPI = {
  status: 'starting' | 'ready' | 'error'
  error?: string
  result?: unknown
  idle?: () => BenchCounters & { frames: number; pending: number }
  stopPublicLoop?: () => Promise<{ callback: unknown } | null>
  dispose?: () => Promise<{ rootChildren: number; materialPhase: string; disposed: boolean }>
}
type ProbeWindow = Window & { __bench: BenchCounters; __atelierBackends: ProbeAPI }
type GPUBackend = {
  isWebGPUBackend?: boolean
  isWebGLBackend?: boolean
  trackTimestamp?: boolean
  device?: {
    features: Iterable<string>
    adapterInfo?: { vendor: string; architecture: string; description: string; device: string }
  }
}
type TimerExtension = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }
const probe = window as unknown as ProbeWindow
const api: ProbeAPI = (probe.__atelierBackends = { status: 'starting' })
const kind = new URLSearchParams(location.search).get('backend')
const canvasElement = document.querySelector('#comparison')
if (!(canvasElement instanceof HTMLCanvasElement)) throw Error('Comparison canvas is missing')
const canvas = canvasElement
const scene = new THREE.Scene()
scene.background = new THREE.Color(0xd8ddd9)
const camera = new THREE.PerspectiveCamera(36, 1280 / 800, 0.01, 60)
camera.position.set(desk.x + 0.34, desk.top + 1.11, desk.z + 2.44)
camera.lookAt(desk.x, desk.top + 0.25, desk.z)
const sky = new THREE.HemisphereLight(0xf4f6ff, 0xb7aa8d, 1.35)
const sun = new THREE.DirectionalLight(0xffe8cc, 2.15)
sun.position.set(desk.x - 1.8, desk.top + 3.5, desk.z + 2.5)
sun.target.position.set(desk.x, desk.top, desk.z)
sun.castShadow = true
sun.shadow.mapSize.set(1024, 1024)
sun.shadow.camera.left = -2
sun.shadow.camera.right = 2
sun.shadow.camera.top = 2
sun.shadow.camera.bottom = -2
sun.shadow.camera.near = 0.1
sun.shadow.camera.far = 10
sun.shadow.bias = -0.00015
const fill = new THREE.DirectionalLight(0xc6d9ff, 0.35)
fill.position.set(desk.x + 2, desk.top + 2, desk.z - 1)
scene.add(sky, sun, sun.target, fill)
let renderer: THREE.WebGLRenderer | WebGPURenderer | undefined
let glRenderer: THREE.WebGLRenderer | undefined
let gpuRenderer: WebGPURenderer | undefined
let table: ReturnType<typeof createWritingDesk> | undefined
let wood: THREE.Texture | undefined
let surface: ReturnType<typeof widgetSurface> | undefined
let frame = 0
let pending = 0
let materialRequests = 0
let customShaderHookCalls = 0
let disposed = false
function getRenderer() {
  if (!renderer) throw Error('Renderer is not initialized')
  return renderer
}
function getGPUBackend(): GPUBackend {
  if (!gpuRenderer) throw Error('WebGPU renderer is not initialized')
  return gpuRenderer.backend as unknown as GPUBackend
}
function request() {
  materialRequests++
  if (pending || disposed || !renderer) return
  pending = requestAnimationFrame(() => {
    pending = 0
    if (!disposed) render()
  })
}
function render() {
  getRenderer().render(scene, camera)
  frame++
}
function info() {
  const r = getRenderer().info.render
  // WebGL calls means draw calls. WebGPU calls means cumulative renderer
  // invocations and drawCalls is the resettable per-frame draw count.
  return {
    drawCalls: gpuRenderer ? gpuRenderer.info.render.drawCalls : r.calls,
    triangles: r.triangles,
    points: r.points,
    lines: r.lines,
  }
}
function percentile(values: number[], fraction: number) {
  const ordered = [...values].sort((a, b) => a - b)
  return ordered[Math.min(ordered.length - 1, Math.floor((ordered.length - 1) * fraction))]
}
async function gpuTimings(path: 'webgl2' | 'webgpu') {
  const samples: number[] = []
  if (path === 'webgl2') {
    if (!glRenderer) throw Error('WebGL renderer is not initialized')
    const gl = glRenderer.getContext()
    if (!(gl instanceof WebGL2RenderingContext))
      return { samples: 0, method: 'EXT_disjoint_timer_query_webgl2', reason: 'WebGL2 unavailable' }
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExtension | null
    if (!ext) return { samples: 0, method: 'EXT_disjoint_timer_query_webgl2', reason: 'unavailable' }
    for (let i = 0; i < 12; i++) {
      const query = gl.createQuery()
      if (!query)
        return {
          samples: samples.length,
          method: 'EXT_disjoint_timer_query_webgl2',
          reason: 'query allocation failed',
        }
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
      render()
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      const deadline = performance.now() + 5000
      while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) && performance.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 10))
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
        gl.deleteQuery(query)
        return {
          samples: samples.length,
          method: 'EXT_disjoint_timer_query_webgl2',
          reason: 'query timed out',
        }
      }
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT)
      const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6
      gl.deleteQuery(query)
      if (disjoint)
        return {
          samples: samples.length,
          method: 'EXT_disjoint_timer_query_webgl2',
          reason: 'disjoint GPU clock',
        }
      if (!Number.isFinite(ms) || ms <= 0)
        return {
          samples: samples.length,
          method: 'EXT_disjoint_timer_query_webgl2',
          reason: 'invalid timestamp',
        }
      samples.push(ms)
      await nextFrame()
    }
  } else {
    const gpu = gpuRenderer
    if (!gpu) throw Error('WebGPU renderer is not initialized')
    if (!getGPUBackend().trackTimestamp)
      return { samples: 0, method: 'WebGPU timestamp-query via Three', reason: 'unavailable' }
    await gpu.resolveTimestampsAsync('render')
    for (let i = 0; i < 12; i++) {
      render()
      await nextFrame()
      const ms = await gpu.resolveTimestampsAsync('render')
      if (ms === undefined || !Number.isFinite(ms) || ms <= 0)
        return {
          samples: samples.length,
          method: 'WebGPU timestamp-query via Three',
          reason: 'invalid timestamp',
        }
      samples.push(ms)
    }
  }
  return {
    samples: samples.length,
    method: path === 'webgl2' ? 'EXT_disjoint_timer_query_webgl2' : 'WebGPU timestamp-query via Three',
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    note: 'GPU timestamps. Renderer pass composition differs by backend.',
  }
}
async function texturesReady() {
  const start = performance.now()
  while (true) {
    const d = finishes.diagnostics()
    if (d.phase === 'ready') return { elapsedMs: performance.now() - start, ...d }
    if (d.phase === 'error') throw Error('Matsynth: ' + d.error)
    if (performance.now() - start > 60000) throw Error('Matsynth did not settle within 60 seconds')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
async function nextFrame() {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
}
async function run() {
  const setupStart = performance.now()
  const ir = parseWorldIR(structuredClone(blueprint))
  const assembly = await assembleAssets(ir)
  const session = new StudioSession(habitatProject(assembly.spec))
  const view = readHabitat(session.shown)
  const config = (assembly.spec.widgets ?? []).map((w) => ({
    id: w.id,
    type: w.type,
    config: widgetConfig(w, assembly.spec.widgets),
  }))
  if (config.length !== 2 || config.some((w) => w.type !== 'facade'))
    throw Error('The world must contain its two registered facade instances')
  if (!plugins.widgets.get('facade')) throw Error('Forma S0 facade widget is unavailable')
  const path = kind === 'webgpu' ? 'webgpu' : kind === 'webgl2' ? 'webgl2' : null
  if (!path) throw Error('Unknown backend')
  const rendererStart = performance.now()
  if (path === 'webgpu') {
    if (!(navigator as Navigator & { gpu?: unknown }).gpu)
      throw Error('WebGPU is unavailable in this Chrome context')
    gpuRenderer = new WebGPURenderer({ canvas, antialias: true, alpha: false, trackTimestamp: true })
    renderer = gpuRenderer
    await gpuRenderer.init()
    const backend = getGPUBackend()
    if (!backend.isWebGPUBackend || backend.isWebGLBackend)
      throw Error('WebGPU renderer silently fell back to WebGL; comparison rejected')
  } else {
    glRenderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    })
    renderer = glRenderer
  }
  const rendererInitMs = performance.now() - rendererStart
  const activeRenderer = getRenderer()
  activeRenderer.setPixelRatio(1)
  activeRenderer.setSize(1280, 800, false)
  activeRenderer.toneMapping = THREE.AgXToneMapping
  activeRenderer.toneMappingExposure = 1
  activeRenderer.outputColorSpace = THREE.SRGBColorSpace
  activeRenderer.shadowMap.enabled = true
  activeRenderer.shadowMap.type = THREE.PCFShadowMap
  wood = await new THREE.TextureLoader().loadAsync('/habitat/oak.webp')
  wood.colorSpace = THREE.SRGBColorSpace
  table = createWritingDesk(false, wood)
  table.group.position.set(desk.x, 0, desk.z)
  table.phonograph.visible = false
  scene.add(table.group)
  const fixedNodes = new Set(scene.children)
  const errors: string[] = []
  surface = widgetSurface(
    {
      scene,
      request,
      watchCasters() {},
      shadow() {
        if (glRenderer) glRenderer.shadowMap.needsUpdate = true
      },
    },
    () => false,
    undefined,
    (message) => errors.push(message),
  )
  surface.sync(view, session)
  if (errors.length || !surface.parts('west').length || !surface.parts('east').length)
    throw Error('Forma widgetSurface could not mount both facades: ' + errors.join('; '))
  const nodes = scene.children.filter((node) => !fixedNodes.has(node))
  const diagnosticsBefore = surface.diagnostics()
  const remounted = surface.sync(view, session)
  const diagnosticsAfter = surface.diagnostics()
  if (remounted || JSON.stringify(diagnosticsBefore) !== JSON.stringify(diagnosticsAfter))
    throw Error('Forma widgetSurface did not retain its instances on the same revision')
  // Track actual WebGL hook invocations without altering shader contents.
  const observed = new Set<THREE.Material>()
  for (const node of nodes)
    node.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      const materials: THREE.Material[] = Array.isArray(child.material)
        ? child.material
        : [child.material]
      for (const material of materials) {
        if (
          observed.has(material) ||
          material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile
        )
          continue
        observed.add(material)
        const original = material.onBeforeCompile
        material.onBeforeCompile = (shader, gl) => {
          customShaderHookCalls++
          original.call(material, shader, gl)
        }
        material.needsUpdate = true
      }
    })
  const materials = await texturesReady()
  if (pending) await nextFrame()
  for (let i = 0; i < 4; i++) {
    activeRenderer.info.reset()
    render()
    await nextFrame()
  }
  const startupMs = performance.now() - setupStart
  const cpuSamples: number[] = []
  for (let i = 0; i < 30; i++) {
    activeRenderer.info.reset()
    const start = performance.now()
    render()
    cpuSamples.push(performance.now() - start)
    await nextFrame()
  }
  const gpu = await gpuTimings(path)
  activeRenderer.info.reset()
  render()
  const renderInfo = info()
  const materialsOnMeshes = {
    meshes: 0,
    maps: 0,
    normalMaps: 0,
    roughnessMaps: 0,
    shadersWithCustomOnBeforeCompile: 0,
  }
  for (const node of nodes)
    node.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      materialsOnMeshes.meshes++
      const list: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material]
      for (const material of list) {
        if (material instanceof THREE.MeshStandardMaterial) {
          if (material.map) materialsOnMeshes.maps++
          if (material.normalMap) materialsOnMeshes.normalMaps++
          if (material.roughnessMap) materialsOnMeshes.roughnessMaps++
        }
        if (material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile)
          materialsOnMeshes.shadersWithCustomOnBeforeCompile++
      }
    })
  const diagnostics = surface.diagnostics()
  const parts = config.map((w) => ({
    id: w.id,
    parts: surface!.parts(w.id),
    diagnostics: diagnostics[w.id],
  }))
  const gl = glRenderer?.getContext()
  const glDebug = gl?.getExtension('WEBGL_debug_renderer_info')
  const gpuBackend = gpuRenderer && getGPUBackend()
  const device = gpuBackend?.device
  const adapter = device?.adapterInfo
  if (path === 'webgpu' && !device) throw Error('WebGPU device is unavailable after initialization')
  if (path === 'webgl2' && !gl) throw Error('WebGL context is unavailable after initialization')
  const backend =
    path === 'webgpu'
      ? {
          requested: path,
          actual: gpuBackend?.isWebGPUBackend ? 'WebGPU' : 'unexpected',
          adapter: adapter
            ? {
                vendor: adapter.vendor,
                architecture: adapter.architecture,
                description: adapter.description,
                device: adapter.device,
              }
            : null,
          deviceFeatures: Array.from(device!.features).sort(),
          timestampQueryEnabled: Boolean(gpuBackend?.trackTimestamp),
        }
      : {
          requested: path,
          actual: 'WebGL2',
          renderer: gl!.getParameter(glDebug?.UNMASKED_RENDERER_WEBGL ?? gl!.RENDERER),
          version: gl!.getParameter(gl!.VERSION),
          timerQueryAvailable: Boolean(gl!.getExtension('EXT_disjoint_timer_query_webgl2')),
          error: gl!.getError(),
        }
  api.result = {
    backend,
    rendererInitMs,
    startupMs,
    camera: {
      position: camera.position.toArray(),
      target: [desk.x, desk.top + 0.25, desk.z],
      fov: camera.fov,
    },
    viewport: {
      width: 1280,
      height: 800,
      dpr: activeRenderer.getPixelRatio(),
      pixels: [canvas.width, canvas.height],
    },
    light: { hemi: 1.35, sun: 2.15, fill: 0.35, shadow: [1024, 1024] },
    materialStatus: materials,
    materialsOnMeshes,
    customShaderHookCalls,
    config,
    worldId: assembly.spec.meta.id,
    assembly: {
      objects: assembly.receipt.objects,
      ai: assembly.receipt.ai,
      elapsedMs: assembly.receipt.elapsedMs,
      mount: 'widgetSurface.sync',
      reusedSameRevision: !remounted,
    },
    parts,
    renderInfo,
    cpuSubmissionMs: {
      samples: cpuSamples.length,
      p50: percentile(cpuSamples, 0.5),
      p95: percentile(cpuSamples, 0.95),
    },
    gpuTimeMs: gpu,
    materialRequests,
  }
  api.idle = () => ({ ...probe.__bench, frames: frame, pending })
  api.stopPublicLoop = async () => {
    if (!gpuRenderer) return null
    await gpuRenderer.setAnimationLoop(null)
    return { callback: gpuRenderer.getAnimationLoop() }
  }
  api.dispose = async () => {
    disposed = true
    if (pending) cancelAnimationFrame(pending)
    surface?.clear()
    const rootChildren = nodes.filter((node) => node.parent === scene).length
    const remainingWidgets = Object.keys(surface?.diagnostics() ?? {}).length
    if (remainingWidgets) throw Error('Forma widgetSurface retained mounted widgets after clear')
    table?.dispose()
    table?.group.removeFromParent()
    wood?.dispose()
    await activeRenderer.dispose()
    return { rootChildren, materialPhase: finishes.diagnostics().phase, disposed: true }
  }
  api.status = 'ready'
}
run().catch(async (error: unknown) => {
  api.status = 'error'
  api.error = error instanceof Error ? (error.stack ?? error.message) : String(error)
  disposed = true
  if (pending) cancelAnimationFrame(pending)
  surface?.clear()
  table?.dispose()
  table?.group.removeFromParent()
  wood?.dispose()
  if (renderer) await renderer.dispose()
})
