import * as THREE from 'three'
import type { AssemblyPiece } from '../../src/composer/assembly'

// A bounded, static contact approximation in assembly metres. It shades the
// existing editable geometry; it is not a lightmap or a global illumination bake.
const reach = 0.38
const probe = new THREE.Vector3()
const closest = new THREE.Vector3()
const center = new THREE.Vector3()
const normal = new THREE.Vector3()
const point = new THREE.Vector3()

export type AmbientOccluder = { piece: AssemblyPiece; box: THREE.Box3 }
export function ambientOccluders(pieces: AssemblyPiece[]): AmbientOccluder[] {
  return pieces
    .filter((p) => p.finish !== 'glass' && p.finish !== 'water' && p.finish !== 'glow')
    .map((piece) => {
      const rotation = new THREE.Euler(
        ...(piece.rotate.map(THREE.MathUtils.degToRad) as [number, number, number]),
      )
      const transform = new THREE.Matrix4().compose(
        new THREE.Vector3(...piece.at),
        new THREE.Quaternion().setFromEuler(rotation),
        new THREE.Vector3(1, 1, 1),
      )
      const box = new THREE.Box3()
        .setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(...piece.size))
        .applyMatrix4(transform)
      return { piece, box }
    })
}

export function addContactAmbient(
  geometry: THREE.BufferGeometry,
  piece: AssemblyPiece,
  occluders: AmbientOccluder[],
) {
  const positions = geometry.getAttribute('position')
  const normals = geometry.getAttribute('normal')
  const colors = new Float32Array(positions.count * 3)
  const receives = piece.finish !== 'glass' && piece.finish !== 'water' && piece.finish !== 'glow'
  geometry.computeBoundingBox()
  const bounds = geometry.boundingBox?.clone().expandByScalar(reach)
  const nearby =
    receives && bounds
      ? occluders.filter(
          (candidate) => candidate.piece !== piece && bounds.intersectsBox(candidate.box),
        )
      : []
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i)
    normal.fromBufferAttribute(normals, i).normalize()
    let occlusion = 0
    if (receives) {
      probe.copy(point).addScaledVector(normal, 0.004)
      for (const candidate of nearby) {
        candidate.box.getCenter(center)
        // Only surfaces in front of the receiver may occlude it.
        if (center.sub(point).dot(normal) <= 0.006) continue
        candidate.box.clampPoint(probe, closest)
        const distance = closest.distanceTo(probe)
        if (distance < reach) occlusion = Math.max(occlusion, (1 - distance / reach) ** 2)
      }
    }
    const value = 1 - 0.22 * occlusion
    colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = value
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}
