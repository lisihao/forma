import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { SeatDefinition, SeatSample } from './contracts'

export function chair(scene: T.Scene, d: SeatDefinition) {
  const group = new T.Group()
  group.position.set(d.origin[0], d.ground, d.origin[2])
  group.rotation.y = d.yaw
  group.name = d.ref.objectId
  const [width, depth] = d.size,
    height = d.origin[1] - d.ground
  const wood = new T.MeshStandardMaterial({ color: 0x643c26, roughness: 0.64 })
  const brass = new T.MeshStandardMaterial({ color: 0xc59652, roughness: 0.32, metalness: 0.75 })
  const soft = new T.MeshStandardMaterial({ color: d.finish, roughness: 0.87 })
  const seam = new T.MeshStandardMaterial({
    color: new T.Color(d.finish).multiplyScalar(0.58),
    roughness: 0.75,
  })
  const resources: T.BufferGeometry[] = []
  function part(geom: T.BufferGeometry, mat: T.Material, x: number, y: number, z: number) {
    const m = new T.Mesh(geom, mat)
    m.position.set(x, y, z)
    m.castShadow = m.receiveShadow = true
    group.add(m)
    resources.push(geom)
    return m
  }
  function slab(w: number, h: number, t: number, rad: number, m: T.Material, y: number, z = 0) {
    return part(new RoundedBoxGeometry(w, h, t, 3, rad), m, 0, y, z)
  }
  const cushion = slab(width, 0.081, depth, 0.04, soft, height - 0.0405)
  cushion.name = d.ref.partId
  slab(width + 0.004, 0.007, depth + 0.004, 0.0035, seam, height - 0.051)
  slab(width + 0.015, 0.038, depth + 0.01, 0.018, wood, height - 0.098)
  const rail = slab(width + 0.023, 0.24, 0.054, 0.026, wood, height + 0.245, -depth * 0.53)
  rail.rotation.x = -0.12
  slab(width - 0.02, 0.216, 0.05, 0.024, soft, height + 0.244, -depth * 0.469).rotation.x = -0.12
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const base = new T.Vector3(x * width * 0.47, 0.007, z * depth * 0.47)
      const top = new T.Vector3(
        x * width * 0.4,
        z < 0 ? height + 0.262 : height - 0.073,
        z < 0 ? -depth * 0.52 : depth * 0.384,
      )
      const direction = top.clone().sub(base).normalize(),
        at = base.clone().lerp(top, 0.5)
      const leg = part(
        new T.CylinderGeometry(0.022, 0.0148, base.distanceTo(top), 20),
        wood,
        at.x,
        at.y,
        at.z,
      )
      leg.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), direction)
      const tip = base.clone().addScaledVector(direction, 0.015)
      part(
        new T.CylinderGeometry(0.0158, 0.0153, 0.04, 18),
        brass,
        tip.x,
        tip.y,
        tip.z,
      ).quaternion.copy(leg.quaternion)
    }
  scene.add(group)
  let lease: string | undefined
  const sample = (holder: string): SeatSample => {
    if (!group.parent || !cushion.parent || !group.visible) throw Error('座椅已移除。')
    if (lease && lease !== holder) throw Error('席位正在使用。')
    const p = cushion.localToWorld(new T.Vector3(0, 0.0405, 0))
    const normal = new T.Vector3(0, 1, 0).applyNormalMatrix(
      new T.Matrix3().getNormalMatrix(cushion.matrixWorld),
    )
    const f = cushion.getWorldDirection(new T.Vector3()).projectOnPlane(normal).normalize()
    const stand = p.clone().addScaledVector(f, 0.292).setY(d.ground)
    if (
      normal.y < 0.99 ||
      p.y - d.ground < 0.38 ||
      p.y - d.ground > 0.55 ||
      Math.min(width, depth) < 0.39
    )
      throw Error('坐垫高度或朝向不适用。')
    return {
      ref: d.ref,
      revision: 1,
      originWorldM: p.toArray(),
      normal: normal.toArray(),
      front: f.toArray(),
      sizeM: d.size,
      standWorldM: stand.toArray(),
      groundY: d.ground,
      lease: holder,
    }
  }
  return {
    d,
    // Read the mounted furniture, including edits to position and heading.
    current(): SeatDefinition {
      const at = group.getWorldPosition(new T.Vector3())
      const front = group.getWorldDirection(new T.Vector3())
      return {
        ...d,
        origin: [at.x, at.y + height, at.z],
        ground: at.y,
        yaw: Math.atan2(front.x, front.z),
      }
    },
    sample,
    reserve(holder: string) {
      const seat = sample(holder)
      lease = holder
      return seat
    },
    release(holder: string) {
      if (lease === holder) lease = undefined
    },
    dispose() {
      group.removeFromParent()
      for (const g of resources) g.dispose()
      for (const m of [wood, brass, soft, seam]) m.dispose()
    },
  }
}
