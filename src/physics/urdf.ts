import { parseScene } from './schema'
import type { PhysicsObject, PhysicsScene, Vec3 } from './types'
import { assetUri } from '../assets-hub/uri'

// URDF uses a tree of rigid links. Input geometry is an approximation: boxes,
// not the original meshes. Gravity, restitution, slots and initial joint state
// have no portable URDF representation and must be supplied by the consumer.
// The world joint rotates the Y-up source frame into ROS's Z-up frame.
const zero: Vec3 = [0, 0, 0]
const escapeXml = (value: string): string => {
  if (
    typeof value !== 'string' ||
    /[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(value)
  ) {
    throw new Error('Invalid XML string')
  }
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}
const num = (n: number): string => {
  if (!Number.isFinite(n)) throw new Error('Non-finite URDF number')
  return String(Object.is(n, -0) ? 0 : n)
}
const vec = (v: readonly number[]): string => v.map(num).join(' ')
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

// Convert source intrinsic XYZ Euler angles (Rx Ry Rz) to URDF fixed-axis
// roll/pitch/yaw (Rz Ry Rx). Also return |R| for a conservative inertia box.
function rotation(e: Vec3): { rpy: Vec3; absolute: number[][] } {
  const [x, y, z] = e
  const [a, b, c, d, f, g] = [
    Math.cos(x),
    Math.sin(x),
    Math.cos(y),
    Math.sin(y),
    Math.cos(z),
    Math.sin(z),
  ]
  const m = [
    [c * f, -c * g, d],
    [a * g + b * d * f, a * f - b * d * g, -b * c],
    [b * g - a * d * f, b * f + a * d * g, a * c],
  ]
  const pitch = Math.asin(Math.max(-1, Math.min(1, -m[2][0])))
  const rpy: Vec3 =
    Math.abs(Math.cos(pitch)) > 1e-10
      ? [Math.atan2(m[2][1], m[2][2]), pitch, Math.atan2(m[1][0], m[0][0])]
      : [0, pitch, Math.atan2(-m[0][1], m[1][1])]
  return { rpy, absolute: m.map((row) => row.map(Math.abs)) }
}

type Box = { center: Vec3; size: Vec3; rotation?: Vec3 }
function link(name: string, boxes: Box[], mass: number): string {
  // Approximate all boxes by their enclosing axis-aligned box and distribute
  // object mass equally among its links. Empty links use a small proxy cube.
  let center: Vec3 = zero
  let size: Vec3 = [0.01, 0.01, 0.01]
  if (boxes.length) {
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity]
    for (const box of boxes) {
      const matrix = rotation(box.rotation ?? zero).absolute
      for (let i = 0; i < 3; i++) {
        const half = matrix[i].reduce((sum, n, j) => sum + (n * box.size[j]) / 2, 0)
        min[i] = Math.min(min[i], box.center[i] - half)
        max[i] = Math.max(max[i], box.center[i] + half)
      }
    }
    center = min.map((v, i) => (v + max[i]) / 2) as Vec3
    size = min.map((v, i) => max[i] - v) as Vec3
  }
  const [x, y, z] = size
  const moments = [
    (mass * (y * y + z * z)) / 12,
    (mass * (x * x + z * z)) / 12,
    (mass * (x * x + y * y)) / 12,
  ]
  if (!(mass > 0) || moments.some((n) => !(n > 0) || !Number.isFinite(n)))
    throw new Error('Invalid URDF mass or inertia')
  const geometry = boxes
    .map((box) => {
      const origin = `<origin xyz="${vec(box.center)}" rpy="${vec(rotation(box.rotation ?? zero).rpy)}"/>`
      const shape = `<geometry><box size="${vec(box.size)}"/></geometry>`
      return `<visual>${origin}${shape}</visual><collision>${origin}${shape}</collision>`
    })
    .join('')
  return `<link name="${escapeXml(name)}"><inertial><origin xyz="${vec(center)}" rpy="0 0 0"/><mass value="${num(mass)}"/><inertia ixx="${num(moments[0])}" ixy="0" ixz="0" iyy="${num(moments[1])}" iyz="0" izz="${num(moments[2])}"/></inertial>${geometry}</link>`
}

function exportScene(input: PhysicsScene, name: string): string {
  const scene = parseScene(input)
  const lines = [
    `<?xml version="1.0"?>`,
    `<robot name="${escapeXml(name)}">`,
    link('world', [], 0.001),
    link('source_frame', [], 0.001),
    `<joint name="world_to_source" type="fixed"><parent link="world"/><child link="source_frame"/><origin xyz="0 0 0" rpy="${num(Math.PI / 2)} 0 0"/></joint>`,
  ]
  scene.objects.forEach((object, objectIndex) => {
    const prefix = `object_${objectIndex}_${object.id}`
    const base = `${prefix}_base`
    const joints = object.articulation?.joints ?? []
    const colliders = object.articulation?.colliders ?? []
    const owners = new Map<string, number>()
    joints.forEach((joint, i) => {
      for (const part of [joint.part, ...(joint.parts ?? [])]) {
        if (owners.has(part)) throw new Error(`Part belongs to multiple joints: ${part}`)
        owners.set(part, i)
      }
    })
    const pivot = joints.map((joint) => joint.pivot ?? zero)
    const groups: Box[][] = Array.from({ length: joints.length + 1 }, () => [])
    for (const collider of colliders) {
      const owner = owners.get(collider.part)
      groups[owner === undefined ? 0 : owner + 1].push({
        center: subtract(collider.center, owner === undefined ? zero : pivot[owner]),
        size: collider.size,
        rotation: collider.rotation,
      })
    }
    if (!colliders.length && object.size)
      groups[0].push({ center: [0, object.size[1] / 2, 0], size: object.size })
    const mass = (object.articulation?.dynamics?.mass ?? 1) / groups.length
    lines.push(link(base, groups[0], mass))
    lines.push(
      `<joint name="${escapeXml(`${prefix}_placement`)}" type="fixed"><parent link="source_frame"/><child link="${escapeXml(base)}"/><origin xyz="${vec(object.position)}" rpy="0 0 0"/></joint>`,
    )
    joints.forEach((joint, i) => {
      const child = `${prefix}_joint_${i}_${joint.id}`
      const norm = Math.hypot(...joint.axis)
      if (!(norm > 0) || !Number.isFinite(norm)) throw new Error('Invalid joint axis')
      const axis = joint.axis.map((n) => n / norm)
      const scale = joint.type === 'revolute' ? Math.PI / 180 : 1
      const damping = object.articulation?.dynamics?.damping ?? 0
      const friction = object.articulation?.dynamics?.friction ?? 0
      lines.push(link(child, groups[i + 1], mass))
      // URDF requires effort and velocity limits; finite conservative placeholders
      // cannot be inferred from this scene, so consumers must configure them.
      lines.push(
        `<joint name="${escapeXml(`${prefix}_motion_${i}_${joint.id}`)}" type="${joint.type}"><parent link="${escapeXml(base)}"/><child link="${escapeXml(child)}"/><origin xyz="${vec(pivot[i])}" rpy="0 0 0"/><axis xyz="${vec(axis)}"/><limit lower="${num(joint.range[0] * scale)}" upper="${num(joint.range[1] * scale)}" effort="1" velocity="1"/><dynamics damping="${num(damping)}" friction="${num(friction)}"/></joint>`,
      )
    })
  })
  lines.push('</robot>')
  return lines.join('\n')
}

/** Accept a resolved physics object or an S8 catalog entry without fetching its mesh. */
export function exportAssetToURDF(
  asset: PhysicsObject | ({ uri: string } & Pick<PhysicsObject, 'size' | 'articulation'>),
): string {
  if ('uri' in asset) {
    const name = assetUri.parse(asset.uri).split('/')[3].split('@')[0]
    const object: PhysicsObject = {
      id: 'asset',
      position: zero,
      size: asset.size,
      articulation: asset.articulation,
    }
    return exportScene({ objects: [object] }, name)
  }
  return exportScene({ objects: [asset] }, asset.id)
}

export function exportWorldToURDF(scene: PhysicsScene, name = 'world'): string {
  return exportScene(scene, name)
}
