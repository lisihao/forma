import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** A deck whose cargo surface is at y=0. Cargo, water, ground and lighting are supplied by the caller. */
export function makeDeck(site: 'vessel' | 'yard' | 'rail', columns: number): THREE.Group {
  if (!Number.isInteger(columns) || columns < 2 || columns > 5) {
    throw new RangeError('Deck columns must be an integer from 2 to 5')
  }
  const root = new THREE.Group()
  root.name = `${site}-deck`
  const half = (columns * 6.55) / 2
  const materials = {
    navy: new THREE.MeshStandardMaterial({ color: 0x192f3c, metalness: 0.55, roughness: 0.65 }),
    red: new THREE.MeshStandardMaterial({ color: 0x713b30, metalness: 0.35, roughness: 0.82 }),
    deck: new THREE.MeshStandardMaterial({ color: 0x667b71, metalness: 0.28, roughness: 0.88 }),
    edge: new THREE.MeshStandardMaterial({ color: 0x354b4d, metalness: 0.55, roughness: 0.7 }),
    white: new THREE.MeshStandardMaterial({ color: 0xd8dcd5, metalness: 0.2, roughness: 0.68 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x202c31, metalness: 0.45, roughness: 0.72 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x405c68, metalness: 0.7, roughness: 0.22 }),
    yellow: new THREE.MeshStandardMaterial({ color: 0xd8ac49, metalness: 0.3, roughness: 0.62 }),
    orange: new THREE.MeshStandardMaterial({ color: 0xb95b36, metalness: 0.15, roughness: 0.75 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x8e9c96, metalness: 0.65, roughness: 0.58 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0x777b72, roughness: 0.95 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x252b29, roughness: 0.95 }),
  }
  type MaterialKey = keyof typeof materials
  const pieces = new Map<MaterialKey, THREE.BufferGeometry[]>()
  function add(key: MaterialKey, geometry: THREE.BufferGeometry, x: number, y: number, z: number) {
    if (geometry.index) {
      const nonIndexed = geometry.toNonIndexed()
      geometry.dispose()
      geometry = nonIndexed
    }
    geometry.translate(x, y, z)
    const list = pieces.get(key) ?? []
    list.push(geometry)
    pieces.set(key, list)
  }
  function box(key: MaterialKey, x: number, y: number, z: number, w: number, h: number, d: number) {
    add(key, new THREE.BoxGeometry(w, h, d), x, y, z)
  }
  function cylinder(
    key: MaterialKey,
    x: number,
    y: number,
    z: number,
    radius: number,
    height: number,
    segments = 12,
    rotateZ = 0,
  ) {
    const geometry = new THREE.CylinderGeometry(radius, radius, height, segments)
    geometry.rotateZ(rotateZ)
    add(key, geometry, x, y, z)
  }
  function rail(x1: number, x2: number, z: number, base: number, key: MaterialKey = 'steel') {
    const count = Math.max(1, Math.ceil((x2 - x1) / 1.45))
    for (let i = 0; i <= count; i++) {
      cylinder(key, x1 + ((x2 - x1) * i) / count, base + 0.48, z, 0.035, 0.96, 8)
    }
    for (const height of [0.48, 0.96]) {
      cylinder(key, (x1 + x2) / 2, base + height, z, 0.027, x2 - x1, 8, Math.PI / 2)
    }
  }
  // A horizontal, tapered hull section, described in the x/z plane.
  function hull(key: MaterialKey, points: [number, number][], bottom: number, height: number) {
    const shape = new THREE.Shape()
    shape.moveTo(points[0][0], points[0][1])
    points.slice(1).forEach(([x, z]) => shape.lineTo(x, z))
    shape.closePath()
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, steps: 1 })
    geometry.rotateX(-Math.PI / 2)
    add(key, geometry, 0, bottom, 0)
  }
  if (site === 'vessel') {
    const stern = -half - 5.4
    const bow = half + 4.2
    const outline: [number, number][] = [
      [stern + 0.7, -2.75],
      [stern + 1.4, -3.48],
      [half + 0.4, -3.48],
      [half + 2.2, -2.8],
      [bow, -0.35],
      [bow, 0.35],
      [half + 2.2, 2.8],
      [half + 0.4, 3.48],
      [stern + 1.4, 3.48],
      [stern + 0.7, 2.75],
    ]
    const lower: [number, number][] = outline.map(([x, z]) => [x, z * 0.9])
    hull('red', lower, -2.2, 0.72)
    hull('navy', outline, -1.48, 1.32)
    hull('deck', outline, -0.16, 0.16)
    // Fine boot stripe and protective rubbing strakes run along the straight midships sides.
    for (const side of [-1, 1]) {
      box(
        'white',
        (stern + 1.4 + half + 0.4) / 2,
        -1.43,
        side * 3.485,
        half + 0.4 - (stern + 1.4),
        0.055,
        0.025,
      )
      box(
        'edge',
        (stern + 1.4 + half + 0.4) / 2,
        -0.33,
        side * 3.5,
        half + 0.4 - (stern + 1.4),
        0.1,
        0.07,
      )
      rail(-half - 0.15, half + 0.65, side * 3.34, 0, 'white')
      // Low edge fittings and fairleads are outside the reserved cargo footprint.
      for (let x = -half + 1; x < half; x += 6.55) {
        box('yellow', x, 0.035, side * 3.11, 0.42, 0.07, 0.13)
        box('dark', x + 0.7, -0.65, side * 3.49, 0.85, 0.13, 0.05)
      }
    }
    // A compact working forecastle and paired bollards.
    for (const x of [half + 1.15, half + 2.3]) {
      for (const z of [-1.1, 1.1]) {
        box('dark', x, 0.07, z, 0.55, 0.14, 0.48)
        for (const dx of [-0.16, 0.16]) cylinder('dark', x + dx, 0.27, z, 0.1, 0.42)
        box('yellow', x, 0.49, z, 0.52, 0.06, 0.2)
      }
    }
    box('white', half + 1.15, 0.16, 0, 1.15, 0.32, 1.0)
    cylinder('steel', half + 1.15, 0.45, 0, 0.26, 0.3)
    // Accommodation block is entirely abaft the cargo area.
    const cx = -half - 2.75
    box('white', cx, 0.76, 0, 4.45, 1.52, 5.35)
    box('edge', cx, 1.56, 0, 4.62, 0.12, 5.5)
    box('white', cx - 0.15, 2.28, 0, 4.0, 1.35, 4.9)
    box('edge', cx - 0.15, 2.99, 0, 4.22, 0.1, 5.08)
    box('white', cx - 0.25, 3.62, 0, 3.7, 1.16, 4.55)
    box('white', cx - 0.25, 4.23, 0, 3.95, 0.12, 4.9)
    box('dark', cx - 0.25, 4.32, 0, 3.8, 0.08, 4.7)
    // Window bands on the bridge and individual glazed cabin windows.
    for (const side of [-1, 1]) {
      for (const x of [cx - 1.55, cx - 0.85, cx - 0.15, cx + 0.55, cx + 1.25]) {
        box('glass', x, 3.7, side * 2.281, 0.57, 0.62, 0.035)
        box('white', x, 3.31, side * 2.305, 0.61, 0.04, 0.06)
      }
      for (const x of [cx - 1.45, cx - 0.48, cx + 0.49, cx + 1.46]) {
        for (const y of [0.91, 2.34])
          box('glass', x, y, side * (y < 2 ? 2.681 : 2.456), 0.53, 0.47, 0.03)
      }
      // Orange lifebuoy and its pale centre, attached to the accommodation side.
      const ring = new THREE.TorusGeometry(0.3, 0.065, 8, 20)
      add('orange', ring, cx + 1.2, 1.95, side * 2.53)
      rail(cx - 2.05, cx + 1.95, side * 2.55, 3.04, 'white')
      box('yellow', cx - 1.15, 0.1, side * 2.99, 0.85, 0.2, 0.34)
    }
    for (const z of [-1.65, -0.83, 0, 0.83, 1.65]) {
      box('glass', cx + 1.606, 3.69, z, 0.035, 0.63, 0.68)
    }
    // Radar mast, signal yard, aerials and funnel.
    box('white', cx - 0.65, 4.6, 0, 0.85, 0.48, 1.1)
    cylinder('steel', cx - 0.65, 5.43, 0, 0.07, 1.6)
    cylinder('white', cx - 0.65, 5.88, 0, 0.04, 2.1, 10, Math.PI / 2)
    box('white', cx - 0.65, 6.26, 0, 1.15, 0.09, 0.18)
    cylinder('yellow', cx - 0.65, 6.37, 0, 0.09, 0.15)
    cylinder('steel', cx + 0.55, 4.94, 1.45, 0.035, 1.3, 8)
    box('orange', cx - 1.55, 4.65, -1.4, 0.52, 0.7, 0.7)
    box('dark', cx - 1.55, 5.02, -1.4, 0.55, 0.08, 0.74)
  } else if (site === 'yard') {
    box('concrete', 0, -0.26, 0, half * 2 + 1.0, 0.52, 7.1)
    box('edge', 0, -0.52, 0, half * 2 + 1.1, 0.12, 7.2)
    for (const side of [-1, 1]) {
      box('yellow', 0, -0.025, side * 3.18, half * 2 + 0.3, 0.05, 0.1)
      for (let x = -half + 0.8; x < half; x += 3.2) {
        box('concrete', x, -1, side * 2.65, 0.7, 0.96, 0.8)
      }
    }
  } else {
    box('deck', 0, -0.11, 0, half * 2 + 0.9, 0.22, 6.25)
    box('edge', 0, -0.37, 0, half * 2 + 1.1, 0.3, 6.4)
    for (const side of [-1, 1]) {
      box('yellow', 0, -0.045, side * 3.05, half * 2 + 0.65, 0.09, 0.1)
      box('dark', 0, -0.63, side * 2.35, half * 2 + 0.9, 0.25, 0.25)
      for (const x of [-half + 2.0, half - 2.0]) {
        box('dark', x, -0.84, side * 2.35, 2.2, 0.34, 0.3)
        for (const dx of [-0.65, 0.65]) {
          const wheel = new THREE.CylinderGeometry(0.4, 0.4, 0.22, 20)
          wheel.rotateX(Math.PI / 2)
          add('dark', wheel, x + dx, -1.08, side * 2.4)
          const hub = new THREE.CylinderGeometry(0.14, 0.14, 0.24, 16)
          hub.rotateX(Math.PI / 2)
          add('steel', hub, x + dx, -1.08, side * 2.4)
        }
      }
      box('steel', 0, -1.43, side * 2.4, half * 2 + 1.2, 0.1, 0.16)
    }
    for (const x of [-half - 0.75, half + 0.75]) {
      box('dark', x, -0.45, 0, 0.65, 0.3, 0.38)
      cylinder('steel', x, -0.45, 0, 0.13, 0.95, 12, Math.PI / 2)
    }
  }
  for (const [key, geometries] of pieces) {
    const merged = mergeGeometries(geometries)
    for (const geometry of geometries) geometry.dispose()
    if (!merged) throw new Error(`Could not merge ${site} ${key} geometry`)
    const mesh = new THREE.Mesh(merged, materials[key])
    mesh.name = `${site}-${key}`
    mesh.castShadow = true
    mesh.receiveShadow = true
    root.add(mesh)
  }
  // Materials that did not receive geometry are not owned by the returned group.
  for (const key of Object.keys(materials) as MaterialKey[]) {
    if (!pieces.has(key)) materials[key].dispose()
  }
  return root
}
