import * as THREE from 'three'
import { assemblySchema } from '../composer/assembly'
import { plugins } from '../plugins/runtime'
import type { WidgetState } from '../plugins/types'
import { referenceDetails } from './reference-detail'
import type { SurfaceFactory } from './task-motion'

// A portable drafting surface in local metres. Only the S0 shell is supplied
// to the widget registry. The selected image stays in an ephemeral host texture.
const pitch = -23
const height = 0.162
const angle = THREE.MathUtils.degToRad(pitch)
function displayBody() {
  const graphite = { finish: 'matte', tint: '#262c30' }
  const alloy = { finish: 'metal', tint: '#9e927e' }
  return assemblySchema.parse({
    scale: 1,
    design: {
      parameters: [],
      steps: [
        {
          id: 'station',
          title: '绘图屏支架',
          pieces: [
            { ...alloy, size: [0.52, 0.018, 0.3], radius: 0.008, at: [0, 0.009, 0] },
            { ...graphite, size: [0.22, height - 0.026, 0.084], at: [0, height / 2, 0] },
            {
              ...alloy,
              size: [0.634, 0.032, 0.417],
              at: [0, height, 0],
              rotate: [pitch, 0, 0],
              radius: 0.013,
            },
            {
              ...graphite,
              size: [0.628, 0.02, 0.411],
              at: [0, height + 0.013 * Math.cos(angle), 0.013 * Math.sin(angle)],
              rotate: [pitch, 0, 0],
              radius: 0.009,
            },
          ],
        },
      ],
    },
  })
}

/** The operator approaches the nearer long edge of the live table. Only a
 * real fingertip hit moves the lens over the selected local reference. */
export function referenceSurface(image: HTMLImageElement): SurfaceFactory {
  return (scene, table, from) => {
    const size = table.getSize(new THREE.Vector3())
    if (!image.naturalWidth || !image.naturalHeight || size.x < 1.45 || size.z < 0.68) return
    const center = table.getCenter(new THREE.Vector3())
    const facing = from.z <= center.z ? 0 : Math.PI
    const dir = Math.cos(facing)
    const frame = new THREE.Group()
    frame.position.set(
      center.x + (from.x <= center.x ? -1 : 1) * size.x * 0.275,
      table.max.y,
      center.z - dir * (size.z / 2 - 0.235),
    )
    frame.rotation.y = facing
    const root = new THREE.Group()
    frame.add(root)
    const shell = plugins.widgets.mount(
      'assembly',
      (extension, signal) =>
        extension.mount({
          root,
          desk: { x: 0, z: 0, top: 0 },
          signal,
          request: () => {},
          dispatch: () => false,
          id: 'work_surface',
          title: '绘图屏',
        }),
      () => root.removeFromParent(),
    )
    if (!shell?.active) return
    shell.call('update', (w) => w.update({ config: displayBody() } as WidgetState))
    if (!shell.active) return
    const canvas = document.createElement('canvas')
    canvas.width = 768
    canvas.height = 480
    const ctx = canvas.getContext('2d')!
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.6, 0.375),
      new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
    )
    screen.rotation.set(angle - Math.PI / 2, 0, Math.PI)
    screen.position.set(0, height + 0.024 * Math.cos(angle), 0.024 * Math.sin(angle))
    frame.add(screen)
    scene.add(frame)
    frame.updateWorldMatrix(true, true)
    const scale = Math.min(768 / image.naturalWidth, 480 / image.naturalHeight)
    const w = scale * image.naturalWidth,
      h = scale * image.naturalHeight
    const base = document.createElement('canvas')
    base.width = 768
    base.height = 480
    const plate = base.getContext('2d')!
    plate.fillStyle = '#192228'
    plate.fillRect(0, 0, 768, 480)
    plate.drawImage(image, (768 - w) / 2, (480 - h) / 2, w, h)
    ctx.drawImage(base, 0, 0)
    const [start, end] = referenceDetails(plate.getImageData(0, 0, 768, 480), w, h).map(({ x, y }) =>
      screen.localToWorld(new THREE.Vector3(x / 1280, y / 1280, 0)),
    )
    const target = screen.getWorldPosition(new THREE.Vector3())
    const standing = frame.localToWorld(new THREE.Vector3(0.072, 0, -0.435))
    standing.y = from.y
    return {
      target,
      standing,
      facing,
      scan: (t) => start.clone().lerp(end, t),
      sample(tip) {
        const p = screen.worldToLocal(tip.clone())
        if (Math.abs(p.x) > 0.3 || Math.abs(p.y) > 0.1875 || Math.abs(p.z) > 0.008) return
        const x = 384 + p.x * 1280,
          y = 240 - p.y * 1280
        const cx = THREE.MathUtils.clamp(x - 88, 89, 679),
          cy = THREE.MathUtils.clamp(y - 92, 89, 391)
        ctx.drawImage(base, 0, 0)
        ctx.save()
        ctx.beginPath()
        ctx.arc(cx, cy, 82, 0, Math.PI * 2)
        ctx.clip()
        ctx.drawImage(base, x - 42, y - 42, 84, 84, cx - 82, cy - 82, 164, 164)
        ctx.lineWidth = 9
        ctx.strokeStyle = '#f6d697'
        ctx.stroke()
        ctx.restore()
        texture.needsUpdate = true
      },
      dispose() {
        frame.removeFromParent()
        shell.dispose()
        screen.material.dispose()
        screen.geometry.dispose()
        texture.dispose()
        canvas.width = base.width = 0
      },
    }
  }
}
