/** Minimal, read-only S0 host for a single approved assembly. The full room
 * stays in the Habitat file. No scene graph is copied from a screenshot or GLB. */
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { plugins } from '../plugins/runtime'
import assembly from '../../plugins/widget-assembly'
import matsynth from '../../plugins/material-matsynth'
import { finishes } from '../../plugins/material-matsynth/library'
import { demandView } from '../spatial/demand-view'
import type { WidgetState } from '../plugins/types'

const status = document.querySelector('output')!
function open() {
  if (!plugins.install(assembly) || !plugins.install(matsynth)) throw Error('装配插件不可用')
  const canvas = document.querySelector('canvas')!
  const data = JSON.parse(document.querySelector('#assembly')!.textContent!)
  const widget = plugins.widgets.get('assembly')!
  const config = widget.schema.parse(data.config) as import('../composer/assembly').AssemblyConfig
  const view = demandView(
    canvas,
    () => false,
    () => {},
  )
  const { scene, camera } = view
  view.setCamera('clean')
  scene.background = new THREE.Color(0xf8f6f0).multiplyScalar(1.65)
  const root = new THREE.Group()
  scene.add(root)
  const instance = plugins.widgets.mount(
    'assembly',
    (entry, signal) =>
      entry.mount({
        id: data.id,
        title: data.title,
        root,
        signal,
        request: view.request,
        desk: { x: 0, z: 0, top: 0 },
        dispatch: () => false,
      }),
    () => root.removeFromParent(),
  )
  if (!instance?.active) throw Error('无法挂载物件')
  instance.call('update', (w) => w.update({ config } as WidgetState))
  const box = new THREE.Box3().setFromObject(root, true)
  if (box.isEmpty()) throw Error('装配没有可见构件')
  const center = box.getCenter(new THREE.Vector3())
  const radius = box.getBoundingSphere(new THREE.Sphere()).radius
  camera.near = radius / 120
  camera.far = radius * 25
  const sun = new THREE.DirectionalLight(0xffedce, 2.65)
  sun.position.copy(center).addScaledVector(new THREE.Vector3(-2, 3, 2.5), radius)
  sun.target.position.copy(center)
  sun.castShadow = true
  Object.assign(sun.shadow.camera, {
    left: -radius,
    right: radius,
    top: radius,
    bottom: -radius,
    near: radius,
    far: radius * 9,
  })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.normalBias = radius * 0.0018
  sun.shadow.bias = -0.0001
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xf6fbff, 0xe2cbb9, 1.73))
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(8 * radius, 8 * radius),
    new THREE.ShadowMaterial({ opacity: 0.17 }),
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.copy(center)
  floor.position.y = box.min.y - radius * 0.001
  floor.receiveShadow = true
  scene.add(floor)
  view.watchCasters(root)
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = false
  controls.maxPolarAngle = Math.PI * 0.49
  controls.minDistance = radius * 0.45
  controls.maxDistance = radius * 9
  controls.addEventListener('change', view.request)
  function frame(angle = 0.58, elevation = 0.29) {
    // Fit the real silhouette, including cantilevers, at any aspect ratio.
    const ray = new THREE.Vector3().setFromSphericalCoords(
      1,
      Math.PI / 2 - elevation,
      angle + THREE.MathUtils.degToRad(config.angle),
    )
    const right = new THREE.Vector3().crossVectors(camera.up, ray).normalize()
    const up = new THREE.Vector3().crossVectors(ray, right)
    const tan = Math.tan((camera.fov * Math.PI) / 360)
    let distance = radius * 0.45
    const v = new THREE.Vector3()
    root.traverseVisible((o) => {
      if (!(o instanceof THREE.Mesh)) return
      const pos = o.geometry.getAttribute('position')
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).sub(center)
        const projected = Math.max(Math.abs(v.dot(right)) / camera.aspect, Math.abs(v.dot(up)))
        distance = Math.max(distance, v.dot(ray) + (projected * 1.19) / tan)
      }
    })
    controls.target.copy(center)
    camera.position.copy(center).addScaledVector(ray, distance)
    controls.update()
    view.request()
  }
  function resize() {
    view.resize()
    frame()
  }
  const listener = new ResizeObserver(resize)
  listener.observe(canvas)
  const presets: Record<string, number[]> = {
    home: [0.58, 0.29],
    front: [0, 0.035],
    side: [Math.PI / 2, 0.07],
    back: [Math.PI, 0.1],
    top: [0, Math.PI / 2 - 0.005],
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    button.onclick = () => {
      const which = button.dataset.view!
      if (which === 'in' || which === 'out') {
        camera.position
          .sub(controls.target)
          .multiplyScalar(which === 'in' ? 0.8 : 1.25)
          .add(controls.target)
        controls.update()
      } else frame(...presets[which])
    }
  }
  const stop = finishes.watch(() => {
    const state = finishes.diagnostics()
    status.textContent =
      state.phase === 'error' ? String(state.error) : state.phase === 'loading' ? '正在生成材质…' : ''
    document.body.dataset.material = state.phase
  })
  if (new URLSearchParams(location.search).has('diagnostics'))
    Object.defineProperty(window, '__assemblyView', {
      get: () => ({
        metrics: view.metrics(),
        identity: data.id,
        position: camera.position.toArray(),
        asset: instance.call('diagnostics', (w) => w.diagnostics?.()),
      }),
    })
  resize()
  view.shadow()
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return
    listener.disconnect()
    stop()
    controls.dispose()
    instance.dispose()
    plugins.dispose()
    sun.shadow.dispose()
    floor.geometry.dispose()
    floor.material.dispose()
    view.dispose()
  })
}
try {
  open()
} catch (error) {
  status.textContent = error instanceof Error ? error.message : '模型未能打开'
}
