import * as THREE from 'three'
import type { AssemblyPiece } from '../../src/composer/assembly'

/** A bounded directional daylight approximation evaluated against the actual
 * visible assembly. Glass transmits; opaque primitives cast a conservative
 * box shadow. Coordinates and direction are in assembly-local metres. */
type Blocker = { piece: AssemblyPiece; inverse: THREE.Matrix4; box: THREE.Box3 }
export function daylightBlockers(pieces: AssemblyPiece[]): Blocker[] {
  return pieces
    .filter((p) => !['glass', 'water', 'glow'].includes(p.finish))
    .map((piece) => {
      const [x, y, z] = piece.size
      const transform = new THREE.Matrix4().compose(
        new THREE.Vector3(...piece.at),
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(...(piece.rotate.map(THREE.MathUtils.degToRad) as [number, number, number])),
        ),
        new THREE.Vector3(1, 1, 1),
      )
      return {
        piece,
        inverse: transform.invert(),
        box: new THREE.Box3(
          new THREE.Vector3(-x / 2, -y / 2, -z / 2),
          new THREE.Vector3(x / 2, y / 2, z / 2),
        ),
      }
    })
}
export function daylightReceiver(piece: AssemblyPiece) {
  return (
    piece.shape === 'box' &&
    piece.finish !== 'glass' &&
    piece.size[0] >= 1 &&
    piece.size[2] >= 1 &&
    piece.size[1] <= 0.3 &&
    Math.abs(piece.rotate[0] % 180) < 0.01 &&
    Math.abs(piece.rotate[2] % 180) < 0.01
  )
}

/** Apply to an already contact-shaded mesh; do not add surfaces or draw calls. */
export function addApertureDaylight(
  geometry: THREE.BufferGeometry,
  piece: AssemblyPiece,
  blockers: Blocker[],
  sun: THREE.Vector3,
) {
  if (!daylightReceiver(piece)) return
  const position = geometry.getAttribute('position'),
    normal = geometry.getAttribute('normal'),
    color = geometry.getAttribute('color')
  if (!position || !normal || !color) return
  const ray = new THREE.Ray(),
    origin = new THREE.Vector3(),
    direction = sun.clone().normalize(),
    localDirection = new THREE.Vector3(),
    hit = new THREE.Vector3(),
    p = new THREE.Vector3(),
    n = new THREE.Vector3()
  for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i)
    if (n.y < 0.8) continue
    p.fromBufferAttribute(position, i)
    origin.copy(p).addScaledVector(n, 0.012)
    let blocked = false
    for (const obstacle of blockers) {
      if (obstacle.piece === piece) continue
      ray.origin.copy(origin).applyMatrix4(obstacle.inverse)
      localDirection.copy(direction).transformDirection(obstacle.inverse)
      ray.direction.copy(localDirection)
      if (ray.intersectBox(obstacle.box, hit) && hit.distanceTo(ray.origin) > 0.002) {
        blocked = true
        break
      }
    }
    if (blocked) {
      // Vertex colors encode indirect sky and diffuse bounce; the difference
      // is bounded so the rest of the host's own lighting remains in charge.
      color.setXYZ(i, color.getX(i) * 0.58, color.getY(i) * 0.58, color.getZ(i) * 0.58)
    }
  }
  color.needsUpdate = true
}
