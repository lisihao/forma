import assert from 'node:assert/strict'
import * as THREE from 'three'
import type { ActorGrip, ActorInstance } from '../src/plugins/types'

const V = THREE.Vector3
const fingers = ['index', 'middle', 'ring', 'pinky', 'thumb']

// Independent metacarpal axis. Wrist-to-contact would measure whichever
// marker the solver chose, and missed a nearly right-angled wrist in a pour.
export function wristAngle(root: THREE.Object3D) {
  const at = (name: string) => root.getObjectByName(name)!.getWorldPosition(new V())
  const wrist = at('hand_r')
  const knuckles = at('index_01_r').add(at('middle_01_r')).add(at('ring_01_r')).divideScalar(3)
  return THREE.MathUtils.radToDeg(wrist.clone().sub(at('lowerarm_r')).angleTo(knuckles.sub(wrist)))
}
export function checkWrist(root: THREE.Object3D, actor: ActorInstance, grip: ActorGrip) {
  const actual = wristAngle(root)
  const { palm, wristAngleDeg } = (
    actor.diagnostics!() as { grip: { palm: number[]; wristAngleDeg: number } }
  ).grip
  assert.ok(
    Math.abs(actual - wristAngleDeg) < 1e-5 && actual <= 48.01,
    grip.anchorId + ' ' + grip.phase + ' wrist angle ' + actual,
  )
  if (grip.phase === 'grasp') {
    const drift = new V().fromArray(palm).distanceTo(grip.position)
    assert.ok(drift < 0.005, grip.anchorId + ' held drift ' + drift)
  }
  return actual
}

// Count an edge crossing the other surface in either direction. Adjacent
// triangles in the webbing of the glove are intentionally not separate digits.
function cross(a: THREE.Vector3[], b: THREE.Vector3[]) {
  const ray = new THREE.Ray(),
    hit = new V()
  for (let k = 0; k < 3; k++) {
    ray.origin.copy(a[k])
    ray.direction.subVectors(a[(k + 1) % 3], a[k])
    const length = ray.direction.length()
    if (!length) continue
    ray.direction.divideScalar(length)
    if (
      ray.intersectTriangle(b[0], b[1], b[2], false, hit) &&
      ray.origin.distanceTo(hit) <= length + 1e-9
    )
      return true
  }
  return false
}

// Distance from a finite rod axis to a glove triangle. Testing only the three
// vertices misses penetrations in the centre of a broad palm or thumb facet.
function axisDistance(face: THREE.Triangle, line: THREE.Line3, ray: THREE.Ray, hit: THREE.Vector3) {
  ray.origin.copy(line.start)
  ray.direction.subVectors(line.end, line.start).normalize()
  const lengthSq = line.distanceSq()
  const { a, b, c } = face
  if (ray.intersectTriangle(a, b, c, false, hit) && hit.distanceToSquared(line.start) <= lengthSq)
    return 0
  let sq = Math.min(
    face.closestPointToPoint(line.start, hit).distanceToSquared(line.start),
    face.closestPointToPoint(line.end, hit).distanceToSquared(line.end),
  )
  // If the closest pair is past the ray's finite end the endpoint above wins.
  for (const [from, to] of [
    [a, b],
    [b, c],
    [c, a],
  ]) {
    const edgeSq = ray.distanceSqToSegment(from, to, hit)
    if (hit.distanceToSquared(line.start) <= lengthSq) sq = Math.min(sq, edgeSq)
  }
  return Math.sqrt(sq)
}

export function glove(mesh: THREE.SkinnedMesh) {
  const { skinIndex, skinWeight } = mesh.geometry.attributes
  const groups = new Map<string, number[]>()
  const owner: string[] = []
  const positions: THREE.Vector3[] = []
  for (let i = 0; i < skinIndex.count; i++) {
    let strongest = 0
    for (let k = 1; k < 4; k++)
      if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, strongest)) strongest = k
    const name = mesh.skeleton.bones[skinIndex.getComponent(i, strongest)].name
    const part =
      name === 'hand_r' ? 'palm' : /^(index|middle|ring|pinky|thumb)_0[123]_r$/.exec(name)?.[1]
    if (!part) continue
    if (!groups.has(part)) groups.set(part, [])
    groups.get(part)!.push(i)
    owner[i] = part
    positions[i] = new V()
  }
  assert.equal(groups.size, 6)
  const index = mesh.geometry.index!
  const surface: number[][] = []
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2)
    if (owner[a] && owner[b] && owner[c]) surface.push([a, b, c])
  }
  const faces = fingers.map((part) => {
    const data = []
    for (const [a, b, c] of surface) {
      if (owner[a] === part && owner[b] === part && owner[c] === part)
        data.push({ v: [positions[a], positions[b], positions[c]], box: new THREE.Box3() })
    }
    assert.ok(data.length > 0, part)
    return data
  })
  return {
    groups,
    checkTube(
      lines: THREE.Line3[],
      radius: number,
      origin: THREE.Vector3,
      inverse: THREE.Quaternion,
      closed: boolean,
    ) {
      const skin = positions.map((_, i) =>
        mesh
          .getVertexPosition(i, new V())
          .applyMatrix4(mesh.matrixWorld)
          .sub(origin)
          .applyQuaternion(inverse),
      )
      const nearest = new Map([...groups.keys()].map((part) => [part, Infinity]))
      const segments = lines.map((line) => ({
        line,
        box: new THREE.Box3().setFromPoints([line.start, line.end]).expandByScalar(radius + 0.0015),
      }))
      const box = new THREE.Box3(),
        face = new THREE.Triangle(),
        hit = new V(),
        ray = new THREE.Ray()
      for (const [a, b, c] of surface) {
        face.set(skin[a], skin[b], skin[c])
        box.setFromPoints([face.a, face.b, face.c])
        for (const segment of segments) {
          if (!segment.box.intersectsBox(box)) continue
          const gap = axisDistance(face, segment.line, ray, hit) - radius
          assert.ok(gap >= 0, owner[b] + ' surface crossed handle by ' + -gap * 1000 + ' mm')
          if (owner[a] === owner[b] && owner[c] === owner[b])
            nearest.set(owner[b], Math.min(gap, nearest.get(owner[b])!))
        }
      }
      if (closed)
        for (const [part, gap] of nearest)
          assert.ok(gap < 0.0015, part + ' surface lost contact with handle: ' + gap)
    },
    sample() {
      const inverse = mesh.skeleton
        .getBoneByName('hand_r')!
        .matrixWorld.clone()
        .invert()
        .multiply(mesh.matrixWorld)
      for (const indices of groups.values())
        for (const i of indices) mesh.getVertexPosition(i, positions[i]).applyMatrix4(inverse)
      // Sweep the broad phase in the hand's own pinky-to-index direction.
      for (const rows of faces) {
        for (const { box, v } of rows) box.setFromPoints(v)
        rows.sort((a, b) => a.box.min.z - b.box.min.z)
      }
      for (let i = 0; i < faces.length; i++)
        for (let j = i + 1; j < faces.length; j++) {
          let low = 0
          for (const a of faces[i]) {
            while (low < faces[j].length && faces[j][low].box.max.z < a.box.min.z) low++
            for (let k = low; k < faces[j].length; k++) {
              const b = faces[j][k]
              if (b.box.min.z > a.box.max.z) break
              if (a.box.intersectsBox(b.box) && (cross(a.v, b.v) || cross(b.v, a.v)))
                assert.fail(fingers[i] + ' crossed ' + fingers[j])
            }
          }
        }
    },
  }
}

export function fingerJoints(mesh: THREE.SkinnedMesh) {
  return fingers.map((name) =>
    [1, 2, 3, 4].map((i) =>
      mesh.skeleton
        .getBoneByName(name + '_0' + i + (i === 4 ? '_leaf' : '') + '_r')!
        .getWorldPosition(new V()),
    ),
  )
}
export function checkWrap(mesh: THREE.SkinnedMesh, g: ActorGrip) {
  const fingers = fingerJoints(mesh)
  const axis = new V(g.anchorId === 'pull' ? 1 : 0, g.anchorId === 'pull' ? 0 : 1, 0).applyQuaternion(
    g.rotation,
  )
  const across = new V().crossVectors(g.normal.clone().negate(), axis).normalize()
  const along = (point: THREE.Vector3) => point.clone().sub(g.position).dot(across)
  const tips = fingers.slice(0, 4).map((row) => row[3])
  for (const [i, [mcp, pip, dip, tip]] of fingers.slice(0, 4).entries()) {
    const first = pip.clone().sub(mcp),
      middle = dip.clone().sub(pip),
      last = tip.clone().sub(dip)
    const bend = THREE.MathUtils.radToDeg(first.angleTo(middle))
    const end = THREE.MathUtils.radToDeg(middle.angleTo(last))
    assert.ok(
      bend > 65 && bend < 105 && end > 26 && end < 72,
      g.anchorId + ' joint bend ' + [i, bend, end],
    )
    assert.ok(along(pip) > 0 && along(tip) < 0, g.anchorId + ' finger ' + i + ' did not hook back')
    if (i > 0) assert.ok(tips[i - 1].clone().sub(tip).dot(axis) > 0.009, 'finger order or spacing')
  }
  const thumb = fingers[4]
  assert.ok(along(thumb[1]) < 0 && along(thumb[3]) > 0, 'thumb did not oppose the four fingers')
}

// Revolved porcelain-cup@1 profile. The side changes radius below the lip,
// which matters while the thumb is sliding in and out of a pinch.
export function cupSection(p: THREE.Vector3) {
  const unit = 0.17 / 98
  const h = p.y / unit,
    r = Math.hypot(p.x, p.z) / unit
  const inner =
    h < 8
      ? 0
      : Math.min(
          46,
          45 + (h - 31) / 9,
          42 + (h - 22) / 3,
          37 + ((h - 15) * 5) / 7,
          31 + (h - 10) * 1.2,
          25 + (h - 8) * 3,
        )
  const outer = Math.min(
    49,
    48 + (h - 30) / 10,
    45 + (h - 20) * 0.3,
    40 + ((h - 11) * 5) / 9,
    34 + (h - 5),
    27 + ((h - 2) * 7) / 3,
  )
  return { inner, r, outer, h, unit }
}
