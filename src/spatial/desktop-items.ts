import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { contactFalloff } from './daylight'

export type DesktopItem = {
  key: string
  kind: 'tile' | 'book' | 'weight'
  label: string
  note: string
  level: number
  marked: boolean
}
export type Rest = { at: THREE.Vector3; size: THREE.Vector3; rotation: THREE.Euler }
export const rest = (
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  pitch = 0,
  yaw = 0,
): Rest => ({
  at: new THREE.Vector3(x, y, z),
  size: new THREE.Vector3(w, h, d),
  rotation: new THREE.Euler(pitch, yaw, 0, 'YXZ'),
})
const serif = '"Songti SC","STSong","Noto Serif CJK SC",serif'
type CoverScans = { walnut: ImageBitmap; linen: ImageBitmap }
function paint(
  g: CanvasRenderingContext2D,
  item: DesktopItem,
  modern: boolean,
  i: number,
  scans?: CoverScans,
) {
  const { kind, label, note, level } = item,
    book = kind === 'book',
    weight = kind === 'weight'
  const cover = book
    ? (modern
        ? ['#506f76', '#967052', '#385067', '#9f705e']
        : ['#304a61', '#285044', '#87503b', '#334a59'])[i % 4]
    : weight
      ? '#ab8043'
      : modern
        ? '#e7ded0'
        : '#c28e53'
  const ink = book ? '#f6e1ab' : weight ? '#281706' : '#321a0b'
  const font = (n: number) => (modern ? '600 ' + n + 'px system-ui' : 'bold ' + n + 'px ' + serif)
  const rect = (color: string, x: number, y: number, w: number, h: number) => {
    g.fillStyle = color
    g.fillRect(x, y, w, h)
  }
  const line = (color: string, x: number, y: number, w: number, h: number, n = 2) => {
    g.strokeStyle = color
    g.lineWidth = n
    g.strokeRect(x, y, w, h)
  }
  rect(cover, 0, 0, 512, 512)
  let seed = 20 + i
  const rnd = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  if (scans) {
    const scan = book ? scans.linen : scans.walnut
    g.save()
    g.globalAlpha = book ? 0.63 : 0.69
    g.globalCompositeOperation = book ? 'soft-light' : 'overlay'
    const x = Math.floor(rnd() * scan.width * 0.28),
      y = Math.floor(rnd() * scan.height * 0.48)
    g.drawImage(scan, x, y, scan.width * 0.7, scan.height * 0.5, 0, 0, 512, 394)
    g.restore()
  }
  for (let k = 0; k < (scans ? 165 : 680); k++) {
    const v = rnd() * 390
    g.strokeStyle = 'rgba(' + (rnd() > 0.45 ? '255,248,206' : '10,7,3') + ',' + rnd() * 0.18 + ')'
    g.lineWidth = rnd() * 1.9
    g.beginPath()
    g.moveTo(0, v)
    g.bezierCurveTo(180, v - 6 * rnd(), 300, v + (book ? 3 : 23) * rnd(), 512, v - 5 * rnd())
    g.stroke()
  }
  if (book) {
    for (let k = 0; k < 512; k += 3) rect('#ffffff09', k, 0, 1, 389)
    line('#d1b880', 15, 15, 482, 355, 3)
    if (!modern) {
      for (const x of [50, 57]) rect('#af9b6b', x, 12, 1.5, 362)
      for (let j = 0; j < 6; j++) {
        const y = 32 + j * 63
        rect('#efe1bf', 456, y, 56, 5)
        rect('#1a1615', 448, y - 4, 11, 12)
      }
      rect('#ead5ac', 453, 32, 5, 318)
    }
    line('#dbc697', 83, 61, 318, 150, 3)
    rect('#e8d6b3', 90, 68, 304, 136)
    g.fillStyle = '#253134'
    g.font = font(56)
    g.textAlign = 'center'
    g.fillText(label, 242, 159, 280)
    g.fillStyle = ink
    g.font = font(31)
    g.fillText(note, 241, 268, 309)
    for (let j = 0; j < level; j++) rect('#efab4c', 224 + (j - (level - 1) / 2) * 31, 304, 18, 18)
    rect('#cfb68c', 0, 403, 512, 90)
    for (let j = 0; j < 58; j++)
      rect(rnd() < 0.5 ? '#e9d9b766' : '#5a382738', 0, 406 + 82 * rnd(), 512, 1)
    // Cloth wraps around the edges of the compressed paper block.
    rect(cover, 0, 393, 512, 15)
    rect(cover, 0, 485, 512, 19)
    rect('#38281544', 0, 406, 512, 7)
    if (!modern) for (const pos of [50, 57, 453]) rect('#e0c698', pos, 400, 4, 94)
    rect(level === 3 ? '#ffa442' : level === 2 ? '#ce8952' : '#8b8970', 0, 494, 512, 7)
  } else {
    line(ink, 13, 13, 486, 364, 4)
    line(ink, 22, 22, 468, 346, 1.5)
    g.fillStyle = ink
    g.textAlign = 'center'
    g.font = font(57)
    g.fillText(label, 256, 159, 437)
    g.font = font(86)
    g.fillText(note, 256, 283, 435)
    rect('#536050', 222, 313, 68, 10)
    rect(weight ? '#79522b' : '#73421f', 0, 397, 512, 115)
    for (let j = 0; j < 110; j++) rect('#ecd3a02e', 0, 400 + rnd() * 110, 512, 1)
    rect('#cea461', 0, 415, 512, 4)
    rect('#dbb581', 0, 489, 512, 3)
  }
}

/** A single instanced picking surface. Each object indexes one atlas cell.
 * Moving a book only uploads instance transforms, never its lettering. */
export function createDesktopItems(modern: boolean, scans?: CoverScans) {
  const group = new THREE.Group(),
    canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 2560
  const g = canvas.getContext('2d')!
  const atlas = new THREE.CanvasTexture(canvas)
  atlas.colorSpace = THREE.SRGBColorSpace
  atlas.anisotropy = 8
  const geo = new RoundedBoxGeometry(1, 1, 1, 2, 0.046)
  const uv = geo.getAttribute('uv'),
    normal = geo.getAttribute('normal')
  for (let i = 0; i < uv.count; i++) {
    const top = normal.getY(i) > 0.73
    uv.setXY(
      i,
      0.009 + uv.getX(i) * 0.982,
      top ? 0.248 + uv.getY(i) * 0.744 : 0.015 + uv.getY(i) * 0.188,
    )
  }
  const mat = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.82, metalness: 0.015 })
  // A single lettering atlas serves both portals. Only the tiny state stamp
  // differs between two otherwise identical labels. Keep that in instance data.
  // xy = atlas cell, z = state stamp, w = book binding (independent of status).
  const slots = new THREE.InstancedBufferAttribute(new Float32Array(20 * 4), 4)
  slots.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('cell', slots)
  mat.onBeforeCompile = (shader) => {
    const stamp = 'varying vec3 vStamp;\n'
    shader.vertexShader =
      stamp +
      'attribute vec4 cell;\n' +
      shader.vertexShader.replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vStamp = vec3(vMapUv.x, 1. - vMapUv.y, cell.z);
        vMapUv = (vMapUv + cell.xy) / vec2(4.,5.);`,
      )
    shader.fragmentShader =
      stamp +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
      vec2 pStamp = vStamp.xy * 512.;
      if (vStamp.z > 1.5) {
        if (pStamp.y > 494. && pStamp.y < 501.) diffuseColor.rgb = vec3(.127,.184,.156);
      } else if (vStamp.z > .5 && abs(pStamp.x - 256.) < 34. && abs(pStamp.y - 318.) < 5.) {
        diffuseColor.rgb = vec3(.332,.022,.010);
      }`,
      )
  }
  const mesh = new THREE.InstancedMesh(geo, mat, 20)
  mesh.name = 'desk-items'
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.frustumCulled = false
  mesh.castShadow = mesh.receiveShadow = true
  group.add(mesh)
  const ink = contactFalloff()
  // Match the actual rectangular footprint of each binding or ledger tile.
  const contact = contactFalloff()
  const data = contact.image.data as Uint8Array
  for (let i = 0; i < data.length / 4; i++) {
    const x = Math.abs(((i % 64) + 0.5) / 32 - 1),
      z = Math.abs((Math.floor(i / 64) + 0.5) / 32 - 1)
    const d = Math.hypot(Math.max(0, x - 0.68), Math.max(0, z - 0.68))
    data[i * 4 + 3] = Math.round(255 * (1 - THREE.MathUtils.smoothstep(d, 0.005, 0.308)))
  }
  const shade = (glow: boolean) => {
    const material = new THREE.MeshBasicMaterial({
      map: glow ? ink : contact,
      color: glow ? 0xff8a36 : 0x150c07,
      transparent: true,
      opacity: glow ? 0.065 : 0.68,
      blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
    })
    const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, 20)
    m.frustumCulled = false
    m.renderOrder = glow ? 3 : 2
    group.add(m)
    return m
  }
  const shadows = shade(false),
    glows = shade(true)
  const lines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0xffdc8a, transparent: true, opacity: 0.97 }),
  )
  group.add(lines)
  lines.frustumCulled = false
  const stroke = new THREE.BufferAttribute(new Float32Array(66 * 16 * 6), 3)
  lines.geometry.setAttribute('position', stroke)
  let items: DesktopItem[] = [],
    key = ''
  const mat4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    s = new THREE.Vector3(),
    tmp = new THREE.Vector3()
  const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
  function update(next: DesktopItem[]) {
    if (items === next) return
    const signature = JSON.stringify(next, ['kind', 'key', 'label', 'note', 'level'])
    items = next
    mesh.count = next.length
    next.forEach((item, i) => {
      const book = item.kind === 'book'
      slots.setXYZW(i, i % 4, 4 - Math.floor(i / 4), item.marked ? (book ? 2 : 1) : 0, book ? 1 : 0)
    })
    slots.needsUpdate = true
    if (signature === key) return
    key = signature
    next.forEach((item, i) => {
      g.save()
      g.translate((i % 4) * 512, Math.floor(i / 4) * 512)
      paint(g, item, modern, i, scans)
      g.restore()
    })
    atlas.needsUpdate = true
  }
  function place(rests: Map<string, Rest>, links: string[][], ground: number, warning: number) {
    shadows.count = glows.count = 0
    items.forEach((item, i) => {
      const { at, size, rotation } = rests.get(item.key)!
      mesh.setMatrixAt(i, mat4.compose(at, q.setFromEuler(rotation), size))
      if (item.kind === 'weight' || at.y > ground + 0.165) return
      tmp.set(at.x, ground + 0.002, at.z)
      flat.setFromEuler(new THREE.Euler(-Math.PI / 2, rotation.y, 0, 'YXZ'))
      shadows.setMatrixAt(
        shadows.count++,
        mat4.compose(tmp, flat, s.set(size.x * 1.31, size.z * 1.34, 1)),
      )
      if (item.kind === 'book' && !item.marked && item.level > 1) {
        tmp.set(at.x, ground + 0.009, at.z + size.z * 0.5)
        glows.setMatrixAt(
          glows.count++,
          mat4.compose(tmp, flat, s.set(size.x * 1.55, 0.078 * item.level, 1)),
        )
      }
    })
    // The desk warning belongs to the budget weight. Other worlds can drive
    // lampGlow without having a balance, e.g. a light hanging by a window.
    if (warning > 0 && rests.has('budget')) {
      tmp.set(2.4, ground + 0.004, 3.33)
      glows.setMatrixAt(glows.count++, mat4.compose(tmp, flat, s.set(1.58 * warning, 0.125, 1)))
    }
    for (const m of [mesh, shadows, glows]) {
      m.instanceMatrix.needsUpdate = true
      m.visible = m.count > 0
    }
    mesh.boundingSphere = null
    let n = 0
    for (const [left, right] of links) {
      const a = rests.get('task/' + left)!.at,
        b = rests.get('task/' + right)!.at
      for (let k = 0; k < 16; k++)
        for (const t of [k / 16, (k + 1) / 16]) {
          tmp.lerpVectors(a, b, t)
          tmp.y += 0.035 + 0.15 * Math.sin(Math.PI * t)
          stroke.setXYZ(n++, tmp.x, tmp.y, tmp.z)
        }
    }
    stroke.needsUpdate = true
    lines.geometry.setDrawRange(0, n)
    lines.visible = !!n
  }
  return {
    group,
    mesh,
    update,
    place,
    at: (i: number) => items[i]?.key,
    dispose() {
      for (const m of [mesh, shadows, glows]) {
        m.dispose()
        m.geometry.dispose()
        m.material.dispose()
      }
      lines.geometry.dispose()
      lines.material.dispose()
      ink.dispose()
      contact.dispose()
      atlas.dispose()
    },
  }
}
