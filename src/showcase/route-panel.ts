import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { X, Footprints, ArrowUpRight, Eye, Flower2, Fence, Trash2 } from 'lucide'
import { button, el } from '../studio/controls'
import { plugins } from '../plugins/runtime'
import { ensureCatalog } from '../plugins/activation'
import { publishObstacles } from '../navigation/room'
import type { MotionDirector } from '../habitat/motion-director'
import type { HabitatStage } from '../habitat/stage'
import type { Furnishing } from './contracts'
import type { Surface } from './camera'

// Furniture dimensions drive both the rendered solids and the navigation map.
function clear(group: T.Group) {
  const resources = new Set<T.Material | T.BufferGeometry>()
  group.traverse((child) => {
    if (child instanceof T.InstancedMesh) child.dispose()
    if (child instanceof T.Mesh) {
      resources.add(child.geometry)
      for (const material of [child.material].flat()) resources.add(material)
    }
  })
  for (const r of resources) r.dispose()
  group.clear()
}
function buildBox(spec: Furnishing) {
  const all = new T.Group()
  all.name = spec.id
  all.position.fromArray(spec.center)
  all.rotation.y = spec.yaw
  const [w, h, d] = spec.size
  const wood = new T.MeshStandardMaterial({ color: 0x864531, roughness: 0.58 })
  const trim = new T.MeshStandardMaterial({ color: 0xcb914c, roughness: 0.34, metalness: 0.46 })
  const base = new T.MeshStandardMaterial({ color: 0x2b3837, roughness: 0.47 })
  function add(geo: T.BufferGeometry, material: T.Material, x: number, y: number, z: number) {
    const node = new T.Mesh(geo, material)
    node.position.set(x, y, z)
    node.castShadow = node.receiveShadow = true
    all.add(node)
    return node
  }
  const slab = (x: number, y: number, z: number, a: number, b: number, c: number, m: T.Material) =>
    add(new RoundedBoxGeometry(a, b, c, 2, 0.013), m, x, y, z)
  slab(0, -h * 0.43, 0, w * 0.95, 0.14 * h, d * 0.89, base)
  slab(0, -h * 0.08, 0, w - 0.02, h * 0.62, d - 0.02, wood)
  slab(0, h * 0.21, 0, w, 0.028, d, trim)
  if (w > 2) {
    const slat = new T.BoxGeometry(0.064, h * 0.8, 0.045)
    for (let x = -w / 2 + 0.07; x < w / 2; x += 0.092)
      for (const sign of [-1, 1]) add(slat, wood, x, h * 0.06, sign * (d / 2 - 0.025))
    slab(0, h * 0.47, 0, w, h * 0.06, d, trim)
  } else {
    for (const sign of [-1, 1])
      for (const step of [0, 1, 2, 3]) {
        slab(0, -h * 0.29 + step * 0.112 * h, sign * (d / 2 - 0.007), w - 0.03, 0.008, 0.012, base)
      }
    slab(0, h * 0.23, 0, w - 0.055, 0.012, d - 0.039, base)
    // A single original, seeded planting. Same silhouette on every reopen.
    const geo = new T.SphereGeometry(1, 7, 5)
    const leaves = [0x335e4b, 0x59805d, 0x8b9755, 0xc48445].map(
      (color) => new T.MeshStandardMaterial({ color, roughness: 0.69 }),
    )
    for (let i = 0; i < 64; i++) {
      const phi = i * 2.39996,
        depth = Math.cos(phi) * d * 0.18
      const leaf = add(
        geo,
        leaves[i % 11 === 0 ? 3 : i % 3],
        ((i % 13) / 12 - 0.5) * (w - 0.16),
        h * 0.306,
        depth,
      )
      leaf.scale.set(0.022, 0.082 + Math.sin(phi) * 0.02, 0.029)
      leaf.rotation.set(depth * 7, phi, Math.sin(phi * 1.4) * 0.77)
    }
  }
  return all
}
export async function arrange(
  stage: HabitatStage,
  surface: Surface,
  root: HTMLElement,
  initial: Furnishing[],
  signal: AbortSignal,
  run: (id: string, payload: Record<string, unknown>) => Promise<void>,
) {
  const director = await stage.motionRoom()
  const profile = director?.navigationProfile
  if (!director || !profile) throw Error('当前世界没有可步行地面。')
  await ensureCatalog(['navigation:' + profile.provider])
  signal.throwIfAborted()
  const plugin = plugins
    .list()
    .find((p) => p.extensions.some((e) => e.port === 'navigation' && e.id === profile.provider))
  if (!plugin) throw Error('未安装步行导航插件。')
  const objects = new T.Group(),
    trail = new T.Group()
  surface.scene.add(objects, trail)
  const parent = el('section', undefined, 'route-tools')
  parent.id = 'route-tools'
  parent.hidden = true
  parent.setAttribute('aria-label', '布置行走路线')
  const command = (id: string, label: string, act: () => unknown, glyph?: typeof X) => {
    const b = button(label, act, glyph)
    b.id = 'route-' + id
    return b
  }
  const row = (...items: HTMLElement[]) => {
    const div = el('div', undefined, 'route-row')
    div.append(...items)
    return div
  }
  const seats = el('select')
  seats.id = 'route-destination'
  seats.setAttribute('aria-label', '目的座椅')
  const source = surface.from.clone()
  const distance = (p: number[]) => Math.hypot(p[0] - source.x, p[2] - source.z)
  for (const item of director.seats.slice().sort((a, b) => distance(b.d.origin) - distance(a.d.origin)))
    seats.add(new Option(item.d.title, item.d.ref.objectId))
  const target = () => director.seats.find((s) => s.d.ref.objectId === seats.value)!
  const goal = () => {
    const seat = target().current()
    return new T.Vector3(...seat.origin)
      .setY(seat.ground)
      .addScaledVector(new T.Vector3(Math.sin(seat.yaw), 0, Math.cos(seat.yaw)), 0.292)
  }
  const status = el('p', '选择座椅，沿途可随时移动花箱。')
  status.id = 'route-status'
  status.setAttribute('aria-live', 'polite')
  const range = el('input')
  range.type = 'range'
  range.id = 'route-position'
  range.min = '20'
  range.max = '80'
  range.value = '52'
  range.setAttribute('aria-label', '花箱沿路线的位置')
  let boxes = structuredClone(initial)
  let last: MotionDirector['route']
  let mode: 'level' | 'top' = 'level'
  function frame() {
    const b = goal()
    const occupied = director?.snapshot()
    if (mode === 'level' && occupied?.pose && occupied.seat === seats.value) {
      const seat = target().current()
      stage.frameAt([b.x, b.y + 0.75, b.z + 0.1], seat.yaw + 0.32, 0.12, 1.07)
      return
    }
    const aspect = surface.canvas.clientWidth / surface.canvas.clientHeight
    const narrow = surface.canvas.clientWidth <= 700
    const span = b.distanceTo(source)
    const mid = source.clone().lerp(b, narrow ? 0.5 : 0.32)
    const scale = Math.max(0.537, aspect * Math.tan((19 * Math.PI) / 180))
    const radius = Math.max(4.25, (span * (narrow ? 0.5 : 0.68) + 0.87) / scale)
    const yaw = Math.atan2(b.x - source.x, b.z - source.z) - Math.PI / 2
    const top = mode === 'top'
    const at = mid.addScaledVector(new T.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), top ? 0.34 : 0.07)
    stage.frameAt(
      [at.x, at.y + (top ? 0.34 : 0.88) + (narrow ? 0.5 : 0), at.z],
      yaw,
      top ? 1.2 : 0.16,
      0.96,
      radius,
    )
  }
  function redraw() {
    surface.shadow()
    surface.request()
  }
  function paint() {
    clear(objects)
    for (const spec of boxes) objects.add(buildBox(spec))
    publishObstacles(surface.scene, objects, boxes)
    if (!director?.pending) {
      clear(trail)
      last = undefined
    }
    redraw()
  }
  function place(wall = false) {
    const b = goal(),
      delta = b.clone().sub(source),
      bounds = profile!.floor
    const c = source.clone().lerp(b, Number(range.value) / 100)
    const h = wall ? 1.12 : 0.62
    const size: Furnishing['size'] = [
      Math.min(1.14, delta.length() * 0.4),
      h,
      Math.min(0.46, delta.length() * 0.15),
    ]
    let yaw = Math.atan2(delta.x, delta.z)
    if (wall && Array.isArray(bounds)) {
      const [x0, x1, z0, z1] = bounds
      if (Math.abs(delta.x) > Math.abs(delta.z)) {
        c.z = (z0 + z1) / 2
        size[0] = z1 - z0
        yaw = Math.PI / 2
      } else {
        c.x = (x0 + x1) / 2
        size[0] = x1 - x0
        yaw = 0
      }
    }
    const box: Furnishing = {
      id: wall ? 'screen' : 'planter',
      center: [c.x, c.y + h / 2, c.z],
      size,
      yaw,
    }
    // A dropped prop may obstruct a future leg, never the current actor.
    const at = stage.workSurface()?.from
    if (at) {
      const local = at
        .clone()
        .sub(c)
        .applyAxisAngle(new T.Vector3(0, 1, 0), -yaw)
      if (
        Math.hypot(
          Math.max(0, Math.abs(local.x) - size[0] / 2),
          Math.max(0, Math.abs(local.z) - size[2] / 2),
        ) <
        profile!.body.radius + 0.08
      ) {
        status.textContent = '这里离脚下太近，请往前或往后放。'
        return
      }
    }
    boxes = [box]
    status.textContent = wall ? '隔断横穿步行区。试试请她过去。' : '可以拖动滑杆，随时调整花箱。'
    paint()
  }
  function watch(d: MotionDirector) {
    const route = d.route
    if (!route || route === last) return
    update()
    last = route
    clear(trail)
    if (!route.reachable) status.textContent = '没有可走的路线，请移开隔断。'
    else {
      const points = route.waypoints
      const kind =
        route.provider === 'direct'
          ? '直行模式'
          : route.replans
            ? '已重新规划'
            : route.lengthM >
                new T.Vector3(...points[0]).distanceTo(new T.Vector3(...points.at(-1)!)) + 0.01
              ? '绕行'
              : '直行'
      status.textContent = kind + ' · ' + (route.startTravelM + route.lengthM).toFixed(2) + ' 米'
      const ink = new T.MeshBasicMaterial({
        color: route.replans ? 0x83fbe2 : 0xffdf8f,
        depthWrite: false,
        toneMapped: false,
      })
      const circle = new T.CircleGeometry(0.025, 10).rotateX(-Math.PI / 2)
      const dots: T.Matrix4[] = []
      for (let i = 1; i < points.length; i++) {
        const a = new T.Vector3(...points[i - 1]),
          b = new T.Vector3(...points[i])
        const n = Math.ceil(a.distanceTo(b) / 0.106)
        for (let j = 0; j < n; j++) {
          const p = a.clone().lerp(b, j / n)
          dots.push(new T.Matrix4().makeTranslation(p.x, p.y + 0.014, p.z))
        }
      }
      const marks = new T.InstancedMesh(circle, ink, dots.length)
      dots.forEach((m, i) => marks.setMatrixAt(i, m))
      trail.add(marks)
    }
    redraw()
  }
  const enabled = () => !!plugins.navigation.get(profile!.provider)
  const toggle = command('toggle', '自动绕行', () => {
    if (director.pending) {
      status.textContent = '请先等这一步走完。'
      return
    }
    if (enabled()) {
      if (boxes.length) {
        status.textContent = '先清空障碍，再切换直行。'
        return
      }
      plugins.disable(plugin.id)
    } else plugins.enable(plugin.id)
    reflect()
    clear(trail)
    redraw()
    status.textContent = enabled() ? '已启用导航。' : '插件已停用，使用原有直行。'
  })
  const add = command('add', '放花箱', () => place(), Flower2)
  const wall = command('barrier', '隔断', () => place(true), Fence)
  const clean = command(
    'clear',
    '清空',
    () => {
      boxes = []
      paint()
      status.textContent = '通道已清空。'
    },
    Trash2,
  )
  const close = command(
    'close',
    '',
    () => {
      parent.hidden = true
      trail.visible = false
      redraw()
    },
    X,
  )
  close.setAttribute('aria-label', '关闭路线面板')
  const top = command(
    'top',
    '俯视',
    () => {
      mode = 'top'
      frame()
      reflect()
    },
    ArrowUpRight,
  )
  const level = command(
    'level',
    '平视',
    () => {
      mode = 'level'
      frame()
      reflect()
    },
    Eye,
  )
  function reflect() {
    for (const b of [add, wall, range]) b.disabled = !enabled()
    toggle.setAttribute('aria-pressed', String(enabled()))
    top.setAttribute('aria-pressed', String(mode === 'top'))
    level.setAttribute('aria-pressed', String(mode === 'level'))
  }
  const go = command(
    'go',
    '走近落座',
    () =>
      seatedHere()
        ? run('motion.stand', {})
        : run('motion.sit', { seat: seats.value, pose: 'crossL', hands: 'stack' }),
    Footprints,
  )
  function seatedHere() {
    const current = director?.snapshot()
    return !!current?.pose && current.seat === seats.value
  }
  function update() {
    go.lastChild!.textContent = seatedHere() ? '起身' : '走近落座'
    go.disabled = !!director?.pending
    if (seatedHere()) status.textContent = '已落座。点「平视」看近景。'
  }
  seats.onchange = () => {
    clear(trail)
    update()
    frame()
    redraw()
  }
  range.oninput = () => place()
  const title = el('h2', '行走路线')
  parent.append(
    row(title, close),
    row(seats, toggle),
    row(add, wall, clean),
    range,
    row(top, level, go),
    status,
  )
  root.append(parent)
  reflect()
  paint()
  signal.addEventListener(
    'abort',
    () => {
      publishObstacles(surface.scene, objects, [])
      clear(objects)
      clear(trail)
      objects.removeFromParent()
      trail.removeFromParent()
      parent.remove()
    },
    { once: true },
  )
  return {
    open() {
      parent.hidden = false
      trail.visible = true
      update()
      frame()
      redraw()
    },
    update,
    watch,
    visible: () => !parent.hidden,
    furniture: () => structuredClone(boxes),
    inspect: () => ({
      mode,
      enabled: enabled(),
      boxes: structuredClone(boxes),
      destination: seats.value,
      body: profile.body,
    }),
  }
}
