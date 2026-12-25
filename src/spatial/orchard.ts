import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

/** A self-contained, low-draw-call courtyard tree. Coordinates are metres. */
export function createPersimmonTree(
  seed = 17,
  bark?: ImageBitmap,
): {
  group: THREE.Group
  set(count: number, sun: number): void
  dispose(): void
} {
  let state = (Number.isFinite(seed) ? seed : 17) >>> 0
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const group = new THREE.Group()
  group.name = 'persimmon-tree'
  const woodParts: THREE.BufferGeometry[] = []
  const leafParts: THREE.BufferGeometry[] = []
  const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const paint = (geometry: THREE.BufferGeometry, color: THREE.Color) => {
    const n = geometry.getAttribute('position').count
    const colors = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const f = 0.83 + random() * 0.34
      colors[i * 3] = color.r * f
      colors[i * 3 + 1] = color.g * f
      colors[i * 3 + 2] = color.b * f
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    return geometry
  }
  const branch = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number) => {
    const length = a.distanceTo(b)
    const geometry = new THREE.CylinderGeometry(r1, r0, length, 7, 1, false)
    geometry.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(vec(0, 1, 0), b.clone().sub(a).normalize()),
    )
    geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
    woodParts.push(paint(geometry, new THREE.Color('#675440')))
  }
  // Smooth, irregular trunk sections with a continuous physical bark UV.
  // Only the fine twigs and roots need individual tapered cylinders.
  const bough = (points: THREE.Vector3[], r0: number, r1: number) => {
    const curve = new THREE.CatmullRomCurve3(points)
    const count = points.length * 4,
      segments = r0 > 0.08 ? 12 : 8
    const tube = new THREE.TubeGeometry(curve, count, 1, segments, false)
    const pos = tube.getAttribute('position'),
      uv = tube.getAttribute('uv')
    const p = new THREE.Vector3(),
      centre = new THREE.Vector3()
    for (let i = 0; i <= count; i++) {
      const t = i / count
      curve.getPointAt(t, centre)
      const radius = THREE.MathUtils.lerp(r0, r1, t)
      for (let j = 0; j <= segments; j++) {
        const index = i * (segments + 1) + j,
          angle = j / segments
        const f = 1 + 0.047 * Math.cos(angle * 31.416 + t * 2) + 0.025 * Math.sin(angle * 18.85 - t * 7)
        p.fromBufferAttribute(pos, index)
          .sub(centre)
          .multiplyScalar(radius * f)
          .add(centre)
        pos.setXYZ(index, p.x, p.y, p.z)
        uv.setXY(index, angle, t * curve.getLength() * 0.97)
      }
    }
    tube.computeVertexNormals()
    woodParts.push(paint(tube, new THREE.Color('#635340')))
  }
  const palette = ['#3e5b26', '#627636', '#82933b', '#a19c48', '#78472e', '#33432e']
  const addLeaf = (p: THREE.Vector3, direction: THREE.Vector3, scale: number) => {
    // Curved blades taper towards both ends and fold about a centre vein.
    const geometry = new THREE.BufferGeometry()
    // Share the two halves of each blade so light flows smoothly over the
    // midrib. Sharp per-triangle normals made the canopy look folded.
    const blade: number[] = [],
      triangles: number[] = [],
      tints: number[] = []
    const base = new THREE.Color(palette[Math.floor(random() * palette.length)])
    const curl = (random() - 0.63) * 0.095,
      bend = (random() - 0.5) * 0.043
    function vertex(t: number, side: number) {
      const spread = 0.041 * Math.sin(Math.PI * t) ** 0.8 * (0.85 + 0.32 * t)
      const ridge = side === 0 ? 0.23 * spread : 0
      const sway = Math.sin(t * Math.PI) * bend
      blade.push(spread * side + sway, 0.151 * t, curl * t * t + ridge)
      const tint = 0.71 + t * 0.36 + (side === 0 ? 0.12 : 0)
      tints.push(base.r * tint, base.g * tint, base.b * tint)
    }
    vertex(0, 0)
    for (let j = 1; j <= 6; j++) {
      for (const side of [-1, 0, 1]) vertex(j / 7, side)
      const left = 3 * j - 2
      if (j === 1) triangles.push(0, left + 1, left, 0, left + 2, left + 1)
      else for (const k of [left, left + 1]) triangles.push(k - 3, k - 2, k, k, k - 2, k + 1)
    }
    vertex(1, 0)
    triangles.push(16, 17, 19, 17, 18, 19)
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(blade, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3))
    geometry.setIndex(triangles)
    geometry.computeVertexNormals()
    geometry.scale(scale, scale, scale)
    geometry.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(vec(0, 1, 0), direction.clone().normalize()),
    )
    geometry.applyQuaternion(
      new THREE.Quaternion().setFromAxisAngle(direction.clone().normalize(), random() * Math.PI * 2),
    )
    const pos = geometry.getAttribute('position')
    for (let i = 0; i < pos.count; i++) {
      const t = i === 0 ? 0 : i === 19 ? 1 : Math.ceil(i / 3) / 7
      pos.setY(i, pos.getY(i) - scale * t * t * 0.046)
    }
    geometry.computeVertexNormals()
    geometry.translate(p.x, p.y, p.z)
    leafParts.push(geometry)
  }
  // Hand-shaped old scaffold, with the crown sweeping left from the main trunk.
  const trunks: [number[], number, number][] = [
    [
      [
        0.48, 0, 0, 0.43, 0.55, 0.01, 0.52, 1.12, -0.02, 0.39, 1.66, 0.02, 0.17, 2.03, 0.0, -0.13, 2.35,
        -0.02, -0.48, 2.64, -0.04, -0.88, 2.92, -0.07,
      ],
      0.19,
      0.035,
    ],
    [
      [0.4, 1.57, 0.02, 0.77, 1.92, -0.03, 1.08, 2.26, -0.08, 1.31, 2.64, -0.1, 1.36, 3.08, -0.14],
      0.095,
      0.025,
    ],
    [
      [
        0.16, 2.03, 0, -0.22, 2.02, 0.16, -0.7, 2.15, 0.24, -1.15, 2.35, 0.2, -1.65, 2.5, 0.12, -1.92,
        2.7, 0.08,
      ],
      0.085,
      0.018,
    ],
    [[-0.13, 2.35, -0.02, -0.38, 2.67, 0.22, -0.6, 3.0, 0.29, -0.72, 3.43, 0.2], 0.065, 0.018],
    [
      [0.76, 1.92, -0.03, 0.96, 2.14, 0.29, 1.29, 2.36, 0.42, 1.69, 2.55, 0.37, 1.93, 2.78, 0.31],
      0.055,
      0.015,
    ],
    [[-0.69, 2.15, 0.24, -0.93, 2.06, 0.49, -1.29, 2.12, 0.53, -1.65, 2.31, 0.44], 0.046, 0.012],
    [
      [0.42, 1.43, 0, 0.3, 1.78, -0.3, -0.01, 2.13, -0.44, -0.38, 2.41, -0.51, -0.68, 2.78, -0.49],
      0.065,
      0.014,
    ],
    [
      [0.5, 1.07, 0, 0.68, 1.37, -0.29, 0.96, 1.59, -0.44, 1.34, 1.85, -0.48, 1.54, 2.19, -0.46],
      0.06,
      0.012,
    ],
    // A lower, gently hanging bough gives the first fruit a clear view through the window.
    [[-0.7, 2.15, 0.24, -0.72, 2.02, 0.36, -0.65, 1.91, 0.43, -0.6, 1.82, 0.48], 0.032, 0.009],
  ]
  // The tree's origin sits slightly above the courtyard paving. Give the trunk
  // a shallow soil bed and radial roots so the two read as one grounded form.
  const soil = new THREE.CylinderGeometry(0.52, 0.58, 0.05, 16)
  soil.scale(1, 1, 0.73)
  soil.translate(0.48, -0.045, 0)
  woodParts.push(paint(soil, new THREE.Color('#5a5141')))
  for (let i = 0; i < 5; i++) {
    const a = (i * Math.PI * 2) / 5
    branch(vec(0.48, 0.08, 0), vec(0.48 + Math.cos(a) * 0.4, -0.02, Math.sin(a) * 0.29), 0.075, 0.012)
  }
  const fruitSites: THREE.Vector3[] = []
  for (const [coords, startRadius, endRadius] of trunks) {
    const points: THREE.Vector3[] = []
    for (let i = 0; i < coords.length; i += 3) points.push(vec(coords[i], coords[i + 1], coords[i + 2]))
    bough(points, startRadius, endRadius)
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i],
        b = points[i + 1]
      if (b.y < 1.85) continue
      // Uneven sprays, deliberately leaving sky between boughs.
      for (let side = 0; side < 2; side++) {
        const base = a.clone().lerp(b, 0.48 + random() * 0.4)
        const sign = side ? 1 : -1
        const tip = base
          .clone()
          .add(vec(sign * (0.16 + random() * 0.2), 0.16 + random() * 0.22, (random() - 0.35) * 0.33))
        branch(base, tip, 0.013, 0.0035)
        for (let j = 0; j < 7; j++) {
          const along = 0.22 + j * 0.12
          const at = base.clone().lerp(tip, along)
          const leafDirection = vec(
            sign * (0.35 + random() * 0.65),
            0.25 + random() * 0.6,
            (random() - 0.5) * 1.2,
          )
          addLeaf(at, leafDirection, 0.78 + random() * 0.65)
          if (j % 2 === 0)
            addLeaf(
              at,
              vec(-leafDirection.x, leafDirection.y * 0.6, -leafDirection.z + 0.25),
              0.72 + random() * 0.55,
            )
        }
      }
    }
  }
  // A few leaves follow the low fruiting twig, keeping it part of the canopy.
  addLeaf(vec(-0.68, 1.94, 0.42), vec(-0.9, 0.3, 0.4), 1.0)
  addLeaf(vec(-0.65, 1.91, 0.43), vec(0.7, 0.45, 0.5), 0.85)
  addLeaf(vec(-0.62, 1.85, 0.47), vec(-0.8, 0.2, -0.3), 0.82)
  // Fruit are hung on foreground-facing twigs for legibility through the window.
  for (const [x, y, z] of [
    [-0.6, 1.72, 0.48],
    [-1.07, 2.27, 0.48],
    [-0.68, 2.47, 0.5],
    [-0.25, 2.67, 0.41],
    [0.16, 2.14, 0.37],
    [0.75, 2.13, 0.38],
    [1.22, 2.35, 0.48],
    [1.68, 2.51, 0.49],
  ]) {
    const site = vec(x, y, z)
    fruitSites.push(site)
    branch(site.clone().add(vec(0, 0.11, -0.04)), site.clone().add(vec(0, 0.04, 0)), 0.009, 0.006)
  }
  const woodGeometry = mergeGeometries(woodParts)!
  const leafGeometry = mergeGeometries(leafParts)!
  for (const part of [...woodParts, ...leafParts]) part.dispose()
  const woodMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })
  if (bark) {
    const map = new THREE.Texture(bark)
    map.colorSpace = THREE.SRGBColorSpace
    map.flipY = false
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.needsUpdate = true
    woodMaterial.map = map
    woodMaterial.color.setRGB(3.7, 4.03, 4.4)
    woodMaterial.bumpMap = map
    woodMaterial.bumpScale = 0.003
  }
  const leafMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.76,
    emissive: 0x374519,
    side: THREE.DoubleSide,
  })
  const wood = new THREE.Mesh(woodGeometry, woodMaterial)
  wood.name = 'wood'
  wood.receiveShadow = true
  const leaves = new THREE.Mesh(leafGeometry, leafMaterial)
  leaves.name = 'leaves'
  leaves.receiveShadow = true
  group.add(wood, leaves)
  // Flattened four-lobed persimmon with a broad calyx, all in the same instanced draw.
  const fruit = new THREE.SphereGeometry(1, 16, 10)
  const pos = fruit.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i)
    const angle = Math.atan2(z, x)
    const lobe = 1 + 0.045 * Math.cos(4 * angle) * (1 - Math.abs(y))
    pos.setXYZ(i, x * 0.1 * lobe, y * 0.078 - 0.006 * (1 - y * y), z * 0.1 * lobe)
  }
  fruit.computeVertexNormals()
  const fruitColor = new THREE.Color('#d7440e')
  paint(fruit, fruitColor)
  const fruitParts: THREE.BufferGeometry[] = [fruit]
  for (let i = 0; i < 4; i++) {
    const sepal = new THREE.SphereGeometry(1, 7, 4)
    sepal.scale(0.029, 0.005, 0.055)
    sepal.translate(0, 0.077, 0.038)
    sepal.rotateY((i * Math.PI) / 2)
    fruitParts.push(paint(sepal, new THREE.Color('#526437')))
  }
  const stem = new THREE.CylinderGeometry(0.004, 0.006, 0.035, 5)
  stem.translate(0, 0.091, 0)
  fruitParts.push(paint(stem, new THREE.Color('#51462f')))
  const fruitGeometry = mergeGeometries(fruitParts)!
  fruitParts.forEach((part) => part.dispose())
  const fruitMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.46,
    color: 0xffffff,
  })
  const fruitMesh = new THREE.InstancedMesh(fruitGeometry, fruitMaterial, 8)
  fruitMesh.name = 'fruit'
  fruitMesh.receiveShadow = true
  fruitMesh.frustumCulled = false
  group.add(fruitMesh)
  const transform = new THREE.Object3D()
  const set = (count: number, sun: number) => {
    const n = THREE.MathUtils.clamp(Number.isFinite(count) ? count : 0, 0, 8)
    const light = THREE.MathUtils.clamp(Number.isFinite(sun) ? sun : 0, 0, 1)
    leafMaterial.emissiveIntensity = 0.055 + light * 0.25
    fruitMaterial.color.setRGB(1, 0.8 + 0.2 * light, 0.74 + 0.26 * light)
    fruitSites.forEach((p, i) => {
      const size = THREE.MathUtils.clamp(n - i, 0, 1)
      transform.position.copy(p)
      transform.rotation.set(0, i * 0.9, ((i % 3) - 1) * 0.12)
      transform.scale.setScalar(size)
      transform.updateMatrix()
      fruitMesh.setMatrixAt(i, transform.matrix)
    })
    fruitMesh.instanceMatrix.needsUpdate = true
  }
  set(0, 0)
  let disposed = false
  return {
    group,
    set,
    dispose() {
      if (disposed) return
      disposed = true
      woodGeometry.dispose()
      leafGeometry.dispose()
      fruitGeometry.dispose()
      woodMaterial.map?.dispose()
      woodMaterial.dispose()
      leafMaterial.dispose()
      fruitMaterial.dispose()
    },
  }
}
