import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three'
import type { ActorGrip } from '../src/plugins/types'
import { desk } from '../src/spatial/desk'
import { dye } from '../plugins/actor-anime-code/form'

export async function kettleTube() {
  const { gunzipSync } = await import('node:zlib')
  const { importGlb } = await import('../src/spatial/glb')
  const models: string[] = JSON.parse(readFileSync('public/habitat/tea-models.json', 'utf8'))
  const { response } = JSON.parse(gunzipSync(Buffer.from(models[0].slice(3), 'base64')).toString())
  const parts = (await importGlb(Buffer.from(response.glb, 'base64'), { identityMode: 'file-only' }))
    .parts
  const bounds = new THREE.Box3()
  for (const part of parts)
    for (const primitive of part.primitives)
      bounds.union(new THREE.Box3().setFromArray(primitive.positions))
  const scale = 0.5 / (bounds.max.x - bounds.min.x)
  const { positions } = parts.find((p) => p.name === 'handle')!.primitives[0]
  // At the outer Z meridian of each swept ring, X and Y are the coordinates
  // of its centre. Recover the actual bent tube instead of assuming a rod.
  const radius = new THREE.Box3().setFromArray(positions).max.z
  const axis: THREE.Vector3[] = []
  for (let i = 0; i < positions.length; i += 3) {
    if (positions[i + 2] !== radius) continue
    const center = new THREE.Vector3(positions[i], positions[i + 1], 0).multiplyScalar(scale)
    if (!axis.some((point) => point.equals(center))) axis.push(center)
  }
  assert.equal(axis.length, 10)
  const lines = axis.slice(1).map((end, i) => new THREE.Line3(axis[i], end))
  return { lines, radius: radius * scale }
}

// Closest points can lie inside a triangle even when every vertex clears the
// tube. Compare the swept centre line to both faces and edges of the skin.
function tubeSegment(line: THREE.Line3, radius: number) {
  const length2 = line.distanceSq()
  const ray = new THREE.Ray(line.start, line.delta(new THREE.Vector3()).normalize())
  const region = new THREE.Box3().setFromPoints([line.start, line.end]).expandByScalar(radius + 0.002)
  const hit = new THREE.Vector3()
  function edge(a: THREE.Vector3, b: THREE.Vector3) {
    const distance = ray.distanceSqToSegment(a, b, hit)
    // Beyond the segment, the endpoint-to-triangle distances cover the minimum.
    return hit.distanceToSquared(line.start) <= length2 ? distance : Infinity
  }
  return (face: THREE.Triangle, box: THREE.Box3) => {
    if (!box.intersectsBox(region)) return Infinity
    const { a, b, c } = face
    if (ray.intersectTriangle(a, b, c, false, hit) && hit.distanceToSquared(line.start) <= length2)
      return -radius
    const closest = Math.min(
      face.closestPointToPoint(line.start, hit).distanceToSquared(line.start),
      face.closestPointToPoint(line.end, hit).distanceToSquared(line.end),
      edge(a, b),
      edge(b, c),
      edge(c, a),
    )
    return Math.sqrt(Math.max(0, closest)) - radius
  }
}

const parts = new Map([
  ['RightWrist', 'palm'],
  ['RightHand', 'palm'],
  ['RightThumb', 'thumb'],
  ['RightThumbTip', 'thumb'],
  ['RightIndex', 'index'],
  ['RightIndexTip', 'index'],
  ['RightIndexDistal', 'index'],
  ['RightFingers', 'middle'],
  ['RightKnuckles', 'middle'],
  ['RightRing', 'ring'],
  ['RightRingTip', 'ring'],
  ['RightLittle', 'little'],
  ['RightLittleTip', 'little'],
])

export async function kettleContact(mesh: THREE.SkinnedMesh) {
  const { lines, radius } = await kettleTube()
  const gaps = lines.map((segment) => tubeSegment(segment, radius))
  const { skinIndex, position, ink } = mesh.geometry.attributes
  const cuff = mesh.skeleton.getBoneByName('RightCuff')!
  const band: number[] = [],
    wristRing: number[] = []
  const index = mesh.geometry.index!
  const labels = new Map<number, string>(),
    vertices = new Map<number, THREE.Vector3>()
  for (let i = 0; i < skinIndex.count; i++) {
    const joint = mesh.skeleton.bones[skinIndex.getX(i)]
    if (joint === cuff && ink.getX(i) === dye.cuff) band.push(i)
    if (joint.name === 'RightWrist' && ink.getX(i) === dye.skin && position.getY(i) > 85.7)
      wristRing.push(i)
    const group = parts.get(joint.name)
    if (!group) continue
    labels.set(i, group)
    vertices.set(i, new THREE.Vector3())
  }
  const faces: { group: string; face: THREE.Triangle }[] = []
  for (let i = 0; i < index.count; i += 3) {
    const group = labels.get(index.getX(i))
    if (!group) continue
    const a = vertices.get(index.getX(i))!,
      b = vertices.get(index.getX(i + 1))!,
      c = vertices.get(index.getX(i + 2))!
    assert.ok(a && b && c)
    faces.push({ group, face: new THREE.Triangle(a, b, c) })
  }
  assert.equal(new Set(faces.map((f) => f.group)).size, 6)
  // Rear edge of the board's 1.55 m desktop, with a 2 mm clearance.
  const top = new THREE.Box3(
    new THREE.Vector3(desk.x - 1.64, desk.top - 0.085, desk.z + 0.445 - 0.775),
    new THREE.Vector3(desk.x + 1.64, desk.top, desk.z + 0.445 + 0.775),
  ).expandByScalar(0.002)
  assert.ok(cuff && wristRing.length >= 12 && band.length >= 14)
  const bounds = new THREE.Box3()
  const sample = new THREE.Vector3()
  const toCuff = new THREE.Matrix4()
  const inSleeve = (i: number) => mesh.getVertexPosition(i, sample).applyMatrix4(toCuff)
  return (grip: ActorGrip, label: string) => {
    // In cuff-local centimetres, the full skin ring should extend at least
    // 1 cm past the opening, even during the largest bend.
    toCuff.copy(cuff.matrixWorld).invert().multiply(mesh.matrixWorld)
    bounds.makeEmpty()
    for (const id of band) bounds.expandByPoint(inSleeve(id))
    bounds.min.y += 1
    for (const id of wristRing)
      assert.ok(bounds.containsPoint(inSleeve(id)), label + ' sleeve separated from wrist')
    for (const [i, v] of vertices) mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld)
    for (const { face } of faces)
      if (top.intersectsTriangle(face)) assert.fail(label + ' hand crossed tabletop')
    const inverse = grip.rotation.clone().invert()
    for (const v of vertices.values()) v.sub(grip.objectCenter).applyQuaternion(inverse)
    const minimum = new Map<string, number>()
    for (const { face, group } of faces) {
      bounds.makeEmpty().expandByPoint(face.a).expandByPoint(face.b).expandByPoint(face.c)
      for (const distance of gaps) {
        const gap = distance(face, bounds)
        if (gap < (minimum.get(group) ?? Infinity)) minimum.set(group, gap)
      }
    }
    for (const [group, m] of minimum) {
      assert.ok(m >= 0, label + ' handle penetrated ' + group + ' by ' + -m * 1000 + ' mm')
      if (grip.phase === 'grasp') assert.ok(m < 0.0015, label + ' lost ' + group + ' contact')
    }
    if (grip.phase === 'grasp') assert.equal(minimum.size, 6, label + ' missed palm or a digit')
  }
}
