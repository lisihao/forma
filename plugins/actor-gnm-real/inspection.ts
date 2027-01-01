import {
  Vector3 as V,
  Quaternion,
  MathUtils,
  type SkinnedMesh,
  type BufferAttribute,
  type Object3D,
} from 'three'
import { viewsForReview } from './finish'
import type { ActorContext } from '../../src/plugins/types'

// Change only the observation frustum. The actor continues to own its original
// clock, eye target, expression vertices and solved clothing during inspection.
export function inspection(
  mesh: SkinnedMesh,
  hair: Object3D,
  ctx: ActorContext,
  fitting = () => false,
) {
  const bones = mesh.skeleton.bones
  const point = (i: number) => bones[i].getWorldPosition(new V())
  let view = '',
    clock = 0,
    aim = new V(),
    frame = 0
  function choose(id: string | undefined, time: number, target: V) {
    if (!id) {
      view = ''
      return
    }
    const shot = viewsForReview.find((s) => s.id === id)
    if (!shot) return
    if (!view) {
      clock = time
      aim.copy(target)
    }
    view = id
    const hand = (w: number) => point(w).lerp(point(w + 9), 0.72)
    const head = bones[5],
      at = new V()
    let angle = shot.azDeg,
      height = 0.103,
      ref = 3
    if (id === 'lip') {
      at.copy(head.localToWorld(new V(0, 0, 0.1)))
      ref = 5
    } else if (id === 'neckline' || id === 'dorsal') {
      at.copy(
        bones[4].localToWorld(
          new V(0, id === 'dorsal' ? -0.073 : -0.048, id === 'dorsal' ? -0.048 : 0.049),
        ),
      )
      height = id === 'dorsal' ? 0.407 : 0.34
      if (id === 'neckline' && fitting()) {
        at.y += 0.052
        height = 0.448
      }
    } else if (id === 'hands') {
      const right = hand(11),
        left = hand(35)
      at.copy(right)
      if (right.distanceTo(left) < 0.32) at.lerp(left, 0.5)
      height = 0.247
    } else {
      ref = point(58).y <= point(62).y + 0.001 ? 58 : 62
      // A crossed leg can cover the outer ray. Look from the inside
      // diagonal with the same 45° obliquity when the other foot is raised.
      const crossed = Math.abs(point(58).y - point(62).y) > 0.1
      angle *= (ref === 58 ? -1 : 1) * (crossed ? -1 : 1)
      height = 0.269
      at.copy(point(ref))
    }
    const q = bones[ref].getWorldQuaternion(new Quaternion())
    const forward = new V(0, 0, 1).applyQuaternion(q)
    const yaw = Math.atan2(forward.x, forward.z)
    if (id === 'oblique') at.add(new V(Math.sin(yaw) * 0.077, -0.073, Math.cos(yaw) * 0.077))
    const distance =
      height /
      (2 * Math.tan(MathUtils.degToRad(shot.vfovDeg * 0.5))) /
      Math.min(1, ctx.camera.aspect / 0.94)
    const eye = new V()
      .setFromSphericalCoords(
        distance,
        Math.PI / 2 - MathUtils.degToRad(shot.elDeg),
        yaw + MathUtils.degToRad(angle),
      )
      .add(at)
    return { at, eye, fov: shot.vfovDeg }
  }
  mesh.onAfterRender = (renderer, _, camera) => {
    if (view && camera === ctx.camera) frame = renderer.info.render.frame
  }
  return {
    choose,
    active: () => !!view,
    diagnostics: () => {
      if (!view) return
      // The audit hashes these measured transforms independently of the camera.
      const matrix = (o: Object3D) => o.matrixWorld.toArray()
      return {
        view,
        frame,
        clock,
        aim: aim.toArray(),
        bones: bones.map(matrix),
        hair: matrix(hair),
        vertexRevision: (mesh.geometry.getAttribute('position') as BufferAttribute).version,
        camera: matrix(ctx.camera),
        projection: ctx.camera.projectionMatrix.toArray(),
        exposure: ctx.renderer?.toneMappingExposure,
        light: ctx.lighting?.().irradiance,
      }
    },
  }
}
