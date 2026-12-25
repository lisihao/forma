import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** A metre-scale desk. The supplied wood texture remains owned by the caller. */
export function createWritingDesk(
  modern: boolean,
  wood: THREE.Texture,
): {
  group: THREE.Group
  phonograph: THREE.Mesh
  dispose(): void
} {
  const woodParts: THREE.BufferGeometry[] = []
  const details: THREE.BufferGeometry[] = []
  const player: THREE.BufferGeometry[] = []
  const add = (
    parts: THREE.BufferGeometry[],
    geometry: THREE.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    rotation?: THREE.Euler,
  ) => {
    const c = new THREE.Color(color)
    const colors = new Float32Array(geometry.getAttribute('position').count * 3)
    for (let i = 0; i < colors.length; i += 3) {
      colors[i] = c.r
      colors[i + 1] = c.g
      colors[i + 2] = c.b
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    if (rotation) geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(rotation))
    geometry.translate(x, y, z)
    parts.push(geometry)
  }
  const box = (
    parts: THREE.BufferGeometry[],
    w: number,
    h: number,
    d: number,
    color: number,
    x: number,
    y: number,
    z: number,
    rotation?: THREE.Euler,
  ) => add(parts, new THREE.BoxGeometry(w, h, d), color, x, y, z, rotation)
  const cylinder = (
    parts: THREE.BufferGeometry[],
    rt: number,
    rb: number,
    h: number,
    color: number,
    x: number,
    y: number,
    z: number,
    rotation?: THREE.Euler,
    segments = 24,
  ) => add(parts, new THREE.CylinderGeometry(rt, rb, h, segments), color, x, y, z, rotation)
  const darkWood = modern ? 0xe5d1ae : 0x70402b
  const trimWood = modern ? 0xdac29d : 0x4c281c
  const gold = modern ? 0x6f7170 : 0xb28a48
  // The top is exactly 3.28 × 1.55 m; its upper face is 0.82 m high.
  box(woodParts, 3.28, 0.085, 1.55, darkWood, 0, 0.7775, 0)
  if (!modern) {
    // Inset edges and a narrow apron suggest the framed floating top of a Ming table.
    box(woodParts, 3.18, 0.16, 0.075, trimWood, 0, 0.655, 0.695)
    box(woodParts, 3.18, 0.16, 0.075, trimWood, 0, 0.655, -0.695)
    for (const x of [-1.49, 1.49]) box(woodParts, 0.075, 0.16, 1.33, trimWood, x, 0.655, 0)
    for (const x of [-1.4, 1.4])
      for (const z of [-0.61, 0.61]) {
        box(woodParts, 0.13, 0.735, 0.13, darkWood, x, 0.3675, z)
        // Exposed shoulder of the joinery and a subtle foot.
        box(woodParts, 0.16, 0.045, 0.16, trimWood, x, 0.705, z)
        box(woodParts, 0.145, 0.025, 0.145, trimWood, x, 0.0125, z)
      }
    for (const z of [-0.61, 0.61]) {
      box(woodParts, 2.75, 0.075, 0.075, trimWood, 0, 0.25, z)
      // Short repeated mouldings read as restrained carving without extra draw calls.
      for (const x of [-1.05, -0.7, -0.35, 0, 0.35, 0.7, 1.05])
        box(details, 0.12, 0.012, 0.008, gold, x, 0.255, z + (z > 0 ? 0.04 : -0.04))
    }
    for (const x of [-1.4, 1.4]) box(woodParts, 0.075, 0.075, 1.15, trimWood, x, 0.25, 0)
    for (const x of [-0.55, 0.55]) {
      box(woodParts, 0.94, 0.105, 0.025, darkWood, x, 0.66, 0.738)
      cylinder(
        details,
        0.018,
        0.018,
        0.009,
        gold,
        x,
        0.66,
        0.754,
        new THREE.Euler(Math.PI / 2, 0, 0),
        12,
      )
    }
  } else {
    for (const x of [-1.39, 1.39]) {
      for (const z of [-0.58, 0.58]) box(woodParts, 0.105, 0.735, 0.105, trimWood, x, 0.3675, z)
      box(woodParts, 0.09, 0.06, 1.16, trimWood, x, 0.19, 0)
    }
    box(woodParts, 2.78, 0.07, 0.07, trimWood, 0, 0.19, -0.58)
  }
  // The brush pot and brushes occupy only the reserved left rear corner.
  cylinder(details, 0.058, 0.052, 0.13, modern ? 0xb5b4ac : 0x5c3020, -1.42, 0.885, -0.55)
  cylinder(details, 0.06, 0.06, 0.012, gold, -1.42, 0.947, -0.55)
  for (const [dx, dz, lean] of [
    [-0.02, 0, -0.1],
    [0.018, 0.012, 0.1],
    [0, -0.022, 0.03],
  ]) {
    cylinder(
      details,
      0.006,
      0.006,
      0.24,
      modern ? 0x3f4140 : 0x825a31,
      -1.42 + dx,
      1.055,
      -0.55 + dz,
      new THREE.Euler(0, 0, lean),
      8,
    )
    cylinder(
      details,
      0.003,
      0.008,
      0.045,
      modern ? 0x343433 : 0x24201c,
      -1.42 + dx - lean * 0.12,
      1.192,
      -0.55 + dz,
      new THREE.Euler(0, 0, lean),
      8,
    )
  }
  // Player is a separately raycastable mesh, fully contained in the reserved corner.
  const px = 1.27,
    pz = -0.49
  box(player, 0.34, 0.07, 0.28, modern ? 0x393d3d : 0x533020, px, 0.855, pz)
  box(player, 0.32, 0.012, 0.26, modern ? 0xbbb9ae : 0x9a7040, px, 0.896, pz)
  cylinder(player, 0.108, 0.108, 0.012, 0x171b1b, px - 0.025, 0.909, pz, undefined, 32)
  for (const radius of [0.076, 0.045])
    cylinder(player, radius, radius, 0.0015, 0x292d2b, px - 0.025, 0.916, pz, undefined, 32)
  cylinder(player, 0.018, 0.018, 0.003, modern ? 0xb6b3a9 : 0xb68a49, px - 0.025, 0.918, pz)
  if (!modern) {
    // Folded brass horn: a continuously flared, hollow profile, facing the viewer.
    cylinder(player, 0.014, 0.019, 0.13, gold, px + 0.08, 0.984, pz - 0.075)
    const profile = [
      new THREE.Vector2(0.013, 0),
      new THREE.Vector2(0.017, 0.06),
      new THREE.Vector2(0.03, 0.12),
      new THREE.Vector2(0.065, 0.18),
      new THREE.Vector2(0.14, 0.245),
      new THREE.Vector2(0.137, 0.25),
      new THREE.Vector2(0.06, 0.187),
      new THREE.Vector2(0.026, 0.126),
      new THREE.Vector2(0.012, 0.06),
    ]
    add(
      player,
      new THREE.LatheGeometry(profile, 32),
      0xb58d4c,
      px + 0.06,
      1.04,
      pz - 0.07,
      new THREE.Euler(0.28, 0, 0),
    )
    cylinder(
      player,
      0.008,
      0.008,
      0.12,
      gold,
      px + 0.105,
      0.937,
      pz + 0.025,
      new THREE.Euler(0, 0, 0.65),
      12,
    )
  } else {
    cylinder(player, 0.012, 0.012, 0.035, 0x9c9d97, px + 0.11, 0.922, pz - 0.075)
    box(player, 0.012, 0.012, 0.18, 0xaaa9a1, px + 0.09, 0.94, pz + 0.005, new THREE.Euler(0, 0.24, 0))
    cylinder(player, 0.012, 0.012, 0.005, 0xddd9ca, px + 0.12, 0.905, pz + 0.09)
  }
  const merge = (parts: THREE.BufferGeometry[]) => {
    const result = mergeGeometries(parts)
    parts.forEach((part) => part.dispose())
    if (!result) throw new Error('Unable to merge desk geometry')
    result.computeBoundingBox()
    result.computeBoundingSphere()
    return result
  }
  const woodMaterial = new THREE.MeshStandardMaterial({
    map: wood,
    vertexColors: true,
    roughness: 0.75,
  })
  const detailMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.35,
  })
  const playerMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.4,
    metalness: modern ? 0.35 : 0.55,
    side: THREE.DoubleSide,
  })
  const group = new THREE.Group()
  const desk = new THREE.Mesh(merge(woodParts), woodMaterial)
  desk.name = 'desk'
  const fittings = new THREE.Mesh(merge(details), detailMaterial)
  const phonograph = new THREE.Mesh(merge(player), playerMaterial)
  desk.receiveShadow = fittings.receiveShadow = phonograph.receiveShadow = true
  desk.castShadow = fittings.castShadow = phonograph.castShadow = true
  group.add(desk, fittings, phonograph)
  let disposed = false
  return {
    group,
    phonograph,
    dispose() {
      if (disposed) return
      disposed = true
      for (const mesh of [desk, fittings, phonograph]) mesh.geometry.dispose()
      woodMaterial.dispose()
      detailMaterial.dispose()
      playerMaterial.dispose()
    },
  }
}
