import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { WidgetContext, WidgetInstance } from '../../src/plugins/types'
import type { HomeConfig } from './config'

/** A self-contained, static desktop prop. Coordinates in config are world metres. */
export function mountConsole(ctx: WidgetContext): WidgetInstance<HomeConfig> {
  const root = new THREE.Group()
  root.name = 'home-console'
  ctx.root.add(root)
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const material = (color: number, roughness = 0.8, metalness = 0) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness })
    materials.add(m)
    return m
  }
  const wood = material(0x684938, 0.77)
  const edge = material(0x302a28, 0.78)
  const dark = material(0x1e2526, 0.87)
  const cream = material(0xd8c9ad, 0.8)
  const bronze = material(0xb48b58, 0.45, 0.65)
  const rubber = material(0x4b4c47, 0.95)
  const accent = material(0xb77254, 0.7)
  const ivory = material(0xe8d9b7, 0.72)
  const box = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
    radius = 0.008,
  ) => {
    const g = new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, w / 2, h / 2, d / 2))
    geometries.add(g)
    const mesh = new THREE.Mesh(g, m)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  const cylinder = (
    parent: THREE.Object3D,
    radius: number,
    height: number,
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
  ) => {
    const g = new THREE.CylinderGeometry(radius, radius, height, 24)
    geometries.add(g)
    const mesh = new THREE.Mesh(g, m)
    mesh.position.set(x, y, z)
    mesh.castShadow = true
    parent.add(mesh)
    return mesh
  }

  // Origin is the center of the visible TV image. The front is local +Z.
  box(root, 1.23, 0.73, 0.095, wood, 0, 0, 0, 0.025)
  box(root, 1.185, 0.685, 0.016, edge, 0, 0.005, 0.053, 0.018)
  box(root, 1.155, 0.654, 0.008, bronze, 0, 0.005, 0.063, 0.012)
  box(root, 1.143, 0.642, 0.008, dark, 0, 0.005, 0.069, 0.01)
  const canvas = document.createElement('canvas')
  canvas.width = 1280
  canvas.height = 720
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  const screenMaterial = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })
  materials.add(screenMaterial)
  const screenGeometry = new THREE.PlaneGeometry(1.12, 0.619)
  geometries.add(screenGeometry)
  const screen = new THREE.Mesh(screenGeometry, screenMaterial)
  screen.position.set(0, 0.005, 0.075)
  root.add(screen)
  // Fine lower bezel, maker mark, and warm power indicator.
  box(root, 0.11, 0.006, 0.003, bronze, 0, -0.337, 0.068, 0.002)
  const led = material(0xe2b96e, 0.45)
  cylinder(root, 0.0035, 0.002, led, 0.53, -0.337, 0.071).rotation.x = Math.PI / 2
  // Foot meets the desktop at y=0.82 when the nominal screen center is 1.28.
  box(root, 0.105, 0.095, 0.075, edge, 0, -0.401, -0.005, 0.01)
  box(root, 0.38, 0.016, 0.22, wood, 0, -0.452, 0.015, 0.008)
  box(root, 0.34, 0.003, 0.17, bronze, 0, -0.442, 0.015, 0.002)

  // The compact console and controller sit in front of the screen foot.
  const game = new THREE.Group()
  game.position.set(0.3, -0.46, 0.3)
  game.rotation.y = -0.11
  root.add(game)
  box(game, 0.31, 0.043, 0.18, dark, 0, 0.022, 0, 0.012)
  box(game, 0.3, 0.006, 0.17, cream, 0, 0.047, 0, 0.006)
  box(game, 0.18, 0.003, 0.009, edge, 0, 0.051, -0.035, 0.002)
  box(game, 0.1, 0.004, 0.003, bronze, -0.065, 0.027, 0.091, 0.001)
  cylinder(game, 0.006, 0.003, accent, 0.112, 0.051, 0.042)
  const pad = new THREE.Group()
  pad.position.set(-0.29, -0.46, 0.32)
  pad.rotation.y = 0.18
  root.add(pad)
  box(pad, 0.24, 0.039, 0.105, cream, 0, 0.022, 0, 0.019)
  for (const x of [-0.089, 0.089]) {
    const grip = box(pad, 0.065, 0.039, 0.105, cream, x, 0.022, 0.025, 0.019)
    grip.rotation.y = x < 0 ? -0.26 : 0.26
  }
  box(pad, 0.052, 0.006, 0.017, rubber, -0.068, 0.044, -0.003, 0.003)
  box(pad, 0.017, 0.006, 0.052, rubber, -0.068, 0.044, -0.003, 0.003)
  for (const [x, z, m] of [
    [0.069, -0.022, accent],
    [0.09, 0, bronze],
    [0.048, 0, bronze],
    [0.069, 0.022, accent],
  ] as const)
    cylinder(pad, 0.008, 0.006, m, x, 0.045, z)
  for (const x of [-0.013, 0.013]) box(pad, 0.012, 0.003, 0.005, edge, x, 0.044, 0.013, 0.002)
  cylinder(pad, 0.012, 0.007, ivory, 0, 0.044, -0.018)

  function draw(title: string) {
    const c = canvas.getContext('2d')
    if (!c) return
    const gradient = c.createLinearGradient(0, 0, 0, 720)
    gradient.addColorStop(0, '#111c38')
    gradient.addColorStop(0.53, '#6a5660')
    gradient.addColorStop(1, '#122d3b')
    c.fillStyle = gradient
    c.fillRect(0, 0, 1280, 720)
    const glow = c.createRadialGradient(840, 230, 14, 840, 230, 300)
    glow.addColorStop(0, 'rgba(255,218,145,.48)')
    glow.addColorStop(1, 'rgba(255,206,135,0)')
    c.fillStyle = glow
    c.fillRect(500, 0, 680, 520)
    c.fillStyle = '#ffe1a0'
    c.beginPath()
    c.arc(840, 230, 63, 0, Math.PI * 2)
    c.fill()
    for (let i = 0; i < 70; i++) {
      const x = (i * 197 + 37) % 1280,
        y = (i * 89 + 31) % 335
      c.fillStyle = i % 7 === 0 ? '#fff0c1' : 'rgba(255,232,190,.65)'
      c.fillRect(x, y, i % 7 === 0 ? 3 : 2, i % 7 === 0 ? 3 : 2)
    }
    const mountain = (color: string, points: number[]) => {
      c.fillStyle = color
      c.beginPath()
      c.moveTo(0, 460)
      for (let i = 0; i < points.length; i += 2) c.lineTo(points[i], points[i + 1])
      c.lineTo(1280, 490)
      c.lineTo(0, 490)
      c.closePath()
      c.fill()
    }
    mountain(
      '#566072',
      [0, 390, 150, 315, 260, 384, 415, 285, 585, 405, 748, 332, 925, 393, 1090, 303, 1280, 400],
    )
    mountain(
      '#303f50',
      [0, 420, 170, 368, 350, 426, 500, 361, 680, 438, 865, 370, 1010, 428, 1160, 365, 1280, 408],
    )
    const water = c.createLinearGradient(0, 440, 0, 720)
    water.addColorStop(0, '#53616b')
    water.addColorStop(1, '#102b36')
    c.fillStyle = water
    c.fillRect(0, 455, 1280, 265)
    for (let i = 0; i < 45; i++) {
      const y = 467 + i * 5.5,
        width = 16 + ((i * 53) % 100)
      c.fillStyle = `rgba(255,213,145,${0.13 * (1 - i / 55)})`
      c.fillRect(840 - width / 2 + ((i * 23) % 35), y, width, 2)
    }
    c.fillStyle = '#202b30'
    c.beginPath()
    c.moveTo(535, 555)
    c.lineTo(690, 555)
    c.lineTo(664, 575)
    c.lineTo(564, 575)
    c.closePath()
    c.fill()
    c.fillStyle = '#eec882'
    c.fillRect(603, 530, 18, 22)
    c.fillStyle = '#293334'
    c.fillRect(600, 526, 24, 4)
    c.strokeStyle = 'rgba(255,225,169,.35)'
    c.lineWidth = 1
    c.strokeRect(28, 28, 1224, 664)
    c.textAlign = 'left'
    c.fillStyle = '#f7e7c4'
    c.shadowColor = '#14222d'
    c.shadowBlur = 12
    c.font = '500 24px sans-serif'
    c.fillText('A LITTLE JOURNEY  /  01', 70, 90)
    c.font = '600 76px serif'
    c.fillText(title || '星灯渡口', 70, 180, 600)
    c.font = '26px sans-serif'
    c.fillText('在星光落下的地方，慢慢启程', 75, 230, 600)
    c.shadowBlur = 0
    c.fillStyle = 'rgba(18,31,36,.68)'
    c.beginPath()
    c.roundRect(70, 618, 264, 54, 27)
    c.fill()
    c.fillStyle = '#f6dfb0'
    c.font = '24px sans-serif'
    c.fillText('▶  点击开始游玩', 94, 653)
    texture.needsUpdate = true
  }
  let oldTitle: string | undefined
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    ctx.signal.removeEventListener('abort', dispose)
    root.removeFromParent()
    geometries.forEach((g) => g.dispose())
    materials.forEach((m) => m.dispose())
    texture.dispose()
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  return {
    update({ config }) {
      if (disposed) return
      const [x, y, z] = config.anchors.home_console
      const changed = root.position.x !== x || root.position.y !== y || root.position.z !== z
      root.position.set(x, y, z)
      root.rotation.y = 0.08
      const title = config.cartridges[0]?.title || '星灯渡口'
      if (title !== oldTitle) {
        draw(title)
        oldTitle = title
        ctx.request()
      }
      if (changed) ctx.geometryChanged?.()
    },
    pick(ray) {
      if (disposed) return undefined
      root.updateWorldMatrix(true, true)
      return ray.intersectObject(root, true).length ? 'play' : undefined
    },
    dispose,
  }
}
