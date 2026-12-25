import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Room } from './floor'

type Side = 'back' | 'front' | 'left' | 'right'
type Opening = { kind: 'window' | 'door'; x0: number; x1: number; y0: number; y1: number }
export type InteriorFinish = {
  oak: HTMLImageElement | ImageBitmap
  view: HTMLImageElement | ImageBitmap
  art: HTMLImageElement | ImageBitmap
}

/** A local, metre-scale room. Call update before rendering after moving the camera. */
export function createInterior(
  room: Room,
  finish?: Pick<InteriorFinish, 'oak' | 'art'> & Partial<Pick<InteriorFinish, 'view'>>,
  /** Eye-level interiors can open a real bay to a 3D exterior. Merge all
   * plaster into one draw instead of maintaining four cutaway walls. */
  bay?: { width: number; bottom: number; top: number },
): { group: THREE.Group; update(camera: THREE.Camera): void; dispose(): void } {
  const enc = room.enclosure
  if (
    !enc ||
    !Number.isFinite(room.w) ||
    room.w <= 0 ||
    !Number.isFinite(room.d) ||
    room.d <= 0 ||
    !Number.isFinite(enc.height) ||
    enc.height <= 0
  )
    throw new Error('A room interior requires positive finite dimensions and an enclosure')
  if (
    enc.rug &&
    (![enc.rug.x, enc.rug.z, enc.rug.w, enc.rug.d].every(Number.isFinite) ||
      enc.rug.w <= 0 ||
      enc.rug.d <= 0)
  )
    throw new Error('Rug dimensions and position must be finite')
  const { w, d } = room
  const h = enc.height
  if (
    bay &&
    !(
      bay.width > 0 &&
      bay.width <= w &&
      bay.bottom >= 0 &&
      bay.top > bay.bottom &&
      bay.top <= h &&
      enc.windowWall === 'back'
    )
  )
    throw Error('窗洞尺寸超出后墙')
  const windowSide = enc.windowWall ?? 'left'
  const doorwaySide = enc.doorwayWall ?? 'right'
  const daylight = enc.finish === 'daylight' && !!finish
  // Bounded, static vertex sampling: no per-frame lighting work or room-size assumptions.
  const segments = (size: number) => Math.min(48, Math.max(1, Math.ceil(size / 0.3)))
  function windowLight(x: number, z: number) {
    const distance =
      windowSide === 'left'
        ? x / w
        : windowSide === 'right'
          ? 1 - x / w
          : windowSide === 'back'
            ? z / d
            : 0.5
    return 1 - 0.06 * THREE.MathUtils.clamp(distance, 0, 1)
  }
  const group = new THREE.Group()
  group.name = 'room-interior'
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()
  const walls = new Map<Side, THREE.Group>()
  const panorama: {
    wall: THREE.Group
    texture: THREE.Texture
    center: number
    width: number
    height: number
  }[] = []
  let disposed = false

  function material(options: THREE.MeshStandardMaterialParameters) {
    const m = new THREE.MeshStandardMaterial(options)
    materials.add(m)
    return m
  }
  function landscapeMaterial(color: number) {
    const m = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
    materials.add(m)
    return m
  }
  function imageTexture(image: HTMLImageElement | ImageBitmap) {
    const t = new THREE.Texture(image)
    t.colorSpace = THREE.SRGBColorSpace
    t.needsUpdate = true
    textures.add(t)
    return t
  }
  function mesh(
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    mat: THREE.Material,
    name: string,
  ) {
    geometries.add(geometry)
    const m = new THREE.Mesh(geometry, mat)
    m.name = name
    m.receiveShadow = true
    parent.add(m)
    return m
  }
  function box(
    parent: THREE.Object3D,
    name: string,
    mat: THREE.Material,
    sx: number,
    sy: number,
    sz: number,
    x: number,
    y: number,
    z: number,
  ) {
    if (sx <= 0 || sy <= 0 || sz <= 0) return
    const m = mesh(parent, new THREE.BoxGeometry(sx, sy, sz), mat, name)
    m.position.set(x, y, z)
  }
  function texture(kind: 'wood' | 'weave' | 'plaster') {
    const size = 128
    const pixels = new Uint8Array(size * size * 4)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        let v: number
        if (kind === 'wood') {
          const plank = Math.floor(y / 16)
          const seam = y % 16 === 0 || (x + plank * 43) % 64 === 0
          const grain =
            Math.sin(y * 1.19 + Math.sin(x * 0.075 + plank) * 2.3) * 0.025 +
            Math.sin(y * 2.7 + x * 0.021) * 0.012
          v = seam ? 0.69 : 0.91 + grain + (((plank * 11) % 9) - 4) * 0.008
        } else if (kind === 'weave') {
          const warp = x % 4 < 2,
            weft = y % 4 < 2
          v = (warp === weft ? 0.82 : 0.99) + Math.sin(x * 1.7 + y * 2.1) * 0.025
          if (daylight) v += Math.sin(y * 0.23) * 0.004 + Math.sin(x * 0.42 + y * 0.1) * 0.002
        } else v = 0.965 + (((x * 71 + y * 37 + x * y * 13) % 17) / 17) * 0.035
        const k = (y * size + x) * 4
        const tint =
          kind === 'wood' ? [230, 211, 184] : kind === 'weave' ? [242, 237, 228] : [255, 253, 248]
        for (let channel = 0; channel < 3; channel++)
          pixels[k + channel] = Math.max(0, Math.min(255, Math.round(tint[channel] * v)))
        pixels[k + 3] = 255
      }
    const t = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat)
    t.colorSpace = THREE.SRGBColorSpace
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.magFilter = THREE.LinearFilter
    t.minFilter = THREE.LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.needsUpdate = true
    textures.add(t)
    return t
  }
  const wood = finish ? imageTexture(finish.oak) : texture('wood')
  wood.wrapS = wood.wrapT = THREE.RepeatWrapping
  wood.repeat.set(Math.max(1, w / 2.2), Math.max(1, d / 2.2))
  const floorColor = new THREE.Color(enc.floorColor ?? 0xe4d1b6)
  if (finish && !bay) floorColor.lerp(new THREE.Color(0xffffff), 0.75)
  const floorMat = material({ color: floorColor, map: wood, roughness: 0.84, vertexColors: daylight })
  const floorGeometry = new THREE.PlaneGeometry(
    w,
    d,
    daylight ? segments(w) : 1,
    daylight ? segments(d) : 1,
  )
  if (daylight) {
    const points = floorGeometry.getAttribute('position'),
      colors: number[] = []
    for (let k = 0; k < points.count; k++) {
      const x = points.getX(k) + w / 2,
        z = d / 2 - points.getY(k)
      const shade =
        windowLight(x, z) -
        0.055 * Math.exp(-Math.min(x, w - x) / 0.34) -
        0.055 * Math.exp(-Math.min(z, d - z) / 0.34)
      colors.push(shade, shade, shade)
    }
    floorGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  }
  const floor = mesh(group, floorGeometry, floorMat, 'floor')
  floor.rotation.x = -Math.PI / 2
  floor.position.set(w / 2, -0.002, d / 2)
  if (enc.rug) {
    const rug = enc.rug
    const x0 = Math.max(0, rug.x - rug.w / 2),
      x1 = Math.min(w, rug.x + rug.w / 2)
    const z0 = Math.max(0, rug.z - rug.d / 2),
      z1 = Math.min(d, rug.z + rug.d / 2)
    if (x1 > x0 && z1 > z0) {
      const weave = texture('weave')
      weave.repeat.set(Math.max(1, (x1 - x0) * 3), Math.max(1, (z1 - z0) * 3))
      const rugMat = material({
        color: rug.color ?? 0xddd4c4,
        map: weave,
        roughness: 1,
        ...(daylight ? { bumpMap: weave, bumpScale: 0.008 } : {}),
      })
      if (daylight)
        box(group, 'rug-body', rugMat, x1 - x0, 0.008, z1 - z0, (x0 + x1) / 2, 0.004, (z0 + z1) / 2)
      const rugMesh = mesh(group, new THREE.PlaneGeometry(x1 - x0, z1 - z0), rugMat, 'rug')
      rugMesh.rotation.x = -Math.PI / 2
      rugMesh.position.set((x0 + x1) / 2, daylight ? 0.009 : 0.001, (z0 + z1) / 2)
      if (finish) {
        const edge = Math.min(0.025, (x1 - x0) / 8, (z1 - z0) / 8)
        const edgeMat = material({
          color: new THREE.Color(rug.color ?? 0xddd4c4).multiplyScalar(0.77),
          roughness: 1,
        })
        function binding(width: number, depth: number, x: number, z: number) {
          const edgeMesh = mesh(group, new THREE.PlaneGeometry(width, depth), edgeMat, 'rug-binding')
          edgeMesh.rotation.x = -Math.PI / 2
          edgeMesh.position.set(x, daylight ? 0.01 : 0.002, z)
        }
        binding(x1 - x0, edge, (x0 + x1) / 2, z0 + edge / 2)
        binding(x1 - x0, edge, (x0 + x1) / 2, z1 - edge / 2)
        binding(edge, z1 - z0 - edge * 2, x0 + edge / 2, (z0 + z1) / 2)
        binding(edge, z1 - z0 - edge * 2, x1 - edge / 2, (z0 + z1) / 2)
      }
    }
  }
  const wallMat = material({
    color: enc.wallColor ?? 0xe8e2d8,
    map: finish ? texture('plaster') : null,
    vertexColors: !!finish,
    roughness: 0.95,
    side: THREE.DoubleSide,
  })
  const trimMat = material({ color: finish ? 0xd5c6ae : 0xc8bfb0, roughness: 0.86 })
  const oakMat = finish ? material({ color: 0xe8dbc4, map: wood, roughness: 0.8 }) : trimMat
  const frameMat = material({ color: 0xbcb4a8, roughness: 0.72 })
  const recessMat = material({ color: 0xccc3b5, roughness: 0.92 })
  const skyMat = landscapeMaterial(0xd3e4e8)
  const hillFar = landscapeMaterial(0xb8cabb)
  const hillNear = landscapeMaterial(0x9bb8a0)
  const fabricMat = finish
    ? material({ color: 0xe6ddcb, roughness: 1, side: THREE.DoubleSide })
    : undefined
  const pictureMat = finish
    ? material({ color: 0xffffff, map: imageTexture(finish.art), roughness: 0.9 })
    : undefined
  const pictureMount = finish ? material({ color: 0xede7dc, roughness: 0.95 }) : undefined
  const decoratedSide = (['back', 'left', 'right', 'front'] as const).find(
    (side) => side !== windowSide && side !== doorwaySide,
  )

  function landscape(parent: THREE.Group, op: Opening) {
    const cx = (op.x0 + op.x1) / 2,
      cy = (op.y0 + op.y1) / 2
    const ow = op.x1 - op.x0,
      oh = op.y1 - op.y0
    if (finish?.view) {
      // A close, aperture-sized image plane cannot leak past the wall silhouette.
      // The crop shifts with the camera, revealing a different part of the panorama.
      const view = imageTexture(finish.view)
      view.wrapS = THREE.RepeatWrapping
      view.repeat.set(0.3, 0.64)
      view.offset.set(0.35, 0.18)
      const viewMat = new THREE.MeshBasicMaterial({ map: view, side: THREE.DoubleSide })
      materials.add(viewMat)
      const panel = mesh(parent, new THREE.PlaneGeometry(ow, oh), viewMat, 'window-panorama')
      panel.position.set(cx, cy, -0.025)
      panorama.push({ wall: parent, texture: view, center: cx, width: ow, height: cy })
      return
    }
    // The landscape is behind the aperture. The solid wall, not a painted window,
    // occludes it at oblique angles and the separate planes retain visible depth.
    const sky = mesh(parent, new THREE.PlaneGeometry(ow, oh), skyMat, 'window-sky')
    sky.position.set(cx, cy, -0.24)
    function hill(mat: THREE.Material, z: number, points: [number, number][], name: string) {
      const shape = new THREE.Shape()
      shape.moveTo(cx - ow / 2, cy - oh / 2)
      for (const [x, y] of points) shape.lineTo(cx + x * ow, cy + y * oh)
      shape.lineTo(cx + ow / 2, cy - oh / 2)
      shape.closePath()
      const m = mesh(parent, new THREE.ShapeGeometry(shape), mat, name)
      m.position.z = z
    }
    hill(
      hillFar,
      -0.18,
      [
        [-0.5, -0.1],
        [-0.3, 0.03],
        [-0.15, -0.04],
        [0, 0.12],
        [0.2, -0.03],
        [0.35, 0.11],
        [0.5, -0.06],
      ],
      'window-far-landscape',
    )
    hill(
      hillNear,
      -0.12,
      [
        [-0.5, -0.38],
        [-0.32, -0.24],
        [-0.18, -0.36],
        [0, -0.18],
        [0.18, -0.34],
        [0.35, -0.2],
        [0.5, -0.4],
      ],
      'window-near-landscape',
    )
  }
  function makeWall(side: Side, length: number, x: number, z: number, angle: number) {
    const wall = new THREE.Group()
    wall.name = `wall-${side}`
    wall.position.set(x, 0, z)
    wall.rotation.y = angle
    group.add(wall)
    walls.set(side, wall)
    const windowHere = windowSide === side
    const doorHere = doorwaySide === side
    const openings: Opening[] = []
    if (windowHere && bay) {
      openings.push({
        kind: 'window',
        x0: (length - bay.width) / 2,
        x1: (length + bay.width) / 2,
        y0: bay.bottom,
        y1: bay.top,
      })
    } else if (windowHere) {
      const width = Math.min(2, length * (doorHere ? 0.39 : 0.58))
      const height = Math.min(1.55, h * 0.52)
      const cx = length * (doorHere ? 0.72 : 0.5)
      const y0 = Math.max(h * 0.2, Math.min(0.85, h - height - h * 0.12))
      openings.push({ kind: 'window', x0: cx - width / 2, x1: cx + width / 2, y0, y1: y0 + height })
    }
    if (doorHere) {
      const width = Math.min(0.95, length * (windowHere ? 0.32 : 0.55))
      const cx = length * (windowHere ? 0.22 : 0.34)
      openings.push({
        kind: 'door',
        x0: cx - width / 2,
        x1: cx + width / 2,
        y0: 0,
        y1: Math.min(2.12, h * 0.82),
      })
    }
    const xs = [...new Set([0, length, ...openings.flatMap((o) => [o.x0, o.x1])])].sort((a, b) => a - b)
    const ys = [...new Set([0, h, ...openings.flatMap((o) => [o.y0, o.y1])])].sort((a, b) => a - b)
    // Grid partitioning preserves a real hole even if two openings share a wall.
    for (let i = 0; i < xs.length - 1; i++)
      for (let j = 0; j < ys.length - 1; j++) {
        const cx = (xs[i] + xs[i + 1]) / 2,
          cy = (ys[j] + ys[j + 1]) / 2
        if (openings.some((o) => cx > o.x0 && cx < o.x1 && cy > o.y0 && cy < o.y1)) continue
        const tileW = xs[i + 1] - xs[i],
          tileH = ys[j + 1] - ys[j]
        const geometry = new THREE.PlaneGeometry(
          tileW,
          tileH,
          daylight ? segments(tileW) : 1,
          daylight ? segments(tileH) : 1,
        )
        if (finish) {
          const points = geometry.getAttribute('position'),
            colors: number[] = []
          for (let k = 0; k < points.count; k++) {
            const px = cx + points.getX(k),
              py = cy + points.getY(k)
            const shade = daylight
              ? windowLight(x + px * Math.cos(angle), z - px * Math.sin(angle)) -
                0.065 * Math.exp(-py / 0.3) -
                0.045 * Math.exp(-Math.min(px, length - px) / 0.35)
              : 1 - 0.08 * Math.exp(-py / 0.4) - 0.025 * Math.exp(-Math.min(px, length - px) / 0.3)
            colors.push(shade, shade, shade)
          }
          geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
        }
        const panel = mesh(wall, geometry, wallMat, 'wall-surface')
        panel.position.set(cx, cy, 0)
      }
    if (bay) return
    // Baseboard follows the wall but never crosses a doorway.
    for (let i = 0; i < xs.length - 1; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2
      if (openings.some((o) => o.kind === 'door' && cx > o.x0 && cx < o.x1)) continue
      box(
        wall,
        'baseboard',
        finish ? oakMat : trimMat,
        xs[i + 1] - xs[i],
        Math.min(0.075, h * 0.04),
        0.018,
        cx,
        Math.min(0.0375, h * 0.02),
        0.01,
      )
      if (finish && !daylight) {
        const depth = Math.min(0.24, (side === 'back' || side === 'front' ? d : w) * 0.08)
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(
            [xs[i], -0.001, 0, xs[i + 1], -0.001, 0, xs[i], -0.001, depth, xs[i + 1], -0.001, depth],
            3,
          ),
        )
        geometry.setAttribute(
          'color',
          new THREE.Float32BufferAttribute(
            [0.25, 0.21, 0.17, 0.18, 0.25, 0.21, 0.17, 0.18, 0.25, 0.21, 0.17, 0, 0.25, 0.21, 0.17, 0],
            4,
          ),
        )
        geometry.setIndex([0, 2, 1, 2, 3, 1])
        const ao = new THREE.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
        materials.add(ao)
        mesh(wall, geometry, ao, 'floor-ambient-occlusion')
      }
    }
    for (const op of openings) {
      const ow = op.x1 - op.x0,
        oh = op.y1 - op.y0,
        cx = (op.x0 + op.x1) / 2,
        cy = (op.y0 + op.y1) / 2
      const frame = Math.min(0.045, ow * 0.07, oh * 0.06),
        depth = Math.min(0.12, length * 0.08)
      box(
        wall,
        `${op.kind}-reveal-left`,
        recessMat,
        frame,
        oh,
        depth,
        op.x0 + frame / 2,
        cy,
        -depth / 2,
      )
      box(
        wall,
        `${op.kind}-reveal-right`,
        recessMat,
        frame,
        oh,
        depth,
        op.x1 - frame / 2,
        cy,
        -depth / 2,
      )
      box(wall, `${op.kind}-reveal-top`, recessMat, ow, frame, depth, cx, op.y1 - frame / 2, -depth / 2)
      box(wall, `${op.kind}-frame-left`, frameMat, frame, oh, 0.025, op.x0 + frame / 2, cy, 0.012)
      box(wall, `${op.kind}-frame-right`, frameMat, frame, oh, 0.025, op.x1 - frame / 2, cy, 0.012)
      box(wall, `${op.kind}-frame-top`, frameMat, ow, frame, 0.025, cx, op.y1 - frame / 2, 0.012)
      if (op.kind === 'window') {
        box(
          wall,
          'window-sill',
          finish ? oakMat : frameMat,
          ow + frame,
          frame,
          depth + 0.05,
          cx,
          op.y0 + frame / 2,
          -0.025,
        )
        box(wall, 'window-mullion', frameMat, frame * 0.7, oh, 0.025, cx, cy, 0.015)
        landscape(wall, op)
        if (finish && fabricMat) {
          const door = openings.find((opening) => opening.kind === 'door')
          const leftSpace = op.x0 - (door && door.x1 <= op.x0 ? door.x1 : 0)
          const rightSpace = (door && door.x0 >= op.x1 ? door.x0 : length) - op.x1
          const curtainHeight = Math.max(0, Math.min(h - 0.05, op.y1 + 0.09) - 0.08)
          const curtainY = 0.08 + curtainHeight / 2
          for (const [edge, available, sign] of [
            [op.x0, leftSpace, -1],
            [op.x1, rightSpace, 1],
          ] as const) {
            const width = Math.min(0.22, available * 0.8)
            if (width < 0.025 || curtainHeight < 0.1) continue
            const geometry = new THREE.PlaneGeometry(width, curtainHeight, 8, 1)
            const positions = geometry.getAttribute('position')
            for (let i = 0; i < positions.count; i++)
              positions.setZ(i, Math.cos((positions.getX(i) / width + 0.5) * Math.PI * 6) * 0.012)
            geometry.computeVertexNormals()
            const curtain = mesh(wall, geometry, fabricMat, 'window-curtain')
            curtain.position.set(edge + (sign * width) / 2, curtainY, 0.045)
          }
          box(
            wall,
            'curtain-rail',
            oakMat,
            Math.min(length, ow + Math.min(0.22, leftSpace) + Math.min(0.22, rightSpace)),
            0.025,
            0.025,
            cx,
            Math.min(h - 0.02, op.y1 + 0.08),
            0.05,
          )
        }
      }
    }
    if (finish && pictureMat && pictureMount && side === decoratedSide && length >= 0.65 && h >= 1) {
      const image = finish.art
      const imageWidth = 'naturalWidth' in image ? image.naturalWidth : image.width
      const imageHeight = 'naturalHeight' in image ? image.naturalHeight : image.height
      const aspect = imageWidth > 0 && imageHeight > 0 ? imageWidth / imageHeight : 1.25
      const pw = Math.min(1.25, length * 0.28, h * 0.3 * aspect)
      const ph = pw / aspect
      const x = length * 0.5,
        y = Math.min(h - ph / 2 - 0.16, h * 0.68)
      const frame = Math.min(0.038, pw * 0.05, ph * 0.05),
        margin = frame * 1.5
      box(wall, 'picture-mat', pictureMount, pw + margin * 2, ph + margin * 2, 0.015, x, y, 0.012)
      const art = mesh(wall, new THREE.PlaneGeometry(pw, ph), pictureMat, 'wall-art')
      art.position.set(x, y, 0.022)
      box(
        wall,
        'picture-frame',
        oakMat,
        frame,
        ph + margin * 2 + frame * 2,
        0.028,
        x - pw / 2 - margin - frame / 2,
        y,
        0.025,
      )
      box(
        wall,
        'picture-frame',
        oakMat,
        frame,
        ph + margin * 2 + frame * 2,
        0.028,
        x + pw / 2 + margin + frame / 2,
        y,
        0.025,
      )
      box(
        wall,
        'picture-frame',
        oakMat,
        pw + margin * 2,
        frame,
        0.028,
        x,
        y - ph / 2 - margin - frame / 2,
        0.025,
      )
      box(
        wall,
        'picture-frame',
        oakMat,
        pw + margin * 2,
        frame,
        0.028,
        x,
        y + ph / 2 + margin + frame / 2,
        0.025,
      )
    }
  }
  makeWall('back', w, 0, 0, 0)
  makeWall('front', w, w, d, Math.PI)
  makeWall('left', d, 0, d, Math.PI / 2)
  makeWall('right', d, w, 0, -Math.PI / 2)
  if (bay) {
    group.updateMatrixWorld(true)
    const tiles: THREE.BufferGeometry[] = []
    for (const wall of walls.values()) {
      for (const panel of wall.children as THREE.Mesh[])
        tiles.push(panel.geometry.applyMatrix4(panel.matrixWorld))
      wall.removeFromParent()
    }
    const enclosure = mesh(group, mergeGeometries(tiles), wallMat, 'plaster')
    enclosure.castShadow = true
    for (const tile of tiles) {
      geometries.delete(tile)
      tile.dispose()
    }
  }
  const position = new THREE.Vector3()
  const windowPosition = new THREE.Vector3()
  function update(camera: THREE.Camera) {
    if (disposed || bay) return
    group.updateWorldMatrix(true, false)
    camera.getWorldPosition(position)
    group.worldToLocal(position)
    walls.get('back')!.visible = position.z > 0
    walls.get('front')!.visible = position.z < d
    walls.get('left')!.visible = position.x > 0
    walls.get('right')!.visible = position.x < w
    for (const view of panorama) {
      camera.getWorldPosition(windowPosition)
      view.wall.updateWorldMatrix(true, false)
      view.wall.worldToLocal(windowPosition)
      const dx = THREE.MathUtils.clamp(
        (windowPosition.x - view.center) / Math.max(view.width, 0.01),
        -1,
        1,
      )
      const dy = THREE.MathUtils.clamp((windowPosition.y - view.height) / Math.max(h, 0.01), -1, 1)
      view.texture.offset.set(0.35 + dx * 0.12, 0.18 + dy * 0.08)
    }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    for (const geometry of geometries) geometry.dispose()
    for (const mat of materials) mat.dispose()
    for (const tex of textures) tex.dispose()
    group.removeFromParent()
  }
  return { group, update, dispose }
}
