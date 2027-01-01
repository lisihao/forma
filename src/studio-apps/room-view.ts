import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { button, el } from '../studio/controls'
import { captureRenderer } from '../spatial/renderer-lifetime'
import { studioEnvironment } from '../spatial/studio-environment'
import { mountRoom, sceneAssemblies } from '../../plugins/material-depth-interior/bake'
import { openRoom } from '../../plugins/material-depth-interior/archive'
import { readPack } from '../../plugins/material-depth-interior/store'

/** Move through the very same source geometry, with no parallax trick indoors. */
export async function visitRoom(uri: string, signal: AbortSignal) {
  const { source, meta } = await openRoom(await readPack(uri), uri)
  signal.throwIfAborted()
  const { items } = sceneAssemblies(source)
  const dialog = el('dialog', undefined, 'studio-visit')
  const canvas = el('canvas')
  canvas.tabIndex = 0
  const header = el('div'),
    feet = el('p', '拖动环视，滚轮缩放。方向键或 WASD 移动。')
  const done = button('回到桌边', () => dialog.close())
  done.id = 'room-leave'
  header.append(el('strong', meta.title), done)
  dialog.append(header, canvas, feet)
  document.body.append(dialog)
  dialog.showModal()
  const { renderer: r, release } = captureRenderer(
    canvas,
    () => new T.WebGLRenderer({ canvas, antialias: true }),
  )
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(54, 1, 0.025, 90)
  const env = studioEnvironment(r)
  r.setPixelRatio(Math.min(window.devicePixelRatio, 1.8))
  r.toneMapping = T.AgXToneMapping
  r.toneMappingExposure = 1.04
  r.shadowMap.enabled = true
  r.shadowMap.type = T.PCFShadowMap
  r.shadowMap.autoUpdate = false
  r.shadowMap.needsUpdate = true
  scene.environment = env?.texture ?? null
  scene.environmentIntensity = 0.37
  scene.background = new T.Color(0xb8d0d8)
  const [width, height, depth] = meta.size
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = false
  controls.enablePan = false
  const eye = Math.min(height * 0.54, 1.63)
  camera.position.set(0, eye, 0.28)
  controls.target.set(0, eye - 0.24, -depth * 0.65)
  controls.maxPolarAngle = 2.23
  controls.minPolarAngle = 0.65
  controls.maxAzimuthAngle = 1.32
  controls.minAzimuthAngle = -1.32
  controls.minDistance = 0.32
  controls.maxDistance = depth * 1.25
  controls.update()
  const abort = new AbortController()
  let raf = 0
  const refresh = () => {
    if (raf || abort.signal.aborted) return
    raf = requestAnimationFrame(() => {
      raf = 0
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      if (!w || !h) return
      if (camera.aspect !== w / h || r.getSize(new T.Vector2()).x !== w) {
        camera.aspect = w / h
        camera.updateProjectionMatrix()
        r.setSize(w, h, false)
      }
      r.render(scene, camera)
    })
  }
  const unmount = mountRoom(scene, items, refresh)
  const observer = new ResizeObserver(refresh)
  observer.observe(canvas)
  controls.addEventListener('change', refresh)
  canvas.addEventListener(
    'keydown',
    (e) => {
      const direction: Record<string, [number, number]> = {
        KeyW: [0, -1],
        ArrowUp: [0, -1],
        KeyS: [0, 1],
        ArrowDown: [0, 1],
        ArrowLeft: [-1, 0],
        KeyA: [-1, 0],
        ArrowRight: [1, 0],
        KeyD: [1, 0],
      }
      const step = direction[e.code]
      if (!step) return
      e.preventDefault()
      const p = camera.position,
        v = p.clone()
      p.x = T.MathUtils.clamp(p.x + step[0] * 0.22, -width * 0.45, width * 0.45)
      p.z = T.MathUtils.clamp(p.z + step[1] * 0.22, -depth * 0.87, 0.38)
      controls.target.add(p.clone().sub(v))
      controls.update()
      refresh()
    },
    { signal: abort.signal },
  )
  const close = () => {
    if (abort.signal.aborted) return
    abort.abort()
    observer.disconnect()
    controls.removeEventListener('change', refresh)
    controls.dispose()
    cancelAnimationFrame(raf)
    unmount()
    env?.dispose()
    release()
    dialog.remove()
  }
  dialog.addEventListener('close', close, { once: true })
  signal.addEventListener('abort', close, { once: true, signal: abort.signal })
  refresh()
  canvas.focus()
}
