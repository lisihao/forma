import * as THREE from 'three'
import { compileAssembly, type AssemblyConfig, type AssemblyPiece } from '../composer/assembly'
import { desk } from '../spatial/desk'

type Solid = { piece: AssemblyPiece; inverse: THREE.Matrix4; bounds: THREE.Box3 }
export type InteriorVisit = {
  eye: THREE.Vector3
  target: THREE.Vector3
  height: number
  speed: number
  allowed: (x: number, z: number) => boolean
}

export function visitPrimitiveLocalContains(piece: AssemblyPiece, q: THREE.Vector3, margin = 0) {
  const [x, y, z] = piece.size
  if (Math.abs(q.y) >= y / 2) return false
  const taper = 0.5 - q.y / y
  const halfWidth =
    piece.shape === 'prism' || piece.shape === 'pyramid'
      ? (x * taper + (piece.ridge ?? 0) * (1 - taper)) / 2
      : x / 2
  const halfDepth = piece.shape === 'pyramid' ? (z / 2) * taper : z / 2
  return Math.abs(q.x) < halfWidth + margin && Math.abs(q.z) < halfDepth + margin
}

/** Derive walkable space from the same visible primitives used by the assembly renderer. */
export function interiorVisit(config: AssemblyConfig): InteriorVisit | undefined {
  const compiled = compileAssembly(config)
  const pieces = compiled.steps.slice(0, compiled.progress).flatMap((step) => step.pieces)
  const solids: Solid[] = pieces.map((piece) => ({
    piece,
    bounds: new THREE.Box3(),
    inverse: new THREE.Matrix4()
      .compose(
        new THREE.Vector3(...piece.at),
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(...(piece.rotate.map(THREE.MathUtils.degToRad) as [number, number, number])),
        ),
        new THREE.Vector3(1, 1, 1),
      )
      .invert(),
  }))
  // Horizontal slabs provide a physical floor. Avoid inferring a room from its name.
  const floors = pieces.filter(
    (p) =>
      p.shape === 'box' &&
      Math.abs(p.rotate[0] % 180) < 0.01 &&
      Math.abs(p.rotate[2] % 180) < 0.01 &&
      p.size[0] >= 1.2 &&
      p.size[2] >= 1.2 &&
      p.size[1] <= 0.6,
  )
  const root = new THREE.Matrix4().compose(
    new THREE.Vector3(desk.x + config.position[0], desk.top, desk.z + config.position[1]),
    new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      THREE.MathUtils.degToRad(config.angle),
    ),
    new THREE.Vector3(config.scale, config.scale, config.scale),
  )
  const inverseRoot = root.clone().invert()
  const scratch = new THREE.Vector3()
  const probe = new THREE.Vector3()
  const contains = (solid: Solid, p: THREE.Vector3, margin = 0) => {
    const b = solid.bounds
    if (
      p.x < b.min.x - margin * 1.42 ||
      p.x > b.max.x + margin * 1.42 ||
      p.z < b.min.z - margin * 1.42 ||
      p.z > b.max.z + margin * 1.42 ||
      p.y < b.min.y ||
      p.y > b.max.y
    )
      return false
    const q = scratch.copy(p).applyMatrix4(solid.inverse)
    // Curved primitives retain conservative boxes; polyhedra use their tapered sections.
    return visitPrimitiveLocalContains(solid.piece, q, margin)
  }
  const envelope = new THREE.Box3()
  for (const solid of solids) {
    const [x, y, z] = solid.piece.size
    const box = new THREE.Box3(
      new THREE.Vector3(-x / 2, -y / 2, -z / 2),
      new THREE.Vector3(x / 2, y / 2, z / 2),
    )
    solid.bounds.copy(box.applyMatrix4(solid.inverse.clone().invert()))
    envelope.union(solid.bounds)
  }
  // A local broad phase avoids scanning every window frame and furnishing at
  // every sample. Large slabs stay in a small global list.
  const cells = new Map<string, Solid[]>()
  const broad: Solid[] = []
  for (const solid of solids) {
    const b = solid.bounds
    const x0 = Math.floor(b.min.x - 0.3),
      x1 = Math.floor(b.max.x + 0.3)
    const z0 = Math.floor(b.min.z - 0.3),
      z1 = Math.floor(b.max.z + 0.3)
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 512) {
      broad.push(solid)
      continue
    }
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const key = x + ',' + z
        const bucket = cells.get(key) ?? []
        bucket.push(solid)
        cells.set(key, bucket)
      }
  }
  const nearby = (x: number, z: number) => [
    ...broad,
    ...(cells.get(Math.floor(x) + ',' + Math.floor(z)) ?? []),
  ]
  for (const floor of floors) {
    const floorSolid = solids.find((s) => s.piece === floor)!
    const y = floor.at[1] + floor.size[1] / 2
    const clearAt = (x: number, z: number, margin = 0.2) =>
      !nearby(x, z).some(
        (s) =>
          s !== floorSolid &&
          [0.25, 0.9, 1.65, 1.8].some((h) => contains(s, probe.set(x, y + h, z), margin)),
      )
    const safe = (x: number, z: number, margin = 0.2) => {
      const p = new THREE.Vector3(x, y + 0.01, z).applyMatrix4(floorSolid.inverse)
      if (Math.abs(p.x) > floor.size[0] / 2 - margin || Math.abs(p.z) > floor.size[2] / 2 - margin)
        return false
      return clearAt(x, z, margin)
    }
    const yaw = THREE.MathUtils.degToRad(floor.rotate[1])
    const localToFloor = (x: number, z: number) =>
      new THREE.Vector3(x, 0, z)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
        .add(new THREE.Vector3(floor.at[0], 0, floor.at[2]))
    // Sample interior candidates and require three surrounding upright barriers.
    const samples = (size: number) => {
      const count = Math.min(120, Math.ceil(size / 0.35))
      return Array.from({ length: count + 1 }, (_, i) => -size / 2 + (size * i) / count).sort(
        (a, b) => Math.abs(a) - Math.abs(b),
      )
    }
    for (const x of samples(floor.size[0]))
      for (const z of samples(floor.size[2])) {
        const p = localToFloor(x, z)
        if (!safe(p.x, p.z)) continue
        let walls = 0
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const d = new THREE.Vector3(dx, 0, dz).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
          const limit = Math.max(floor.size[0], floor.size[2])
          for (let t = 0.15; t <= limit; t += 0.15) {
            if (
              nearby(p.x + d.x * t, p.z + d.z * t).some(
                (s) =>
                  s !== floorSolid && contains(s, probe.set(p.x + d.x * t, y + 1.2, p.z + d.z * t)),
              )
            ) {
              walls++
              break
            }
          }
        }
        if (walls < 3) continue
        // An unobstructed corridor from the room to the edge of its floor is
        // the entrance. A closed shell, even a large one, is not visitable.
        let entry: THREE.Vector3 | undefined
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const d = new THREE.Vector3(dx, 0, dz).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
          let last = p.clone()
          let clear = true
          for (
            let t = 0.1;
            t <= Math.max(envelope.max.x - envelope.min.x, envelope.max.z - envelope.min.z) * 2 + 2;
            t += 0.1
          ) {
            const q = p.clone().addScaledVector(d, t)
            const onFloor = q
              .clone()
              .setY(y + 0.01)
              .applyMatrix4(floorSolid.inverse)
            if (!clearAt(q.x, q.z, 0.2)) {
              clear = false
              break
            }
            if (
              q.x < envelope.min.x - 0.3 ||
              q.x > envelope.max.x + 0.3 ||
              q.z < envelope.min.z - 0.3 ||
              q.z > envelope.max.z + 0.3
            )
              break
            if (
              Math.abs(onFloor.x) > floor.size[0] / 2 - 0.2 ||
              Math.abs(onFloor.z) > floor.size[2] / 2 - 0.2
            )
              continue
            last = q
          }
          if (clear && last.distanceTo(p) >= 0.4) {
            entry = last
            break
          }
        }
        if (!entry) continue
        // Start just inside the verified passage. Prefer a low, visible
        // furnishing over facing a blank wall, without bookmarking any room.
        const start = entry.clone().lerp(p, Math.min(0.55, 1.2 / entry.distanceTo(p)))
        const inside = safe(start.x, start.z) ? start : entry
        const eye = new THREE.Vector3(inside.x, y + 1.65, inside.z)
        const focus = pieces
          .filter((piece) => {
            const [width, h, depth] = piece.size
            const [x, cy, z] = piece.at
            if (
              cy < y + 0.18 ||
              cy > y + 1.15 ||
              h > 1.2 ||
              Math.min(width, depth) < 0.3 ||
              Math.max(width, depth) > 4
            )
              return false
            const at = new THREE.Vector3(x, y + 0.01, z).applyMatrix4(floorSolid.inverse)
            if (
              Math.abs(at.x) > floor.size[0] / 2 ||
              Math.abs(at.z) > floor.size[2] / 2 ||
              eye.distanceTo(new THREE.Vector3(x, cy, z)) < 1.5
            )
              return false
            for (let i = 1; i <= 6; i++) {
              const q = eye.clone().lerp(new THREE.Vector3(x, cy, z), i / 8)
              if (
                nearby(q.x, q.z).some(
                  (s) => s.piece !== piece && s.piece.finish !== 'glass' && contains(s, q),
                )
              )
                return false
            }
            return true
          })
          .sort((a, b) => b.size[0] * b.size[2] - a.size[0] * a.size[2])[0]
        const target = focus
          ? new THREE.Vector3(focus.at[0], y + 0.98, focus.at[2])
          : new THREE.Vector3(p.x, y + 1.5, p.z)
        eye.applyMatrix4(root)
        target.applyMatrix4(root)
        return {
          eye,
          target,
          height: eye.y,
          speed: config.scale * 2.1,
          allowed(x, z) {
            const local = new THREE.Vector3(x, eye.y, z).applyMatrix4(inverseRoot)
            return safe(local.x, local.z)
          },
        }
      }
  }
  return undefined
}
