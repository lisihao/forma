import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { decodeMesh } from '../catalogue/assets'
import { createInterior, type InteriorFinish } from './room-interior'
import type { Room } from './floor'

export type BayAssets = Pick<InteriorFinish, 'oak' | 'art'> & {
  vessel: ReturnType<typeof decodeMesh>
  glaze: ImageBitmap
  normal: ImageBitmap
}
export function decodeVessel(bytes: Uint8Array) {
  return decodeMesh('vase', bytes.slice().buffer)
}

/** A real opening with a continuous sill; static joinery and shelf contents
 * share one vertex-tinted timber batch, independent of the number of panels. */
export function createWindowBay(room: Room, assets: BayAssets, modern: boolean) {
  const w = room.w,
    d = room.d,
    h = room.enclosure!.height
  const width = modern ? w - 0.56 : w - 1.2,
    bottom = modern ? 0.06 : 0.58,
    top = h - (modern ? 0.18 : 0.51)
  const enclosure = createInterior(
    {
      ...room,
      enclosure: {
        ...room.enclosure!,
        finish: 'daylight',
        floorColor: modern ? 0xfff1d9 : 0x916e52,
        wallColor: modern ? 0xf2ecdd : 0xc6b796,
      },
    },
    assets,
    { width, bottom, top },
  )
  const { group } = enclosure
  const oak = new THREE.Texture(assets.oak)
  oak.wrapS = oak.wrapT = THREE.RepeatWrapping
  oak.colorSpace = THREE.SRGBColorSpace
  oak.anisotropy = 8
  oak.needsUpdate = true
  const pieces: THREE.BufferGeometry[] = []
  const walnut = modern ? 0xf5dfba : 0x84502e,
    deep = modern ? 0x474949 : 0x543120,
    trim = modern ? 0xe5d3b5 : 0x976444
  const block = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    tint = walnut,
    angle = 0,
  ) => {
    const g = new THREE.BoxGeometry(sx, sy, sz),
      uv = g.getAttribute('uv')
    const c = new THREE.Color(tint),
      colors = []
    for (let i = 0; i < uv.count; i++) {
      const side = Math.floor(i / 4)
      const a = side < 2 ? sz : sx,
        b = side === 2 || side === 3 ? sz : sy
      const u = uv.getX(i) * a,
        v = uv.getY(i) * b
      uv.setXY(i, (a < b ? v : u) * 0.55 + x, (a < b ? u : v) * 0.86 + y)
      const shade = side === 2 ? 1.13 : side === 3 ? 0.53 : 0.94
      colors.push(c.r * shade, c.g * shade, c.b * shade)
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    pieces.push(g.rotateZ(angle).translate(x, y, z))
  }
  const start = (w - width) / 2,
    centre = w / 2,
    span = width / (modern ? 3 : 4)
  for (const y of [bottom, top]) block(centre, y, 0.04, width + 0.22, 0.072, 0.18, deep)
  for (let i = 0; i <= (modern ? 3 : 4); i++) {
    const x = start + i * span
    block(x, (bottom + top) / 2, 0.03, modern ? 0.034 : 0.11, top - bottom, 0.14, deep)
    if (!modern) {
      for (const off of [-0.042, 0.042])
        block(x + off, (bottom + top) / 2, 0.107, 0.014, top - bottom, 0.026, trim)
      if (i === 4) continue
      const cx = x + span / 2
      for (const y of [bottom + 0.24, top - 0.43]) block(cx, y, 0.061, span - 0.08, 0.043, 0.068)
      for (let k = 1; k <= 7; k++) {
        const xx = x + (span * k) / 8
        block(xx, bottom + 0.11, 0.059, 0.018, 0.23, 0.04)
        block(xx, top - 0.22, 0.059, 0.02, 0.42, 0.043)
        if (k % 2) {
          for (const a of [-1, 1]) {
            block(xx + a * 0.06, top - 0.27, 0.074, 0.17, 0.017, 0.025, trim, (a * Math.PI) / 4)
            block(xx + a * 0.06, top - 0.15, 0.074, 0.17, 0.017, 0.025, trim, (-a * Math.PI) / 4)
          }
        }
      }
      for (const sign of [-1, 1]) {
        const edge = cx + sign * (span / 2 - 0.115)
        block(edge, (top + bottom - 0.19) / 2, 0.06, 0.021, top - bottom - 0.68, 0.042)
        for (const side of [-1, 1]) {
          const yy = side === 1 ? top - 0.55 : bottom + 0.36
          block(edge - sign * 0.11, yy, 0.065, 0.29, 0.027, 0.044, walnut, (sign * side * Math.PI) / 4)
          block(edge - sign * 0.094, yy, 0.069, 0.18, 0.021, 0.041)
        }
      }
      // Framed apron below the sill.
      block(cx, bottom / 2, 0.056, span - 0.012, bottom - 0.06, 0.08)
      block(cx, bottom / 2, 0.104, span - 0.13, bottom - 0.17, 0.032, deep)
      block(cx, bottom / 2, 0.117, span - 0.2, bottom - 0.225, 0.03, walnut)
    }
  }
  for (const x of [0.04, w - 0.04]) {
    block(x, 0.065, d / 2, 0.08, 0.13, d)
    if (!modern) for (const z of [0.06, 2.1, 4.15, d - 0.06]) block(x, h / 2, z, 0.27, h, 0.17, deep)
    block(x, h - 0.16, d / 2, 0.24, 0.24, d, deep)
  }
  block(centre, h + 0.056, d / 2, w, 0.112, d, modern ? 0xfefcf3 : 0x866249)
  if (!modern) for (let i = 0; i < 6; i++) block(centre, h - 0.14, i + 0.16, w, 0.24, 0.19, deep)
  block(centre, h - 0.45, 0.06, w, 0.18, 0.25, modern ? 0xf8f8ef : deep)
  // Shelving and a narrow stand for the scanned porcelain.
  const shelfX = w - 0.76,
    shelfY = 0.89
  for (const x of [shelfX - 0.5, shelfX + 0.5]) block(x, 0.435, 0.55, 0.065, 0.87, 0.42, deep)
  for (const y of [0.15, 0.51, shelfY - 0.03]) block(shelfX, y, 0.55, 1.12, 0.06, 0.5)
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 9; i++) {
      const height = 0.16 + 0.094 * (Math.sin(33 * i + 7 * j) * 0.5 + 0.5)
      block(
        shelfX - 0.41 + 0.064 * i,
        0.18 + 0.36 * j + height / 2,
        0.58,
        0.06,
        height,
        0.26,
        [0x4b5951, 0xc9ad79, 0xb2896e, 0x363c46][(j + i) % 4],
      )
    }
  if (!modern) {
    block(0.64, 1.29, 0.22, 0.16, 2.58, 0.21, deep)
    block(w - 0.64, 1.29, 0.22, 0.16, 2.58, 0.21, deep)
    // A small plan chest. A recessed runner and brass index pull give
    // each drawer its own contact shadow under the window.
    block(0.39, 0.354, 0.742, 0.566, 0.679, 0.424, deep)
    block(0.39, 0.706, 0.756, 0.608, 0.033, 0.464, walnut)
    for (let i = 0; i < 5; i++) {
      const y = 0.088 + i * 0.134
      block(0.39, y, 0.968, 0.534, 0.123, 0.033, i % 2 ? walnut : 0x77503a)
      block(0.39, y + 0.012, 0.994, 0.131, 0.038, 0.021, 0xc5a668)
      block(0.39, y + 0.012, 1.008, 0.084, 0.022, 0.011, 0x583728)
      block(0.39, y - 0.009, 1.013, 0.099, 0.009, 0.021, 0xe0ba74)
    }
  }
  const wood = new THREE.Mesh(
    mergeGeometries(pieces),
    new THREE.MeshStandardMaterial({ map: oak, vertexColors: true, roughness: 0.71 }),
  )
  pieces.forEach((g) => g.dispose())
  wood.name = 'joinery'
  wood.castShadow = wood.receiveShadow = true
  group.add(wood)

  const vessel = new THREE.BufferGeometry(),
    data = new THREE.InterleavedBuffer(assets.vessel.vertices, 8)
  vessel.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0))
  vessel.setAttribute('normal', new THREE.InterleavedBufferAttribute(data, 3, 3))
  vessel.setAttribute('uv', new THREE.InterleavedBufferAttribute(data, 2, 6))
  vessel.setIndex(new THREE.BufferAttribute(assets.vessel.indices, 1))
  function tex(bitmap: ImageBitmap | HTMLImageElement, color = true) {
    const map = new THREE.Texture(bitmap)
    map.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace
    map.anisotropy = 8
    map.needsUpdate = true
    return map
  }
  const pot = new THREE.Mesh(
    vessel,
    new THREE.MeshStandardMaterial({
      color: modern ? 0xffffff : 0xb7e0cf,
      roughness: 0.24,
      map: tex(assets.glaze),
      normalMap: tex(assets.normal, false),
      normalScale: new THREE.Vector2(0.65, 0.65),
    }),
  )
  pot.position.set(shelfX - 0.15, shelfY, 0.56)
  pot.scale.setScalar(1.54)
  pot.castShadow = pot.receiveShadow = true
  group.add(pot)
  const painting = new THREE.Mesh(
    new THREE.PlaneGeometry(1.66, 1.17),
    new THREE.MeshStandardMaterial({ map: tex(assets.art), roughness: 0.9 }),
  )
  painting.rotation.y = -Math.PI / 2
  painting.position.set(w - 0.015, 1.81, 3.11)
  group.add(painting)
  return {
    group,
    oak,
    dispose() {
      for (const m of [wood, pot, painting]) {
        m.geometry.dispose()
        m.material.map?.dispose()
        m.material.normalMap?.dispose()
        m.material.dispose()
      }
      enclosure.dispose()
    },
  }
}
