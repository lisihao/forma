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
  // A switch or knob should not acquire the same darkening radius as a wall.
  const wide = Math.min(reach, Math.max(...piece.size) * 0.24)
  const epsilon = Math.min(0.004, wide * 0.022)
  const bounds = geometry.boundingBox?.clone().expandByScalar(wide)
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
      probe.copy(point).addScaledVector(normal, epsilon)
      for (const candidate of nearby) {
        candidate.box.getCenter(center)
        // Only surfaces in front of the receiver may occlude it.
        if (center.sub(point).dot(normal) <= epsilon) continue
        candidate.box.clampPoint(probe, closest)
        const distance = closest.distanceTo(probe)
        if (distance < wide) {
          const near = Math.max(0, 1 - distance / (wide * 0.19))
          occlusion = Math.max(occlusion, 0.17 * (1 - distance / wide) ** 2 + 0.22 * near * near)
        }
      }
    }
    const value = 1 - occlusion
    colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = value
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
}

// Approximate the sky solid angle cut off by large horizontal spans. This is
// evaluated only when the spans change. The far field is shared across steps,
// so a new roof shades an existing wall independently of declaration order.
export function overheadSpans(pieces: AssemblyPiece[]) {
  return pieces
    .filter(
      (p) =>
        p.size[0] * p.size[2] >= 1.2 &&
        (p.shape === 'pyramid' ||
          (p.shape === 'box' && p.size[1] < Math.min(p.size[0], p.size[2]) * 0.4)) &&
        !['glass', 'glow', 'water'].includes(p.finish) &&
        !p.rotate[0] &&
        !p.rotate[2],
    )
    .sort((a, b) => b.size[0] * b.size[2] - a.size[0] * a.size[2])
    .slice(0, 12)
    .map((p) => ({
      p,
      cos: Math.cos((p.rotate[1] * Math.PI) / 180),
      sin: Math.sin((p.rotate[1] * Math.PI) / 180),
    }))
}

export function shadeOverhang(
  geometry: THREE.BufferGeometry,
  piece: AssemblyPiece,
  spans: ReturnType<typeof overheadSpans>,
) {
  if (!spans.length || ['glass', 'glow', 'water'].includes(piece.finish)) return
  const xyz = geometry.getAttribute('position'),
    n = geometry.getAttribute('normal'),
    rgb = geometry.getAttribute('color')
  for (let i = 0; i < xyz.count; i++) {
    let cover = 0
    for (const { p, cos, sin } of spans) {
      if (piece === p) continue
      const dy = p.at[1] - p.size[1] * 0.5 - xyz.getY(i)
      const span = Math.min(p.size[0], p.size[2])
      if (dy < -0.005 || dy > span) continue
      const x = xyz.getX(i) + n.getX(i) * 0.15 - p.at[0],
        z = xyz.getZ(i) + n.getZ(i) * 0.15 - p.at[2]
      const edge = Math.min(
        p.size[0] * 0.5 - Math.abs(x * cos - z * sin),
        p.size[2] * 0.5 - Math.abs(z * cos + x * sin),
      )
      const width = 0.18 + dy * 0.4
      const strength = THREE.MathUtils.smoothstep(edge, -width, width * 1.7)
      cover = Math.max(cover, strength * (1 - (0.84 * dy) / span))
    }
    const shade = cover * (0.73 - 0.12 * n.getY(i))
    rgb.setXYZ(
      i,
      rgb.getX(i) * (1 - shade),
      rgb.getY(i) * (1 - 0.978 * shade),
      rgb.getZ(i) * (1 - 0.934 * shade),
    )
  }
}
