import * as THREE from 'three'
import type { CameraPreset } from './camera-profile'
import type { MeterState } from './light-meter'
import { createRoomLens } from './room-lens'
import { createAssetRenderer } from './asset-view'
import { daylightProbe } from './daylight'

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
}

/** No perpetual loop. A transition may explicitly request its next paint.
 * Normal draws and actual shadow map submissions are metered independently. */
export function demandView(
  canvas: HTMLCanvasElement,
  paint: (now: number) => boolean,
  onRender: () => void,
) {
  const renderer = createAssetRenderer(canvas)
  renderer.toneMapping = THREE.AgXToneMapping
  renderer.info.autoReset = false
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(42, 1, 0.025, 70)
  const lens =
    new URLSearchParams(location.search).get('lens') === 'off'
      ? undefined
      : createRoomLens(renderer, camera, resolve)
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
  let calls = 0,
    triangles = 0,
    shadowDraws = 0,
    shadowTriangles = 0
  let probe: ReturnType<typeof daylightProbe>
  function setupEnvironment(group: THREE.Group, w: number, d: number) {
    if (probes) return
    probe = daylightProbe(renderer, group, w, d)
    if (probe) {
      scene.environment = probe.texture
      probes++
    }
  }
  function watchCasters(root: THREE.Object3D) {
    root.traverse((m) => {
      if (!m.castShadow) return
      m.onAfterShadow = () => {
        shadowDraws = renderer.info.render.calls
        shadowTriangles = renderer.info.render.triangles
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
    shadowDraws = shadowTriangles = 0
    renderer.info.reset()
    const resolved = lens?.render(scene, time, full)
    if (!lens) renderer.render(scene, camera)
    scatterDraws = Number(!!resolved?.scattered)
    meterDraws = Number(!!resolved?.measured)
    if (shadowDraws) shadowUpdates++
    calls = renderer.info.render.calls
    triangles = renderer.info.render.triangles
    if (full) {
      sceneCalls = calls - shadowDraws - meterDraws
      sceneTriangles = triangles - shadowTriangles - meterDraws
    }
    frames++
    recent.push(performance.now())
    countLastSecond(recent.at(-1)!)
    if (more) request()
    else if (resolved?.moving) resolve()
    onRender()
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
      renderer: !lens || lens.meter.camera === 'clean' ? 'WebGL2 · AgX' : 'WebGL2 · ISP',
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
      queued: !!raf || !!lens?.meter.pending,
      camera: lens?.meter.camera ?? 'clean',
      ae: lens?.meter.status() ?? { state: 'unavailable', ev: 0, target: 0, samples: 0 },
      scatterDraws,
      meterDraws,
      sceneCalls,
      sceneTriangles,
    }
  }
  return {
    renderer,
    scene,
    camera,
    setupEnvironment,
    setCamera(preset: CameraPreset) {
      if (lens?.meter.setCamera(preset)) resolve()
    },
    optical: () => !!lens && lens.meter.camera !== 'clean',
    atmosphere: lens?.atmosphere,
    watchCasters,
    request,
    resize,
    metrics,
    shadow,
    dispose() {
      disposed = true
      cancelAnimationFrame(raf)
      probe?.dispose()
      lens?.dispose()
      renderer.dispose()
    },
  }
}
