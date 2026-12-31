import * as THREE from 'three'
import type { Mount } from '../plugins/registry'
import type { LensExtension, WorldFrame, WorldInstance } from '../plugins/types'
import type { CameraPreset } from './camera-profile'
import type { MeterState } from './light-meter'
import { createRenderInspection, type RenderMode } from './render-inspection'
import { createRoomLens } from './room-lens'
import { createAssetRenderer } from './asset-renderer'
import { daylightProbe } from './daylight'
import { studioEnvironment } from './studio-environment'
import { captureRenderer } from './renderer-lifetime'
import type { Viewport } from './viewports'

// The optional backend runs only for a fully dirty scene, never during the
// exposure tail. A thrown backend is quarantined before the fallback draw.
export function submitWorld(world: Mount<WorldInstance> | undefined, frame: WorldFrame) {
  const { renderer, scene, camera } = frame
  const handled = world?.call('render', (instance) => {
    if (!instance.render) return false
    const target = renderer.getRenderTarget()
    const clear = renderer.autoClear
    try {
      const result: unknown = instance.render(frame)
      if (result instanceof Promise) return result
      return true
    } finally {
      renderer.autoClear = clear
      if (renderer.getRenderTarget() !== target) renderer.setRenderTarget(target)
    }
  })
  if (!handled) renderer.render(scene, camera)
}

type Comparison = {
  panes: [Viewport, Viewport]
  prepare: (index: number, pane: Viewport, full: boolean) => void
}

export type FrameMetrics = {
  renderer: string
  drawCalls: number
  triangles: number
  shadowUpdates: number
  shadowDraws: number
  totalCalls: number
  frames: number
  idleRedraws: number | null
  dpr: number
  viewport: string
  pixels: string
  probes: number
  queued: boolean
  camera: CameraPreset
  ae: MeterState
  scatterDraws: number
  meterDraws: number
  sceneCalls: number
  sceneTriangles: number
  /** The wireframe pass draws edges. Its only solid triangles are the resolve quad. */
  sceneLines?: number
}

/** No perpetual loop. A transition may explicitly request its next paint.
 * Normal draws and actual shadow map submissions are metered independently. */
export function demandView(
  canvas: HTMLCanvasElement,
  paint: (now: number) => boolean,
  onRender: (settled: boolean) => void,
) {
  const ownedRenderer = captureRenderer(canvas, () => createAssetRenderer(canvas))
  const { renderer } = ownedRenderer
  const gl = renderer.getContext()
  const details = gl.getExtension('WEBGL_debug_renderer_info')
  // Software WebGL can expose the same shader limits as a discrete GPU.
  // Pass only a budget hint to worlds, never driver or device identifiers.
  const softwareRenderer =
    !!details &&
    /SwiftShader|llvmpipe|softpipe|software rasterizer|Microsoft Basic Render Driver/i.test(
      gl.getParameter(details.UNMASKED_RENDERER_WEBGL),
    )
  renderer.toneMapping = THREE.AgXToneMapping
  renderer.info.autoReset = false
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(42, 1, 0.025, 70)
  const lens =
    new URLSearchParams(location.search).get('lens') === 'off'
      ? undefined
      : createRoomLens(renderer, camera, resolve)
  let world: Mount<WorldInstance> | undefined
  let comparison: Comparison | undefined
  let inspection: THREE.Scene | undefined
  let renderMode: RenderMode = 'final'
  let inspector: ReturnType<typeof createRenderInspection> | undefined
  function setRenderMode(value: RenderMode) {
    if (value === renderMode) return
    if (value === 'final') {
      inspector?.dispose()
      inspector = undefined
    } else inspector ??= createRenderInspection(renderer)
    renderMode = value
    request()
  }
  let deepFocus = false
  let secondary: typeof lens,
    activeLens = lens
  let dirty = true,
    sceneCalls = 0,
    sceneTriangles = 0,
    scatterDraws = 0,
    meterDraws = 0
  let raf = 0,
    frames = 0,
    disposed = false,
    shadowUpdates = 0,
    probes = 0
  const recent: number[] = [],
    start = performance.now()
  function countLastSecond(now: number) {
    while (recent.length && recent[0] <= now - 1000) recent.shift()
    return now - start < 1000 ? null : recent.length
  }
  let sceneLines: number | undefined
  let calls = 0,
    triangles = 0,
    shadowDraws = 0,
    shadowTriangles = 0,
    startCalls = 0,
    startTriangles = 0,
    passShadows = 0,
    passShadowTriangles = 0
  let probe: ReturnType<typeof daylightProbe>
  // A change of world (or a late arriving panorama) updates the underlying
  // environment without overwriting the active tabletop lighting.
  let studio: ReturnType<typeof studioEnvironment>
  let backdrop: THREE.Texture | null = null
  function setEnvironment(texture: THREE.Texture) {
    backdrop = texture
    if (!studio) scene.environment = texture
  }
  function studioLighting(enabled: boolean) {
    if (enabled && !studio) {
      studio = studioEnvironment(renderer)
      if (studio) {
        scene.environment = studio.texture
        probes++
      }
    } else if (!enabled && studio) {
      scene.environment = backdrop
      studio.dispose()
      studio = undefined
    }
    return !!studio
  }
  function setupEnvironment(group: THREE.Group, w: number, d: number) {
    if (probe) {
      setEnvironment(probe.texture)
      return
    }
    probe = daylightProbe(renderer, group, w, d)
    if (probe) {
      setEnvironment(probe.texture)
      probes++
    }
  }
  function watchCasters(root: THREE.Object3D) {
    root.traverse((m) => {
      if (!m.castShadow) return
      m.onAfterShadow = () => {
        passShadows = renderer.info.render.calls - startCalls
        passShadowTriangles = renderer.info.render.triangles - startTriangles
      }
    })
  }
  const shadow = () => {
    renderer.shadowMap.needsUpdate = true
  }
  function draw(time: number) {
    raf = 0
    if (disposed) return
    const full = dirty || !lens
    dirty = false
    const more = full && paint(time)
    shadowDraws = shadowTriangles = scatterDraws = meterDraws = 0
    renderer.info.reset()
    let adapting = false
    const render = (optics: typeof lens, pane?: Viewport) => {
      startCalls = renderer.info.render.calls
      startTriangles = renderer.info.render.triangles
      passShadows = passShadowTriangles = 0
      const submit = () => submitWorld(world, { renderer, scene, camera, now: time })
      const result = optics?.render(scene, time, full, pane, submit)
      if (!optics) submit()
      if (passShadows) shadowUpdates++
      shadowDraws += passShadows
      shadowTriangles += passShadowTriangles
      if (result?.scattered) scatterDraws++
      if (result?.measured) meterDraws++
      if (result?.moving) adapting = true
    }
    if (comparison) {
      const { panes, prepare } = comparison
      const { clientWidth: w, clientHeight: h } = canvas
      renderer.setScissorTest(true)
      try {
        for (const [index, pane] of panes.entries()) {
          const { x, y, width, height } = pane
          renderer.setViewport(x, h - y - height, width, height)
          renderer.setScissor(x, h - y - height, width, height)
          activeLens = index ? secondary : lens
          prepare(index, pane, full)
          render(activeLens, pane)
        }
      } finally {
        activeLens = lens
        renderer.setScissorTest(false)
        renderer.setViewport(0, 0, w, h)
        renderer.setScissor(0, 0, w, h)
      }
    } else if (inspection) renderer.render(inspection, camera)
    else if (renderMode !== 'final' && inspector) inspector.render(scene, camera, renderMode)
    else render(lens)
    calls = renderer.info.render.calls
    triangles = renderer.info.render.triangles
    if (full) {
      sceneCalls = calls - shadowDraws - meterDraws
      sceneTriangles = triangles - shadowTriangles - meterDraws
      sceneLines =
        renderMode === 'wireframe' && !comparison && !inspection
          ? renderer.info.render.lines
          : undefined
    }
    frames++
    recent.push(performance.now())
    countLastSecond(recent.at(-1)!)
    if (more) request()
    else if (adapting) resolve()
    onRender(!more && !adapting)
  }
  function request() {
    dirty = true
    resolve()
  }
  // The exposure tail reuses the linear image and depth. It cannot advance
  // scene animation, invalidate shadows or start a new render loop on its own.
  function resolve() {
    if (!disposed && !raf) raf = requestAnimationFrame(draw)
  }
  const configuredSize = new THREE.Vector2()
  function resize() {
    const w = Math.max(1, canvas.clientWidth),
      h = Math.max(1, canvas.clientHeight)
    // Revealing the same canvas after the table fires ResizeObserver even
    // when its drawing buffer is unchanged. Do not clear or paint it again.
    const ratio = Math.min(2, devicePixelRatio || 1)
    renderer.getSize(configuredSize)
    if (
      frames &&
      configuredSize.x === w &&
      configuredSize.y === h &&
      renderer.getPixelRatio() === ratio
    )
      return
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    request()
  }
  function metrics(): FrameMetrics {
    return {
      renderer: !lens || lens.meter.optics.mode === 0 ? 'WebGL2 · AgX' : 'WebGL2 · ISP',
      drawCalls: calls - shadowDraws,
      triangles: triangles - shadowTriangles,
      shadowDraws,
      totalCalls: calls,
      shadowUpdates,
      frames,
      idleRedraws: countLastSecond(performance.now()),
      dpr: renderer.getPixelRatio(),
      viewport: canvas.clientWidth + ' × ' + canvas.clientHeight,
      pixels: canvas.width + ' × ' + canvas.height,
      probes,
      queued: !!raf || !!lens?.meter.pending || !!secondary?.meter.pending,
      camera: lens?.meter.camera ?? 'clean',
      ae: lens?.meter.status() ?? { state: 'unavailable', ev: 0, target: 0, samples: 0 },
      scatterDraws,
      meterDraws,
      sceneCalls,
      sceneTriangles,
      sceneLines,
    }
  }
  return {
    renderer,
    softwareRenderer,
    scene,
    camera,
    setupEnvironment,
    setEnvironment,
    studioLighting,
    setRenderMode,
    renderMode: () => renderMode,
    setWorld(next: Mount<WorldInstance> | undefined, landscape = false) {
      setRenderMode('final')
      world = next
      deepFocus = landscape
      lens?.deepFocus(deepFocus, softwareRenderer)
      secondary?.deepFocus(deepFocus, softwareRenderer)
    },
    setCamera(preset: CameraPreset, config?: LensExtension) {
      const a = lens?.meter.setCamera(preset, config)
      const b = secondary?.meter.setCamera(preset, config)
      if (a || b) resolve()
    },
    inspect(next?: THREE.Scene) {
      inspection = next
      request()
    },
    compare(next?: Comparison) {
      if (next && !comparison && lens) {
        secondary = createRoomLens(renderer, camera, resolve)
        secondary?.deepFocus(deepFocus, softwareRenderer)
        secondary?.meter.setCamera(lens.meter.camera, lens.meter.optics)
      } else if (!next) {
        secondary?.dispose()
        secondary = undefined
      }
      comparison = next
      request()
    },
    exposure: (index: number) => (index ? secondary : lens)?.meter.status(),
    lightLevels(index: number) {
      if (inspection || (!comparison && renderMode !== 'final')) return undefined
      return (index ? secondary : lens)?.levels()
    },
    optical: () => renderMode === 'final' && !!lens && lens.meter.optics.mode !== 0,
    lensBarrel: () => activeLens?.meter.optics.barrel ?? 0,
    atmosphere: lens ? (sun: number, mist: number) => activeLens?.atmosphere(sun, mist) : undefined,
    watchCasters,
    request,
    resize,
    metrics,
    shadow,
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      inspector?.dispose()
      studio?.dispose()
      probe?.dispose()
      secondary?.dispose()
      lens?.dispose()
      ownedRenderer.release()
    },
  }
}
