import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { contactFalloff } from '../../src/spatial/daylight'

/** A compact walnut and linen chair; all resources belong to this mount. */
export function mountReadingChair(root: THREE.Group): () => void {
  const group = new THREE.Group()
  group.name = 'reading-chair'
  group.position.set(0.82, 0, 1.45)
  // The front (+Z) turns gently towards the desk on the right.
  group.rotation.y = 0.28
  root.add(group)
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  const add = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    name: string,
    parent: THREE.Object3D = group,
  ) => {
    geometries.add(geometry)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  const standard = (options: THREE.MeshStandardMaterialParameters) => {
    const material = new THREE.MeshStandardMaterial(options)
    materials.add(material)
    return material
  }
  // Low-contrast, tileable grain gives the walnut some depth at close range.
  const grainPixels = new Uint8Array(64 * 64 * 4)
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const wave = Math.sin((x * 4 * Math.PI) / 64 + 0.55 * Math.sin((y * 2 * Math.PI) / 64))
      const fine = Math.sin((x * 14 * Math.PI) / 64 + 0.3 * Math.sin((y * 4 * Math.PI) / 64))
      const value = Math.round(229 + wave * 9 + fine * 4)
      grainPixels.set([value, value - 3, value - 6, 255], (y * 64 + x) * 4)
    }
  const grain = new THREE.DataTexture(grainPixels, 64, 64)
  grain.colorSpace = THREE.SRGBColorSpace
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping
  grain.repeat.set(2, 1)
  grain.magFilter = THREE.LinearFilter
  grain.minFilter = THREE.LinearMipmapLinearFilter
  grain.generateMipmaps = true
  grain.needsUpdate = true
  textures.add(grain)
  const walnut = standard({ color: 0x71472f, roughness: 0.53, map: grain })
  const edge = standard({ color: 0x99866d, roughness: 0.96 })
  // A tiny deterministic woven color/bump tile remains visible without image assets.
  const pixels = new Uint8Array(64 * 64 * 4)
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      const thread = (x % 4 === 0 ? 7 : 0) + (y % 4 === 0 ? 5 : 0)
      const fleck = ((x * 17 + y * 29 + x * y * 3) % 13) - 6
      const v = 218 + thread + fleck
      const i = (y * 64 + x) * 4
      pixels.set([v, v - 4, v - 11, 255], i)
    }
  const weave = new THREE.DataTexture(pixels, 64, 64)
  weave.colorSpace = THREE.SRGBColorSpace
  weave.wrapS = weave.wrapT = THREE.RepeatWrapping
  weave.repeat.set(5, 5)
  weave.magFilter = THREE.LinearFilter
  weave.minFilter = THREE.LinearMipmapLinearFilter
  weave.generateMipmaps = true
  weave.needsUpdate = true
  textures.add(weave)
  const linen = standard({
    color: 0xd6c8ad,
    roughness: 0.98,
    map: weave,
    bumpMap: weave,
    bumpScale: 0.003,
  })
  const rounded = (
    name: string,
    size: [number, number, number],
    radius: number,
    material: THREE.Material,
    position: [number, number, number],
    parent: THREE.Object3D = group,
  ) => {
    const mesh = add(new RoundedBoxGeometry(...size, 3, radius), material, name, parent)
    mesh.position.set(...position)
    return mesh
  }
  const beam = (
    name: string,
    start: THREE.Vector3,
    end: THREE.Vector3,
    topRadius: number,
    bottomRadius: number,
  ) => {
    const direction = new THREE.Vector3().subVectors(end, start)
    const mesh = add(
      new THREE.CylinderGeometry(topRadius, bottomRadius, direction.length(), 12),
      walnut,
      name,
    )
    mesh.position.copy(start).add(end).multiplyScalar(0.5)
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
  }
  // Inclined, tapered legs run slightly into the rug so their feet stay grounded.
  for (const side of [-1, 1])
    for (const front of [-1, 1]) {
      beam(
        'chair-leg',
        new THREE.Vector3(side * 0.35, 0.02, front * 0.31),
        new THREE.Vector3(side * 0.31, 0.31, front * 0.265),
        0.037,
        0.024,
      )
    }
  rounded('chair-seat-frame', [0.68, 0.075, 0.64], 0.025, walnut, [0, 0.3075, 0])
  rounded('chair-seat-cushion', [0.65, 0.14, 0.64], 0.065, linen, [0, 0.405, 0.015])
  // Explicit lines and circular-arc cubics follow the rounded-box contour;
  // unlike a spline through sparse corners, straight runs cannot overshoot.
  const piping = (
    name: string,
    halfWidth: number,
    halfHeight: number,
    radius: number,
    point: (x: number, y: number) => THREE.Vector3,
    parent: THREE.Object3D = group,
  ) => {
    const curve = new THREE.CurvePath<THREE.Vector3>()
    const k = 0.5522847498
    const line = (x1: number, y1: number, x2: number, y2: number) =>
      curve.add(new THREE.LineCurve3(point(x1, y1), point(x2, y2)))
    const arc = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x3: number,
      y3: number,
      x4: number,
      y4: number,
    ) =>
      curve.add(new THREE.CubicBezierCurve3(point(x1, y1), point(x2, y2), point(x3, y3), point(x4, y4)))
    const w = halfWidth,
      h = halfHeight,
      r = radius,
      c = k * r
    line(-w + r, -h, w - r, -h)
    arc(w - r, -h, w - r + c, -h, w, -h + r - c, w, -h + r)
    line(w, -h + r, w, h - r)
    arc(w, h - r, w, h - r + c, w - r + c, h, w - r, h)
    line(w - r, h, -w + r, h)
    arc(-w + r, h, -w + r - c, h, -w, h - r + c, -w, h - r)
    line(-w, h - r, -w, -h + r)
    arc(-w, -h + r, -w, -h + r - c, -w + r - c, -h, -w + r, -h)
    return add(new THREE.TubeGeometry(curve, 80, 0.0035, 6, true), edge, name, parent)
  }
  // At y = 0.45, intersect the 0.065 m corner radius analytically.
  const seatRadius = Math.sqrt(0.065 ** 2 - 0.04 ** 2)
  piping(
    'seat-piping',
    0.26 + seatRadius,
    0.255 + seatRadius,
    seatRadius,
    (x, z) => new THREE.Vector3(x, 0.45, z + 0.015),
  )
  const back = new THREE.Group()
  back.name = 'chair-back'
  back.position.set(0, 0.63, -0.285)
  back.rotation.x = -0.17
  group.add(back)
  rounded('chair-back-cushion', [0.65, 0.56, 0.14], 0.065, linen, [0, 0, 0], back)
  // At z = 0.052, intersect the same rounded-box radius on the front.
  const backRadius = Math.sqrt(0.065 ** 2 - 0.047 ** 2)
  piping(
    'back-piping',
    0.26 + backRadius,
    0.215 + backRadius,
    backRadius,
    (x, y) => new THREE.Vector3(x, y, 0.052),
    back,
  )
  // One unbroken tube turns through each arm, front support and lower side.
  // Rounded caps eliminate exposed tube cuts at the back ends.
  for (const side of [-1, 1]) {
    const points = [
      new THREE.Vector3(side * 0.345, 0.81, -0.335),
      new THREE.Vector3(side * 0.365, 0.67, -0.32),
      new THREE.Vector3(side * 0.38, 0.605, -0.22),
      new THREE.Vector3(side * 0.38, 0.585, 0.08),
      new THREE.Vector3(side * 0.37, 0.575, 0.26),
      new THREE.Vector3(side * 0.36, 0.53, 0.304),
      new THREE.Vector3(side * 0.345, 0.33, 0.27),
      new THREE.Vector3(side * 0.32, 0.3, 0.03),
      new THREE.Vector3(side * 0.31, 0.31, -0.265),
      new THREE.Vector3(side * 0.345, 0.65, -0.32),
    ]
    add(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 48, 0.025, 10),
      walnut,
      'chair-side-frame',
    )
    for (const endpoint of [points[0], points[points.length - 1]]) {
      const cap = add(new THREE.SphereGeometry(0.025, 12, 8), walnut, 'chair-frame-cap')
      cap.position.copy(endpoint)
    }
  }
  const falloff = contactFalloff()
  textures.add(falloff)
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x241a12,
    map: falloff,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  })
  materials.add(shadowMat)
  const shadow = add(new THREE.PlaneGeometry(1.13, 1.05), shadowMat, 'chair-contact-shadow')
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.0245
  shadow.castShadow = shadow.receiveShadow = false
  // Local soft footprints reinforce contact at the four small tapered feet.
  const footShadowMat = new THREE.MeshBasicMaterial({
    color: 0x241a12,
    map: falloff,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  })
  materials.add(footShadowMat)
  const footShadowGeometry = new THREE.PlaneGeometry(0.15, 0.15)
  for (const side of [-1, 1])
    for (const front of [-1, 1]) {
      const footShadow = add(footShadowGeometry, footShadowMat, 'chair-foot-contact')
      footShadow.rotation.x = -Math.PI / 2
      footShadow.position.set(side * 0.35, 0.025, front * 0.31)
      footShadow.castShadow = footShadow.receiveShadow = false
    }
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    group.removeFromParent()
    geometries.forEach((geometry) => geometry.dispose())
    materials.forEach((material) => material.dispose())
    textures.forEach((texture) => texture.dispose())
  }
}
