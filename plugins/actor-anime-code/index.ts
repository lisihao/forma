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
import { isKettleGrip, kettleFacing } from './kettle'
import { activePerformance } from '../../src/plugins/actor-pose'
import { gripStep, validGrip } from '../../src/plugins/arm-ik'
import manifest from './plugin.json'

export function dress(root: THREE.Group, appearance?: ActorAppearance, atBoard?: () => boolean) {
  let style = palette(appearance)
  const rig = tailor(style.outfit)
  const rightShoulder = new THREE.Vector3(...rig.arms.find((arm) => arm.side === -1)!.shoulder.at)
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
  const flow = choreography(rig, paint, root, atBoard)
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
    // Placement must not depend on the shoulder left by the previous
    // frame's gaze and lean. The arm solver still starts at the posed joint.
    standingShoulder: () => mesh.localToWorld(rightShoulder.clone()),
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
  const base = new THREE.Vector3()
  let baseYaw = 0
  let board = false
  let lastStep: THREE.Vector3 | undefined
  let lastStepTime = 0
  return {
    update(view) {
      const { x, z, yaw } = view.guide.pose
      base.set(x, 0, z)
      ctx.root.position.copy(base)
      baseYaw = Math.PI - yaw
      ctx.root.rotation.y = baseYaw
      board = !!view.spec.board
      const look = view.spec.character.appearance
      if (!body || palette(look).outfit !== body.style().outfit) {
        const next = dress(ctx.root, look, () => board)
        body?.dispose()
        body = next
        body.perform(active)
        body.pose(performance.now() / 1000)
        ctx.request({ shadow: true })
      } else body.paint(look)
    },
    canManipulate: () => !!body,
    head: () => body?.eyePosition(),
    pick(ray) {
      if (!body) return false
      body.mesh.computeBoundingSphere()
      return ray.intersectObject(body.mesh, false).length > 0
    },
    perform(cue) {
      active = cue
      if (!cue) {
        ctx.root.position.copy(base)
        ctx.root.rotation.y = baseYaw
        lastStep = undefined
      }
      body?.perform(cue)
    },
    speak(seconds) {
      active = { id: 'voice', intent: 'speak', mood: 'happy', startedAt: seconds, durationMs: 1580 }
      body?.perform(active)
      ctx.request({ animate: 1.6 })
    },
    tick(seconds) {
      ctx.root.position.copy(base)
      ctx.root.rotation.y = baseYaw
      const sample = activePerformance(active, seconds)?.grip?.()
      const grip = validGrip(sample) ? sample : undefined
      if (grip?.stance) {
        const localTarget = ctx.root.parent
          ? ctx.root.parent.worldToLocal(grip.position.clone())
          : grip.position.clone()
        // Face a hinged panel as it swings. Turning only towards the handle
        // from the initial standing position pushes the free arm into it.
        const direction = localTarget.sub(base)
        if (grip.stance === 'front' && grip.anchorId === 'door') {
          direction.copy(grip.normal).negate()
          if (ctx.root.parent)
            direction.applyQuaternion(
              ctx.root.parent.getWorldQuaternion(new THREE.Quaternion()).invert(),
            )
        }
        const turn =
          (isKettleGrip(grip) ? kettleFacing(grip) : Math.atan2(direction.x, direction.z)) - baseYaw
        ctx.root.rotation.y =
          baseYaw +
          Math.atan2(Math.sin(turn), Math.cos(turn)) * THREE.MathUtils.clamp(grip.weight, 0, 1)
      }
      if (grip && body) {
        const worldBase = ctx.root.getWorldPosition(new THREE.Vector3())
        // Use a stable station for gaze and stride, independent of the last
        // posed shoulder. holdKettle refines it against the current two links.
        const offset = isKettleGrip(grip)
          ? grip.position
              .clone()
              .sub(worldBase)
              .setY(0)
              .add(new THREE.Vector3(-0.08, 0, -0.5))
              .multiplyScalar(THREE.MathUtils.clamp(grip.weight, 0, 1))
          : gripStep(worldBase, body.standingShoulder(), grip)
        const localEnd = ctx.root.parent
          ? ctx.root.parent.worldToLocal(worldBase.add(offset))
          : worldBase.add(offset)
        ctx.root.position.copy(localEnd)
      }
      const location = ctx.root.getWorldPosition(new THREE.Vector3())
      const dt = seconds - lastStepTime
      const stride =
        lastStep && dt > 0 && dt < 0.2 ? Math.min(1, location.distanceTo(lastStep) / dt / 0.5) : 0
      lastStep = location
      lastStepTime = seconds
      body?.pose(seconds, stride)
    },
    diagnostics() {
      if (!body) return { ready: false }
      const { mesh } = body
      return {
        ready: true,
        root: ctx.root.getWorldPosition(new THREE.Vector3()).toArray(),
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
