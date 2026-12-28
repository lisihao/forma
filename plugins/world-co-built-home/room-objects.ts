import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { contactFalloff } from '../../src/spatial/daylight'

/** Small, stationary furnishings. All resources created here belong to this mount. */
export function mountDeskDetails(
  root: THREE.Group,
  desk: { x: number; z: number; top: number },
): () => void {
  const group = new THREE.Group()
  group.name = 'home-desk-details'
  root.add(group)
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const mat = (color: number, options: THREE.MeshStandardMaterialParameters = {}) => {
    const value = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...options })
    materials.add(value)
    return value
  }
  const mesh = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    name: string,
    parent: THREE.Object3D = group,
  ) => {
    geometries.add(geometry)
    const value = new THREE.Mesh(geometry, material)
    value.name = name
    value.castShadow = value.receiveShadow = true
    parent.add(value)
    return value
  }
  const block = (
    name: string,
    material: THREE.Material,
    size: [number, number, number],
    at: [number, number, number],
    parent: THREE.Object3D = group,
  ) => {
    const value = mesh(new THREE.BoxGeometry(...size), material, name, parent)
    value.position.set(...at)
    return value
  }
  const cylinder = (
    name: string,
    material: THREE.Material,
    top: number,
    bottom: number,
    height: number,
    at: [number, number, number],
    segments = 24,
  ) => {
    const value = mesh(new THREE.CylinderGeometry(top, bottom, height, segments), material, name)
    value.position.set(...at)
    return value
  }
  const shadowTexture = contactFalloff()
  const shadowMaterial = new THREE.MeshBasicMaterial({
    color: 0x251b13,
    map: shadowTexture,
    transparent: true,
    opacity: 0.57,
    depthWrite: false,
  })
  materials.add(shadowMaterial)
  const shadow = (x: number, y: number, z: number, w: number, d: number) => {
    const value = mesh(new THREE.PlaneGeometry(w, d), shadowMaterial, 'home-object-contact')
    value.rotation.x = -Math.PI / 2
    value.position.set(x, y + 0.0015, z)
    value.castShadow = value.receiveShadow = false
  }
  const top = desk.top
  const cx = desk.x + 0.46,
    cz = desk.z + 0.01
  const green = mat(0x6a8a72, { roughness: 0.2, metalness: 0.06 })
  const lip = mat(0xa7ba9f, { roughness: 0.25 })
  const tea = mat(0x63492f, { roughness: 0.16, metalness: 0.04 })
  const coaster = mat(0x9a7856, { roughness: 0.92 })
  const coasterEdge = mat(0x70553d, { roughness: 0.85 })
  const metal = mat(0xb7ad96, { metalness: 0.76, roughness: 0.24 })
  shadow(cx, top, cz, 0.48, 0.42)
  cylinder('cup-coaster-edge', coasterEdge, 0.15, 0.15, 0.012, [cx, top + 0.006, cz], 36)
  cylinder('cup-coaster', coaster, 0.141, 0.141, 0.005, [cx, top + 0.014, cz], 36)
  // Both sides of the ceramic lip are modeled, so the tea sits inside the cup.
  const profile = [
    [0.001, 0],
    [0.053, 0],
    [0.063, 0.008],
    [0.078, 0.047],
    [0.085, 0.112],
    [0.083, 0.121],
    [0.077, 0.121],
    [0.074, 0.11],
    [0.069, 0.052],
    [0.054, 0.016],
    [0.001, 0.016],
  ].map(([r, y]) => new THREE.Vector2(r, y))
  const cup = mesh(new THREE.LatheGeometry(profile, 36), green, 'glazed-tea-cup')
  cup.position.set(cx, top + 0.017, cz)
  const rim = mesh(new THREE.TorusGeometry(0.08, 0.003, 8, 36), lip, 'cup-lip')
  rim.rotation.x = Math.PI / 2
  rim.position.set(cx, top + 0.137, cz)
  cylinder('tea-surface', tea, 0.073, 0.073, 0.002, [cx, top + 0.122, cz], 32)
  const handle = mesh(new THREE.TorusGeometry(0.043, 0.009, 10, 32), green, 'cup-handle')
  handle.position.set(cx + 0.096, top + 0.078, cz)
  const spoon = new THREE.Group()
  spoon.name = 'tea-spoon'
  spoon.position.set(cx + 0.21, top + 0.018, cz + 0.1)
  spoon.rotation.y = -0.38
  group.add(spoon)
  block('spoon-handle', metal, [0.018, 0.005, 0.17], [0, 0.004, 0], spoon)
  const bowl = mesh(new THREE.SphereGeometry(1, 16, 10), metal, 'spoon-bowl', spoon)
  bowl.scale.set(0.024, 0.006, 0.037)
  bowl.position.set(0, 0.006, -0.095)

  const pages = mat(0xd6c9ad, { roughness: 0.96 })
  const pageLine = mat(0xa79c87, { roughness: 0.98 })
  const gold = mat(0xb19a70, { metalness: 0.62, roughness: 0.45 })
  const ink = mat(0x3d5149)
  const umber = mat(0x81664e)
  const book = (
    x: number,
    y: number,
    z: number,
    angle: number,
    cover: THREE.Material,
    w: number,
    d: number,
    h: number,
  ) => {
    const g = new THREE.Group()
    g.name = 'home-book'
    g.position.set(x, y, z)
    g.rotation.y = angle
    group.add(g)
    block('book-pages', pages, [w - 0.014, h - 0.012, d - 0.012], [0.005, h / 2, 0], g)
    block('book-cover-top', cover, [w, 0.009, d], [0, h - 0.004, 0], g)
    block('book-cover-bottom', cover, [w, 0.009, d], [0, 0.004, 0], g)
    block('book-spine', cover, [0.015, h, d], [-w / 2 + 0.007, h / 2, 0], g)
    for (const zz of [-d * 0.35, d * 0.35])
      block('book-spine-gilt', gold, [0.016, 0.004, 0.012], [-w / 2 + 0.007, h * 0.6, zz], g)
    for (let i = 1; i <= 3; i++)
      block(
        'book-page-edge',
        pageLine,
        [0.001, 0.001, d - 0.035],
        [w / 2 - 0.006, 0.01 + ((h - 0.02) * i) / 4, 0],
        g,
      )
    // Fine cover tooling suggests a personal volume without invented lettering.
    for (const zz of [-d * 0.32, d * 0.32])
      block('book-cover-gilt', gold, [w * 0.67, 0.0008, 0.002], [0, h + 0.0005, zz], g)
  }
  const bx = desk.x - 0.1,
    bz = desk.z + 0.28
  shadow(bx, top, bz, 0.58, 0.48)
  book(bx, top + 0.003, bz, -0.08, ink, 0.37, 0.29, 0.055)
  book(bx + 0.026, top + 0.059, bz - 0.012, 0.12, umber, 0.32, 0.25, 0.042)
  const paper = mat(0xe1d7bd)
  const note = block('paper-note', paper, [0.17, 0.002, 0.12], [bx + 0.02, top + 0.103, bz - 0.01])
  note.rotation.y = -0.17
  const pencil = mat(0x8f6b4d, { roughness: 0.55 })
  const pen = cylinder('pencil', pencil, 0.005, 0.005, 0.18, [bx + 0.08, top + 0.111, bz - 0.02], 8)
  pen.rotation.set(Math.PI / 2, 0, -0.32)

  // A restrained branch arrangement stands beyond the desk, away from the hook.
  const px = 4.66,
    pz = 0.74
  const ceramic = mat(0x958c7d, { roughness: 0.43 })
  const soil = mat(0x423a2e)
  const twig = mat(0x665b46)
  const leafA = mat(0x637765, { side: THREE.DoubleSide })
  const leafB = mat(0x85917b, { side: THREE.DoubleSide })
  shadow(px, 0, pz, 0.55, 0.5)
  const vesselProfile = [
    [0.001, 0],
    [0.14, 0],
    [0.18, 0.035],
    [0.19, 0.17],
    [0.16, 0.31],
    [0.13, 0.34],
    [0.12, 0.335],
    [0.15, 0.29],
    [0.001, 0.29],
  ].map(([r, y]) => new THREE.Vector2(r, y))
  const vessel = mesh(new THREE.LatheGeometry(vesselProfile, 32), ceramic, 'branch-ceramic-pot')
  vessel.position.set(px, 0, pz)
  cylinder('plant-soil', soil, 0.137, 0.137, 0.004, [px, 0.307, pz])
  const leaves: THREE.BufferGeometry[][] = [[], []]
  const branches: THREE.BufferGeometry[] = []
  for (let i = 0; i < 11; i++) {
    const angle = i * 2.399
    const radius = 0.17 + (i % 3) * 0.065
    const x = px + Math.cos(angle) * radius,
      z = pz + Math.sin(angle) * radius * 0.62
    const y = 1.12 + (i % 4) * 0.16
    const start = new THREE.Vector3(px, 0.3, pz)
    const end = new THREE.Vector3(x, y, z)
    const control = new THREE.Vector3(
      px + Math.cos(angle) * radius * 0.24,
      0.74,
      pz + Math.sin(angle) * radius * 0.2,
    )
    const branch = new THREE.QuadraticBezierCurve3(start, control, end)
    branches.push(new THREE.TubeGeometry(branch, 8, 0.0045, 5, false))
    for (let j = 0; j < 3; j++) {
      // Each blade grows out of a point on the branch. Fold it along the
      // midrib and let the tip droop, including when seen edge-on.
      const base = branch.getPoint(1 - j * 0.135)
      const leaf = new THREE.PlaneGeometry(1, 1, 4, 8)
      const vertices = leaf.attributes.position
      const length = 0.245 + (i % 3) * 0.023 - j * 0.015
      for (let k = 0; k < vertices.count; k++) {
        const t = vertices.getY(k) + 0.5
        const across = vertices.getX(k) * 2
        const width = Math.sin(Math.PI * t) ** 0.77 * (0.053 + 0.005 * (i % 3))
        vertices.setXYZ(k, across * width, length * t, width * Math.abs(across) * 0.32 + 0.09 * t ** 2)
      }
      leaf.computeVertexNormals()
      leaf.rotateX(0.28 + j * 0.37 + (i % 4) * 0.085)
      leaf.rotateY(Math.PI / 2 - angle + j * 2.22)
      leaf.translate(base.x, base.y, base.z)
      leaves[(i + j) % 2].push(leaf)
    }
  }
  const batch = (parts: THREE.BufferGeometry[], material: THREE.Material, name: string) => {
    const merged = mergeGeometries(parts)
    parts.forEach((part) => part.dispose())
    if (!merged) throw Error('Unable to assemble home plant geometry')
    return mesh(merged, material, name)
  }
  batch(branches, twig, 'plant-branches')
  batch(leaves[0], leafA, 'plant-leaves-deep')
  batch(leaves[1], leafB, 'plant-leaves-soft')
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    group.removeFromParent()
    geometries.forEach((geometry) => geometry.dispose())
    materials.forEach((material) => material.dispose())
    shadowTexture.dispose()
  }
}
