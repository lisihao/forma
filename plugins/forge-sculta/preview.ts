import * as THREE from 'three'
import { captureRenderer } from '../../src/spatial/renderer-lifetime'
import type { Review } from './artifact'
import { buildObject, objectPose } from './finish'

// One on-demand canvas for the editor. The preview has no dispatch or commit
// handle. Clicks and sample facts are local until the user accepts the work.
export function createPreview(button: HTMLButtonElement, signal: AbortSignal) {
  const canvas = button.querySelector('canvas')!
  const caption = button.querySelector('span')!
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-0.74, 0.74, 0.37, -0.37, 0.01, 8)
  camera.position.set(0, 0.48, 2.5)
  camera.lookAt(0, 0, 0)
  const key = new THREE.DirectionalLight(0xfff7e7, 2.5)
  key.position.set(-3, 4, 5)
  const edge = new THREE.DirectionalLight(0xe1efff, 2.2)
  edge.position.set(2, 2, -3)
  scene.add(key, edge, new THREE.HemisphereLight(0xfffefc, 0xc9bca1, 2))
  let renderer: THREE.WebGLRenderer | undefined
  let ownedRenderer: ReturnType<typeof captureRenderer> | undefined
  let frame = 0
  let current: Review | undefined
  const items: { view: Review; object: ReturnType<typeof buildObject>; y: number }[] = []
  let turn = 0,
    active = true
  function request() {
    if (frame || signal.aborted) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (current && !signal.aborted) renderer?.render(scene, camera)
    })
  }
  function pose() {
    if (!current?.app) return
    for (const { view, object, y } of items) {
      const { lift, yaw, tilt, glow } = objectPose(view.app, view === current ? turn : 0, active)
      object.group.position.y = y + lift
      object.group.rotation.set(0, yaw + 0.38, tilt, 'YXZ')
      object.setGlow(glow)
    }
    button.dataset.turn = String(turn)
    button.dataset.active = String(active)
    const action = { turn: '旋转', tilt: '倾斜', lift: '升降', glow: '开关灯' }[current.app.click]
    caption.textContent =
      (items.length === 2 ? '左为上版，右为本次。' : '') +
      (active ? '模拟触发' : '模拟未触发') +
      '，点图试' +
      action
    request()
  }
  button.onclick = () => {
    turn = (turn + 1) % 8
    pose()
  }
  function clear() {
    for (const { object } of items) {
      object.group.removeFromParent()
      object.dispose()
    }
    items.length = 0
    current = undefined
  }
  return {
    show(review?: Review, previous?: Review) {
      if (review === current) return
      clear()
      button.hidden = !review?.app
      if (!review?.app) return
      if (!renderer) {
        const context = canvas.getContext('webgl2', { antialias: true, alpha: true })
        if (!context) {
          button.hidden = true
          return
        }
        ownedRenderer = captureRenderer(
          canvas,
          () => new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true }),
          { antialias: true, alpha: true },
        )
        renderer = ownedRenderer.renderer
        renderer.setSize(960, 480, false)
      }
      current = review
      active = true
      turn = 0
      const views = previous ? [previous, review] : [review]
      for (const [i, view] of views.entries()) {
        const item = buildObject({ signal, request }, view.asset, view.app?.materials)
        const mid = new THREE.Box3().setFromObject(item.group).getCenter(new THREE.Vector3())
        items.push({ view, object: item, y: -mid.y - 0.05 })
        item.group.position.set((previous ? (i ? 0.36 : -0.36) : 0) - mid.x, 0, -mid.z)
        scene.add(item.group)
      }
      pose()
    },
    trigger(value: boolean) {
      active = value
      turn = 0
      pose()
    },
    dispose() {
      clear()
      cancelAnimationFrame(frame)
      ownedRenderer?.release()
    },
  }
}
