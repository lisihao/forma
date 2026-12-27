import * as THREE from 'three'

type Part = {
  meshes: { mesh: THREE.Mesh; position: THREE.Vector3 }[]
  bounds: THREE.Box3
  offset: THREE.Vector3
}

// Offsets are expressed in the group's own coordinates, so buildObject's scale is preserved.
export function createExplosion(group: THREE.Group, changed: () => void) {
  const parts = new Map<unknown, Part>()
  const shadows: { mesh: THREE.Mesh; visible: boolean }[] = []
  for (const child of group.children) {
    if (!(child instanceof THREE.Mesh)) continue
    const key = child.userData.partKey
    if (key === undefined || key === null) {
      if (child.name === 'Contact shadow') shadows.push({ mesh: child, visible: child.visible })
      continue
    }
    let part = parts.get(key)
    if (!part) {
      part = { meshes: [], bounds: new THREE.Box3(), offset: new THREE.Vector3() }
      parts.set(key, part)
    }
    child.updateMatrix()
    child.geometry.computeBoundingBox()
    if (child.geometry.boundingBox)
      part.bounds.union(child.geometry.boundingBox.clone().applyMatrix4(child.matrix))
    part.meshes.push({ mesh: child, position: child.position.clone() })
  }

  const entries = [...parts.values()].filter((part) => !part.bounds.isEmpty())
  const bounds = new THREE.Box3()
  for (const part of entries) bounds.union(part.bounds)
  const center = bounds.getCenter(new THREE.Vector3())
  const size = bounds.getSize(new THREE.Vector3())
  const extent = Math.max(size.x, size.y, size.z)
  const centers = entries.map((part) => part.bounds.getCenter(new THREE.Vector3()))
  // Thin coaxial collars and trims need a visible gap even when their
  // bounding centers differ by only a few millimetres.
  const spine = centers
    .filter((p) => Math.hypot(p.x - center.x, p.z - center.z) < extent * 0.08)
    .sort((a, b) => a.y - b.y)
  entries.forEach((part, i) => {
    part.offset.copy(centers[i]).sub(center).multiplyScalar(0.9)
    const rank = spine.indexOf(centers[i])
    if (rank >= 0 && spine.length > 1) {
      part.offset.y =
        (centers[i].y - center.y) * 0.36 + (rank / (spine.length - 1) - 0.5) * extent * 0.55
      return
    }
    // Coincident concentric pieces need separate paths even when their centers match.
    const peers = centers
      .map((c, j) => ({ c, j }))
      .filter(({ c }) => c.distanceTo(centers[i]) < extent * 0.035)
    if (peers.length > 1) {
      const rank = peers.findIndex(({ j }) => j === i)
      part.offset.y +=
        (rank - (peers.length - 1) / 2) * Math.min(extent * 0.13, (extent * 0.65) / (peers.length - 1))
    }
  })
  if (entries.length) {
    const lowest = Math.min(...entries.map((part) => part.bounds.min.y + part.offset.y))
    const lift = Math.max(0, bounds.min.y - lowest) + extent * 0.045
    for (const part of entries) part.offset.y += lift
  }

  let amount = 0
  let target = 0
  let frame: number | undefined
  let disposed = false
  let start = 0
  let startedAt: number | undefined
  let duration = 0
  function apply(value: number) {
    amount = value
    for (const part of entries)
      for (const { mesh, position } of part.meshes) {
        const offset =
          (mesh.userData.explosionOffset as THREE.Vector3 | undefined) ?? new THREE.Vector3()
        mesh.userData.explosionOffset = offset.copy(part.offset).multiplyScalar(value)
        mesh.position
          .copy((mesh.userData.articulationPosition as THREE.Vector3 | undefined) ?? position)
          .add(offset)
      }
    for (const { mesh, visible } of shadows) mesh.visible = visible && value === 0
    changed()
  }
  function tick(time: number) {
    frame = undefined
    if (disposed) return
    if (startedAt === undefined) startedAt = time
    const progress = Math.min(1, Math.max(0, (time - startedAt) / duration))
    const eased = progress * progress * (3 - 2 * progress)
    apply(start + (target - start) * eased)
    if (!disposed && progress < 1) frame = requestAnimationFrame(tick)
  }
  function set(open: boolean, immediate = false) {
    if (disposed) return
    const next = open ? 1 : 0
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!immediate && !reduced && next === target && frame !== undefined) return
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    target = next
    if (immediate || reduced || amount === target) {
      if (amount !== target) apply(target)
      return
    }
    start = amount
    startedAt = undefined
    duration = 420 * Math.abs(target - start)
    frame = requestAnimationFrame(tick)
  }
  return {
    set,
    dispose() {
      if (disposed) return
      disposed = true
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (amount !== 0) apply(0)
    },
    get amount() {
      return amount
    },
    get count() {
      return entries.length
    },
  }
}

/** One transient outline for the picked part. Its primitives move with their
 * parent meshes and never participate in picking. */
export function partOutline(group: THREE.Group) {
  const lines: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>[] = []
  let current: string | undefined
  return (name?: string) => {
    if (name === current) return
    current = name
    for (const line of lines.splice(0)) {
      line.removeFromParent()
      line.geometry.dispose()
      line.material.dispose()
    }
    if (!name) return
    for (const mesh of group.children) {
      if (!(mesh instanceof THREE.Mesh) || mesh.userData.partName !== name) continue
      const line = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry, 32),
        new THREE.LineBasicMaterial({ color: 0x81ffe2, toneMapped: false }),
      )
      line.raycast = () => {}
      mesh.add(line)
      lines.push(line)
    }
  }
}
