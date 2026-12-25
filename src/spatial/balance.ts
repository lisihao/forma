import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** Dimensions are in metres; the group's origin is the supporting tabletop. */
export function createBalance(
  modern: boolean,
  wear?: ImageBitmap,
): {
  group: THREE.Group
  left: THREE.Group
  right: THREE.Group
  set(tilt: number, warning: number): void
  dispose(): void
} {
  const pivot = 0.745
  const arm = 0.435
  const drop = 0.43
  const metal = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: modern ? 0.85 : 0.82,
    roughness: modern ? 0.32 : 0.29,
  })
  if (wear) {
    // Share the neutral abrasion scan on both pans and the turned column.
    const map = new THREE.Texture(wear)
    map.flipY = false
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.repeat.set(2.5, 1.5)
    map.needsUpdate = true
    metal.roughnessMap = map
    metal.roughness = modern ? 0.43 : 0.405
    metal.bumpMap = map
    metal.bumpScale = 0.00024
  }
  const warningMetal = metal.clone()
  warningMetal.emissive.setRGB(0.28, 0.008, 0.004)
  warningMetal.emissiveIntensity = 0
  const main = modern ? 0xbac1c3 : 0xa77539
  const light = modern ? 0xe0e3df : 0xd1a55e
  const dark = modern ? 0x727c80 : 0x654723
  const patina = modern ? 0x849195 : 0x576d56
  type Pieces = THREE.BufferGeometry[]
  const base: Pieces = []
  const beamParts: Pieces = []
  const trayParts = (): Pieces => []
  const add = (parts: Pieces, geometry: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0) => {
    geometry.translate(x, y, z)
    const c = new THREE.Color(color)
    const colors = new Float32Array(geometry.getAttribute('position').count * 3)
    for (let i = 0; i < colors.length; i += 3) {
      colors[i] = c.r
      colors[i + 1] = c.g
      colors[i + 2] = c.b
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    parts.push(geometry)
  }
  const cylinder = (
    parts: Pieces,
    top: number,
    bottom: number,
    height: number,
    y: number,
    color: number,
    x = 0,
    z = 0,
  ) => add(parts, new THREE.CylinderGeometry(top, bottom, height, 32), color, x, y, z)
  const ring = (
    parts: Pieces,
    radius: number,
    tube: number,
    x: number,
    y: number,
    z: number,
    color: number,
    horizontal = false,
    arc = Math.PI * 2,
  ) => {
    const g = new THREE.TorusGeometry(radius, tube, 6, 64, arc)
    if (horizontal) g.rotateX(Math.PI / 2)
    add(parts, g, color, x, y, z)
  }
  const rod = (parts: Pieces, a: THREE.Vector3, b: THREE.Vector3, radius: number, color: number) => {
    const delta = b.clone().sub(a)
    const g = new THREE.CylinderGeometry(radius, radius, delta.length(), 8)
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.clone().normalize()),
    )
    const mid = a.clone().add(b).multiplyScalar(0.5)
    add(parts, g, color, mid.x, mid.y, mid.z)
  }
  const lathe = (parts: Pieces, profile: [number, number][], color: number, y = 0) => {
    add(
      parts,
      new THREE.LatheGeometry(
        profile.map(([r, h]) => new THREE.Vector2(r, h)),
        48,
      ),
      color,
      0,
      y,
      0,
    )
  }
  // A turned, stepped foot and tapered column carry a real, central fulcrum.
  lathe(
    base,
    modern
      ? [
          [0, 0],
          [0.125, 0],
          [0.13, 0.008],
          [0.13, 0.02],
          [0.105, 0.032],
          [0.055, 0.038],
          [0.042, 0.05],
          [0.028, 0.06],
        ]
      : [
          [0, 0],
          [0.13, 0],
          [0.14, 0.008],
          [0.14, 0.018],
          [0.13, 0.024],
          [0.125, 0.035],
          [0.105, 0.042],
          [0.1, 0.052],
          [0.075, 0.064],
          [0.06, 0.074],
          [0.052, 0.09],
          [0.033, 0.105],
        ],
    main,
  )
  for (const [r, y] of modern
    ? [
        [0.128, 0.02],
        [0.102, 0.034],
      ]
    : [
        [0.137, 0.018],
        [0.125, 0.035],
        [0.099, 0.052],
        [0.059, 0.075],
      ])
    ring(base, r, 0.002, 0, y, 0, light, true)
  cylinder(
    base,
    modern ? 0.015 : 0.02,
    modern ? 0.02 : 0.027,
    modern ? 0.66 : 0.61,
    modern ? 0.38 : 0.405,
    main,
  )
  if (!modern) {
    for (const [y, r] of [
      [0.14, 0.035],
      [0.19, 0.028],
      [0.62, 0.027],
      [0.68, 0.034],
    ]) {
      cylinder(base, r, r * 0.9, 0.012, y, light)
      ring(base, r, 0.0025, 0, y + 0.006, 0, dark, true)
    }
    lathe(
      base,
      [
        [0.018, 0],
        [0.032, 0.012],
        [0.035, 0.027],
        [0.024, 0.042],
        [0.02, 0.055],
      ],
      light,
      0.68,
    )
    // Small verdigris inlays are baked into the batch, never textures or extra calls.
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6
      add(
        base,
        new THREE.SphereGeometry(0.0032, 8, 6),
        patina,
        0.126 * Math.cos(a),
        0.027,
        0.126 * Math.sin(a),
      )
    }
  }
  // The finial completes the upright above the fulcrum, reaching 0.84 m.
  lathe(
    base,
    modern
      ? [
          [0.012, 0],
          [0.012, 0.055],
          [0.007, 0.079],
          [0, 0.085],
        ]
      : [
          [0.02, 0],
          [0.024, 0.012],
          [0.017, 0.022],
          [0.012, 0.052],
          [0.019, 0.062],
          [0.016, 0.074],
          [0, 0.085],
        ],
    light,
    0.755,
  )
  // Scale behind the needle: arc and finely spaced engraved ticks on the camera-facing side.
  const dialY = 0.657
  const dialZ = 0.033
  ring(base, 0.073, modern ? 0.0015 : 0.0025, 0, dialY, dialZ, dark, false, Math.PI)
  for (let i = 0; i <= 18; i++) {
    const a = (i * Math.PI) / 18
    const inner = i % 3 === 0 ? 0.061 : 0.066
    rod(
      base,
      new THREE.Vector3(inner * Math.cos(a), dialY + inner * Math.sin(a), dialZ + 0.001),
      new THREE.Vector3(0.072 * Math.cos(a), dialY + 0.072 * Math.sin(a), dialZ + 0.001),
      0.0009,
      light,
    )
  }
  const bar = new THREE.CylinderGeometry(
    modern ? 0.006 : 0.009,
    modern ? 0.006 : 0.009,
    arm * 2,
    modern ? 12 : 20,
  )
  bar.rotateZ(Math.PI / 2)
  add(beamParts, bar, main)
  if (!modern) {
    const spindle = new THREE.CylinderGeometry(0.007, 0.022, 0.3, 24)
    spindle.rotateZ(Math.PI / 2)
    add(beamParts, spindle, light, -0.15)
    const spindle2 = new THREE.CylinderGeometry(0.022, 0.007, 0.3, 24)
    spindle2.rotateZ(Math.PI / 2)
    add(beamParts, spindle2, light, 0.15)
  }
  for (const x of [-arm, arm]) {
    add(beamParts, new THREE.SphereGeometry(modern ? 0.009 : 0.014, 16, 12), light, x, 0, 0)
    ring(beamParts, 0.012, 0.002, x, -0.012, 0, main)
  }
  const pin = new THREE.CylinderGeometry(0.018, 0.018, 0.07, 24)
  pin.rotateX(Math.PI / 2)
  add(beamParts, pin, light)
  // A needle fixed to the beam sweeps across the stationary dial.
  rod(
    beamParts,
    new THREE.Vector3(0, 0, 0.039),
    new THREE.Vector3(0, -0.083, 0.039),
    0.002,
    modern ? dark : light,
  )
  add(beamParts, new THREE.SphereGeometry(0.006, 12, 8), dark, 0, 0, 0.037)
  const makeTray = () => {
    const pieces = trayParts()
    // The flat centre is exactly y=0, allowing the caller to place objects on it.
    lathe(
      pieces,
      [
        [0, -0.009],
        [0.12, -0.009],
        [0.18, -0.006],
        [0.211, 0.006],
        [0.218, 0.014],
        [0.217, 0.019],
        [0.207, 0.014],
        [0.176, 0.003],
        [0.12, 0],
        [0, 0],
      ],
      main,
    )
    ring(pieces, 0.216, modern ? 0.002 : 0.0035, 0, 0.016, 0, light, true)
    if (!modern) {
      ring(pieces, 0.17, 0.0012, 0, 0.0035, 0, light, true)
      ring(pieces, 0.142, 0.001, 0, 0.001, 0, dark, true)
      for (let i = 0; i < 24; i++) {
        const a = (i * Math.PI) / 12
        add(
          pieces,
          new THREE.SphereGeometry(0.002, 6, 4),
          light,
          0.154 * Math.cos(a),
          0.002,
          0.154 * Math.sin(a),
        )
      }
    }
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 2 + (i * Math.PI * 2) / 3
      const x = 0.195 * Math.cos(a),
        z = 0.195 * Math.sin(a)
      rod(
        pieces,
        new THREE.Vector3(x, 0.018, z),
        new THREE.Vector3(0, drop, 0),
        modern ? 0.0014 : 0.0018,
        modern ? dark : light,
      )
      add(pieces, new THREE.SphereGeometry(0.0045, 8, 6), light, x, 0.018, z)
    }
    return pieces
  }
  const group = new THREE.Group()
  group.name = modern ? 'modern-balance' : 'brass-balance'
  const beam = new THREE.Group()
  beam.position.y = pivot
  const left = new THREE.Group(),
    right = new THREE.Group()
  left.name = 'left-pan'
  right.name = 'right-pan'
  const geometries: THREE.BufferGeometry[] = []
  const mesh = (pieces: Pieces, material: THREE.Material) => {
    const geometry = mergeGeometries(pieces)
    pieces.forEach((g) => g.dispose())
    if (!geometry) throw new Error('Could not merge balance geometry')
    geometries.push(geometry)
    const result = new THREE.Mesh(geometry, material)
    result.castShadow = true
    result.receiveShadow = true
    return result
  }
  const foot = mesh(base, metal)
  foot.name = 'balance-base'
  group.add(foot, beam, left, right)
  beam.add(mesh(beamParts, metal))
  left.add(mesh(makeTray(), warningMetal))
  right.add(mesh(makeTray(), metal))
  const set = (tilt: number, warning: number) => {
    const angle = Number.isFinite(tilt) ? THREE.MathUtils.clamp(tilt, -0.28, 0.28) : 0
    beam.rotation.z = angle
    left.position.set(-arm * Math.cos(angle), pivot - arm * Math.sin(angle) - drop, 0)
    right.position.set(arm * Math.cos(angle), pivot + arm * Math.sin(angle) - drop, 0)
    warningMetal.emissiveIntensity = Number.isFinite(warning)
      ? THREE.MathUtils.clamp(warning, 0, 1) * 0.35
      : 0
  }
  set(0, 0)
  let disposed = false
  return {
    group,
    left,
    right,
    set,
    dispose: () => {
      if (disposed) return
      disposed = true
      geometries.forEach((g) => g.dispose())
      metal.roughnessMap?.dispose()
      metal.dispose()
      warningMetal.dispose()
    },
  }
}
