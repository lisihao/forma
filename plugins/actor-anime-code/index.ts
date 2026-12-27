import * as THREE from 'three'
import type {
  ActorContext,
  ActorInstance,
  ActorPerformance,
  FormaPlugin,
} from '../../src/plugins/types'
import type { ActorAppearance } from '../../src/composer/appearance'
import { palette } from './palette'
import { brushes } from './silk'
import { tailor } from './tailor'
import { choreography } from './motion'
import manifest from './plugin.json'

export function dress(root: THREE.Group, appearance?: ActorAppearance) {
  let style = palette(appearance)
  const rig = tailor(style.outfit)
  const paint = brushes()
  paint.paint(style)
  const skeleton = new THREE.Skeleton(rig.g.joints.map((j) => j.bone))
  const geometry = rig.g.finish()
  const mesh = new THREE.SkinnedMesh(geometry, paint.materials)
  mesh.name = 'Linlan'
  mesh.add(rig.hip.bone)
  mesh.bind(skeleton)
  mesh.scale.setScalar(0.01)
  // The small skinned figure can move beyond its rest-pose bounding sphere.
  mesh.frustumCulled = false
  mesh.castShadow = true
  root.add(mesh)
  const flow = choreography(rig, paint, root)
  const size = new THREE.Vector2(),
    eye = new THREE.Vector3()
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getDrawingBufferSize(size)
    paint.uniforms.painted.value = renderer.getRenderTarget()?.texture.userData.formaPainted === true
    const pixels = THREE.MathUtils.clamp(size.y * 0.00177, 0.95, 2.53)
    paint.uniforms.pixels.value.set(pixels / size.x, pixels / size.y)
    const view = rig.head.bone.worldToLocal(camera.getWorldPosition(eye)).normalize()
    paint.uniforms.cameraGlint.value.set(view.x * 0.217, view.y * 0.21)
    paint.uniforms.profile.value = THREE.MathUtils.smoothstep(Math.abs(view.x), 0.84, 0.998)
  }
  return {
    style: () => style,
    paint(next: ActorAppearance | undefined) {
      style = palette(next)
      paint.paint(style)
    },
    mesh,
    ...flow,
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      skeleton.dispose()
      paint.dispose()
    },
  }
}
function mount(ctx: ActorContext): ActorInstance {
  let body: ReturnType<typeof dress> | undefined
  let active: ActorPerformance | null = null
  return {
    update(view) {
      const { x, z, yaw } = view.guide.pose
      ctx.root.position.set(x, 0, z)
      ctx.root.rotation.y = Math.PI - yaw
      const look = view.spec.character.appearance
      if (!body || palette(look).outfit !== body.style().outfit) {
        const next = dress(ctx.root, look)
        body?.dispose()
        body = next
        body.perform(active)
        body.pose(performance.now() / 1000)
        ctx.request({ shadow: true })
      } else body.paint(look)
    },
    head: () => body?.eyePosition(),
    pick(ray) {
      if (!body) return false
      body.mesh.computeBoundingSphere()
      return ray.intersectObject(body.mesh, false).length > 0
    },
    perform(cue) {
      active = cue
      body?.perform(cue)
    },
    speak(seconds) {
      active = { id: 'voice', intent: 'speak', mood: 'happy', startedAt: seconds, durationMs: 1580 }
      body?.perform(active)
      ctx.request({ animate: 1.6 })
    },
    tick(seconds) {
      body?.pose(seconds)
    },
    diagnostics() {
      if (!body) return { ready: false }
      const { mesh } = body
      return {
        ready: true,
        ...body.style(),
        triangles: mesh.geometry.index!.count / 3,
        submitted: mesh.geometry.groups.reduce((n, g) => n + g.count / 3, 0),
        bones: mesh.skeleton.bones.length,
        ...body.diagnostics(),
      }
    },
    dispose() {
      active = null
      body?.dispose()
      body = undefined
    },
  }
}
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const lease = host.actors.register({ id: 'anime-code', title: '林岚 · 赛璐璐 3D', mount })
    return () => lease.dispose()
  },
}
export default plugin
