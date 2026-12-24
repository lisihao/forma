import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/** A self-contained, 20-foot freight container. Dimensions are in metres. */
export function makeContainer(item: {
  id: string
  name: string
  massT: number
  rank: number
  color: string
}): THREE.Group {
  const group = new THREE.Group()
  const paint = new THREE.MeshStandardMaterial({ color: item.color, roughness: 0.76, metalness: 0.38 })
  const edge = new THREE.MeshStandardMaterial({
    color: new THREE.Color(item.color).multiplyScalar(0.72),
    roughness: 0.65,
    metalness: 0.55,
  })
  const hardware = new THREE.MeshStandardMaterial({ color: 0x747d7b, roughness: 0.43, metalness: 0.82 })
  const painted: THREE.BufferGeometry[] = []
  const framing: THREE.BufferGeometry[] = []
  const fittings: THREE.BufferGeometry[] = []

  function box(
    list: THREE.BufferGeometry[],
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
  ) {
    const geometry = new THREE.BoxGeometry(width, height, depth).toNonIndexed()
    geometry.deleteAttribute('uv')
    geometry.translate(x, y, z)
    list.push(geometry)
  }

  // The inset shell and the raised, trapezoidal corrugations are separate surfaces.
  box(painted, 5.88, 2.37, 2.3, 0, 1.295, 0)
  function sideRib(x: number, side: number) {
    const half = 0.074
    const top = 0.043
    const z0 = side * 1.15
    const z1 = side * 1.198
    const y0 = 0.14
    const y1 = 2.45
    const points = [x - half, z0, x - top, z1, x + top, z1, x + half, z0]
    const vertices: number[] = []
    for (let i = 0; i < 3; i++) {
      const a = i * 2
      const b = a + 2
      const p = [
        points[a],
        y0,
        points[a + 1],
        points[b],
        y0,
        points[b + 1],
        points[b],
        y1,
        points[b + 1],
        points[a],
        y1,
        points[a + 1],
      ]
      vertices.push(
        ...p.slice(0, 3),
        ...p.slice(3, 6),
        ...p.slice(6, 9),
        ...p.slice(0, 3),
        ...p.slice(6, 9),
        ...p.slice(9, 12),
      )
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
    geometry.computeVertexNormals()
    if (side < 0) {
      const positions = geometry.getAttribute('position')
      for (let i = 0; i < positions.count; i += 3) {
        for (let axis = 0; axis < 3; axis++) {
          const a = positions.getComponent(i + 1, axis)
          positions.setComponent(i + 1, axis, positions.getComponent(i + 2, axis))
          positions.setComponent(i + 2, axis, a)
        }
      }
      geometry.computeVertexNormals()
    }
    painted.push(geometry)
  }
  for (let x = -2.78; x <= 2.78; x += 0.205) {
    sideRib(x, 1)
    sideRib(x, -1)
  }
  // Roof cross-ribs give the top a distinct pressed-steel surface.
  for (let x = -2.78; x <= 2.78; x += 0.205) box(painted, 0.075, 0.025, 2.25, x, 2.4925, 0)
  for (const x of [-2.97, 2.97]) {
    for (const z of [-1.16, 1.16]) box(framing, 0.12, 2.59, 0.12, x, 1.295, z)
    for (const y of [0.06, 2.53]) box(framing, 0.12, 0.12, 2.44, x, y, 0)
  }
  for (const z of [-1.16, 1.16]) {
    for (const y of [0.06, 2.53]) box(framing, 5.82, 0.12, 0.12, 0, y, z)
  }
  // Door leaves, seam, locking rods, bearing brackets, hinges and latch handles.
  for (const z of [-0.57, 0.57]) {
    box(painted, 0.035, 2.32, 1.12, 2.9575, 1.295, z)
    for (let dz = -0.45; dz <= 0.45; dz += 0.18) box(painted, 0.018, 2.22, 0.055, 2.984, 1.295, z + dz)
  }
  box(framing, 0.04, 2.32, 0.035, 2.985, 1.295, 0)
  for (const z of [-0.85, -0.29, 0.29, 0.85]) {
    box(fittings, 0.025, 2.12, 0.025, 3.012, 1.29, z)
    for (const y of [0.3, 0.7, 1.83, 2.29]) box(fittings, 0.035, 0.045, 0.07, 3.01, y, z)
    box(fittings, 0.035, 0.035, 0.24, 3.01, 1.05, z + (z < 0 ? 0.1 : -0.1))
  }
  for (const z of [-1.075, 1.075])
    for (const y of [0.38, 1.1, 1.78, 2.25]) box(fittings, 0.045, 0.12, 0.085, 3.0075, y, z)
  for (const x of [-2.97, 2.97])
    for (const y of [0.075, 2.515])
      for (const z of [-1.16, 1.16]) {
        box(fittings, 0.12, 0.15, 0.12, x, y, z)
      }

  function addMerged(geometries: THREE.BufferGeometry[], material: THREE.Material) {
    const merged = mergeGeometries(geometries)
    for (const geometry of geometries) geometry.dispose()
    if (!merged) throw new Error('Could not assemble container geometry')
    group.add(new THREE.Mesh(merged, material))
  }
  addMerged(painted, paint)
  addMerged(framing, edge)
  addMerged(fittings, hardware)

  // One generated atlas is owned by this instance and can be disposed with it.
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D is required for container markings')
  ctx.scale(0.5, 0.5)
  const color = new THREE.Color(item.color)
  const ink = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722 > 0.32 ? '#17262a' : '#f4f3e9'
  // Keep the actual identifier intact; canvas scales long identifiers to fit.
  const id = item.id.replace(/[\x00-\x1f\x7f]/g, '').trim() || '—'
  const mass = Number.isFinite(item.massT) ? Math.max(0, item.massT).toFixed(1) : '--'
  const batch = Number.isFinite(item.rank) ? String(item.rank) : '--'
  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.font = '700 305px sans-serif'
  ctx.fillText(id, 1024, 300, 1800)
  ctx.font = '600 62px monospace'
  ctx.fillText(`CARGO ${mass} T    /    BATCH ${batch}`, 1024, 398, 1750)
  ctx.fillRect(330, 437, 1388, 5)
  ctx.textAlign = 'left'
  ctx.font = '700 100px monospace'
  ctx.fillText(id, 100, 655, 1200)
  ctx.font = '600 49px monospace'
  ctx.fillText('22G1    CARGO WEIGHT', 100, 735)
  ctx.fillText(`${mass} T     BATCH ${batch}`, 100, 800)
  ctx.fillText('CAUTION  LOCKING BARS', 100, 925)
  ctx.strokeStyle = ink
  ctx.lineWidth = 8
  ctx.strokeRect(1490, 570, 390, 310)
  ctx.font = '700 55px sans-serif'
  ctx.fillText('SAFETY', 1540, 660)
  ctx.font = '600 35px sans-serif'
  ctx.fillText('KEEP CLEAR', 1525, 730)
  ctx.fillText('OF DOORS', 1535, 785)
  // Small deterministic scuffs sit in the paint film, not as floating geometry.
  let seed = Array.from(item.id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 2166136261)
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  // Irregular fine chips and rain streaks break up the even factory finish.
  ctx.strokeStyle = 'rgba(31, 38, 35, 0.22)'
  ctx.lineWidth = 2
  for (let i = 0; i < 220; i++) {
    const x = 35 + random() * 1978
    const y = 12 + random() * 478
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + 3 + random() * 22, y + random() * 2)
    ctx.stroke()
  }
  ctx.strokeStyle = 'rgba(37, 42, 36, 0.10)'
  ctx.lineWidth = 3
  for (let i = 0; i < 75; i++) {
    const x = 35 + random() * 1978
    const y = 18 + random() * 340
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + random() * 2, y + 12 + random() * 75)
    ctx.stroke()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  const labelMaterial = new THREE.MeshStandardMaterial({
    map: texture,
    transparent: true,
    roughness: 0.85,
    metalness: 0.05,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const labels: THREE.BufferGeometry[] = []
  function label(
    width: number,
    height: number,
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    lower: boolean,
  ) {
    const geometry = new THREE.PlaneGeometry(width, height)
    const uv = geometry.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 0.5 + (lower ? 0 : 0.5))
    geometry.rotateX(rx)
    geometry.rotateY(ry)
    geometry.translate(x, y, z)
    labels.push(geometry)
  }
  label(5.35, 1.65, 0, 1.42, 1.201, 0, 0, false)
  label(5.35, 1.65, 0, 1.42, -1.201, 0, Math.PI, false)
  label(5.35, 1.65, 0, 2.507, 0, -Math.PI / 2, 0, false)
  label(1.92, 0.88, 3.029, 1.75, 0, 0, Math.PI / 2, true)
  addMerged(labels, labelMaterial)
  return group
}
