import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export type DeskMaps = { walnut: ImageBitmap; polish: ImageBitmap; grain: ImageBitmap }

/** A metre-scale desk. The supplied wood texture remains owned by the caller. */
export function createWritingDesk(
  modern: boolean,
  wood: THREE.Texture,
  maps?: DeskMaps,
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
    if (parts === woodParts) {
      // Map long grain down a leg and along a rail. Re-using a complete
      // image on each thin edge produces a conspicuous striped veneer.
      const positions = geometry.getAttribute('position'),
        normal = geometry.getAttribute('normal'),
        uv = geometry.getAttribute('uv')
      geometry.computeBoundingBox()
      const size = geometry.boundingBox!.getSize(new THREE.Vector3())
      const leg = size.y > size.x && size.y > size.z
      for (let i = 0; i < positions.count; i++) {
        const xx = positions.getX(i) + x,
          yy = positions.getY(i) + y,
          zz = positions.getZ(i) + z
        const u = Math.abs(normal.getX(i)) > 0.9 ? zz : xx
        const v = Math.abs(normal.getY(i)) > 0.9 ? zz : yy
        uv.setXY(i, leg ? yy * 0.58 : 0.5 + u * 0.344, leg ? u * 0.86 : 0.456 - v * 0.47)
      }
    }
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
  const darkWood = modern ? 0xecdabe : 0x81614b
  const trimWood = modern ? 0xdac29d : 0x614936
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
    // Fine stepped edge, shadow line below the writing surface and a
    // matching inset bead around each drawer. All share the timber mesh.
    for (const sign of [-1, 1]) {
      box(woodParts, 3.254, 0.018, 0.021, 0x94745a, 0, 0.748, sign * 0.755)
      box(woodParts, 3.231, 0.021, 0.035, trimWood, 0, 0.723, sign * 0.719)
    }
    for (const x of [-0.55, 0.55]) {
      for (const sign of [-1, 1]) {
        box(woodParts, 0.905, 0.006, 0.008, 0x9b7756, x, 0.659 + sign * 0.042, 0.751)
        box(woodParts, 0.006, 0.088, 0.008, 0x997655, x + sign * 0.45, 0.659, 0.751)
      }
      add(details, new THREE.TorusGeometry(0.023, 0.0038, 6, 20), 0xb58f50, x, 0.645, 0.769)
      cylinder(
        details,
        0.009,
        0.009,
        0.02,
        0x9b7642,
        x,
        0.663,
        0.764,
        new THREE.Euler(Math.PI / 2, 0, 0),
        12,
      )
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
  if (!modern) {
    for (const y of [0.833, 0.939]) cylinder(details, 0.059, 0.059, 0.006, gold, -1.42, y, -0.55)
    for (let i = 0; i < 14; i++) {
      const a = (i * Math.PI) / 7
      cylinder(
        details,
        0.0018,
        0.0015,
        0.095,
        0x765035,
        -1.42 + 0.055 * Math.cos(a),
        0.887,
        -0.55 + 0.055 * Math.sin(a),
        undefined,
        5,
      )
    }
  }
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
  for (let i = 0; i < 6; i++) {
    const r = 0.097 - i * 0.011
    add(
      player,
      new THREE.TorusGeometry(r, 0.00061, 3, 32),
      0x37332d,
      px - 0.025,
      0.9155,
      pz,
      new THREE.Euler(-Math.PI / 2, 0, 0),
    )
  }
  cylinder(
    player,
    0.032,
    0.032,
    0.0016,
    modern ? 0x7a877f : 0xb9863b,
    px - 0.025,
    0.916,
    pz,
    undefined,
    28,
  )
  cylinder(player, 0.018, 0.018, 0.003, modern ? 0xb6b3a9 : 0xb68a49, px - 0.025, 0.918, pz)
  let controls: { arm: number; led: number; pivot: number[]; center: number[] } | undefined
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
    const horn = new THREE.LatheGeometry(profile, 60)
    const hp = horn.getAttribute('position')
    for (let i = 0; i < hp.count; i++) {
      const x = hp.getX(i),
        y = hp.getY(i),
        z = hp.getZ(i)
      const flute = Math.cos(10 * Math.atan2(x, z)) * (y / 0.25) ** 2
      hp.setXYZ(i, x * (1 + 0.038 * flute), y + 0.005 * flute, z * (1 + 0.038 * flute))
    }
    horn.computeVertexNormals()
    const hornOrigin = new THREE.Vector3(px + 0.06, 1.04, pz - 0.07)
    const lean = 0.42
    const rim = new THREE.Vector3(0, 0.249, 0).applyEuler(new THREE.Euler(lean, 0, 0)).add(hornOrigin)
    add(
      player,
      new THREE.TorusGeometry(0.139, 0.0029, 6, 60),
      0xd5af68,
      rim.x,
      rim.y,
      rim.z,
      new THREE.Euler(lean - Math.PI / 2, 0, 0),
    )
    add(player, horn, 0xb58d4c, px + 0.06, 1.04, pz - 0.07, new THREE.Euler(lean, 0, 0))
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
    // Preserve the control vertex ranges through the one-mesh merge.
    const count = () => player.reduce((sum, part) => sum + part.attributes.position.count, 0)
    const arm = count()
    box(player, 0.012, 0.012, 0.18, 0xaaa9a1, px + 0.09, 0.94, pz + 0.005, new THREE.Euler(0, 0.24, 0))
    controls = {
      arm,
      led: count(),
      pivot: [px + 0.11, 0.94, pz - 0.075],
      center: [px + 0.09, 0.94, pz + 0.005],
    }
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
  const deskFinishes: THREE.Texture[] = []
  if (maps) {
    function swatch(bitmap: ImageBitmap, albedo = false) {
      const t = new THREE.Texture(bitmap)
      t.colorSpace = albedo ? THREE.SRGBColorSpace : THREE.NoColorSpace
      t.flipY = false
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.anisotropy = 8
      t.needsUpdate = true
      deskFinishes.push(t)
      return t
    }
    if (!modern) woodMaterial.map = swatch(maps.walnut, true)
    woodMaterial.roughnessMap = swatch(maps.polish)
    woodMaterial.normalMap = swatch(maps.grain)
    woodMaterial.normalScale.set(0.8, -0.8)
    woodMaterial.roughness = modern ? 1.05 : 0.98
  }
  const detailMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.35,
  })
  detailMaterial.name = 'writing-tools'
  const playerMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.4,
    metalness: modern ? 0.35 : 0.55,
    side: THREE.DoubleSide,
  })
  if (maps) {
    playerMaterial.roughnessMap = woodMaterial.roughnessMap
    playerMaterial.roughness = modern ? 0.53 : 0.44
    playerMaterial.metalness = modern ? 0.42 : 0.67
  }
  const group = new THREE.Group()
  const desk = new THREE.Mesh(merge(woodParts), woodMaterial)
  desk.name = 'desk'
  const fittings = new THREE.Mesh(merge(details), detailMaterial)
  const phonograph = new THREE.Mesh(merge(player), playerMaterial)
  if (controls) phonograph.userData.tonearm = controls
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
      deskFinishes.forEach((t) => t.dispose())
      woodMaterial.dispose()
      detailMaterial.dispose()
      playerMaterial.dispose()
    },
  }
}
