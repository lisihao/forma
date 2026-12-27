import * as THREE from 'three'
import type { PhysicsObject, PhysicsObservation } from '../../src/physics/types'

/** The part transform and the inspection offset are independent contributions. */
export function createArticulation(group: THREE.Group) {
  const meshes = group.children.filter(
    (child): child is THREE.Mesh => child instanceof THREE.Mesh && !!child.userData.partName,
  )
  const bases = meshes.map((mesh) => ({
    mesh,
    position: mesh.position.clone(),
    quaternion: mesh.quaternion.clone(),
  }))
  const axis = new THREE.Vector3()
  const pivot = new THREE.Vector3()
  const rotation = new THREE.Quaternion()
  const position = new THREE.Vector3()
  return (object: PhysicsObject, observation: PhysicsObservation) => {
    for (const base of bases) {
      const { mesh } = base
      position.copy(base.position)
      mesh.quaternion.copy(base.quaternion)
      const joint = object.articulation?.joints.find(
        (j) => j.part === mesh.userData.partName || j.parts?.includes(mesh.userData.partName),
      )
      if (joint) {
        const observed = observation.joints[`${object.id}_${joint.id}`]
        const value = Number.isFinite(observed) ? observed : joint.initial
        axis.fromArray(joint.axis)
        if (axis.lengthSq() > 0 && Number.isFinite(value)) {
          axis.normalize()
          if (joint.type === 'revolute' && joint.pivot) {
            pivot.fromArray(joint.pivot)
            rotation.setFromAxisAngle(axis, (value * Math.PI) / 180)
            position.sub(pivot).applyQuaternion(rotation).add(pivot)
            mesh.quaternion.premultiply(rotation)
          } else if (joint.type === 'prismatic') position.addScaledVector(axis, value)
        }
      }
      const pose =
        (mesh.userData.articulationPosition as THREE.Vector3 | undefined) ?? new THREE.Vector3()
      mesh.userData.articulationPosition = pose.copy(position)
      mesh.position.copy(pose)
      const offset = mesh.userData.explosionOffset as THREE.Vector3 | undefined
      if (offset) mesh.position.add(offset)
    }
  }
}
