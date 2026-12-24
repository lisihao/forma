import * as T from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { checkStack, stackMove, type StackSpec } from '../spatial/stacks'
import { placeProjectedAnnotation, type Box2 } from '../spatial/annotation'
import { makeContainer } from './container-art'
import { makeDeck } from './deck-art'
import { makeSetting } from './setting-art'
import {
  deckGeometry,
  frameDeck,
  framingDistance,
  homeTarget,
  homeYaw,
  homePitch,
  itemHeight,
  orbitEye,
  fov,
  xOf,
  zOf,
} from './deck-geometry'

export function slotCode(i: number, columns: number) {
  return (i < columns ? 'A' : 'B') + ((i % columns) + 1)
}
const limit = T.MathUtils.clamp

function disposeScene(root: T.Object3D) {
  const owned = new Set<{ dispose: () => void }>()
  root.traverse((object) => {
    if (object instanceof T.Mesh || object instanceof T.Line) {
      owned.add(object.geometry)
      for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
        owned.add(mat)
        for (const entry of Object.values(mat)) if (entry instanceof T.Texture) owned.add(entry)
      }
    }
  })
  root.removeFromParent()
  for (const entry of owned) entry.dispose()
  root.clear()
}

function boxFrame(color: number) {
  const base = new T.BoxGeometry(6.19, 2.66, 2.56)
  const edge = new T.EdgesGeometry(base)
  base.dispose()
  const lines = new T.LineSegments(
    edge,
    new T.LineBasicMaterial({ color, transparent: true, opacity: 0.96, depthTest: false }),
  )
  lines.renderOrder = 8
  return lines
}

function markingBoard() {
  const c = document.createElement('canvas')
  c.width = 2048
  c.height = 512
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 8
  const mat = new T.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    toneMapped: false,
  })
  const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), mat)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = 0.038
  mesh.renderOrder = 1
  return {
    mesh,
    paint(spec: StackSpec, selected: string) {
      const cols = spec.plan.columns
      mesh.scale.set(6.55 * cols, 5.84, 1)
      const ctx = c.getContext('2d')!
      ctx.clearRect(0, 0, c.width, c.height)
      const w = c.width / cols,
        h = c.height / 2
      const info = checkStack(spec)
      spec.slots.forEach((slot, i) => {
        const x = (i % cols) * w,
          y = Math.floor(i / cols) * h
        const issue = info.issues.some((v) => v.slot === i)
        let drop = false
        if (selected)
          try {
            stackMove(spec, selected, i)
            drop = true
          } catch {
            /* keep dim */
          }
        const ink = issue ? '#ff8c64' : drop ? '#fff8ba' : '#e6e9d3'
        if (drop || issue) {
          ctx.fillStyle = issue ? '#ff6d413a' : '#fada4935'
          ctx.fillRect(x + 6, y + 6, w - 12, h - 12)
        }
        ctx.strokeStyle = ink
        ctx.lineWidth = drop ? 6 : 3
        ctx.setLineDash(drop ? [] : [16, 9])
        ctx.strokeRect(x + 7, y + 8, w - 14, h - 16)
        ctx.setLineDash([])
        ctx.lineWidth = 7
        for (const j of [0, 1])
          for (const k of [0, 1]) {
            const p = x + (j ? w - 11 : 11),
              q = y + (k ? h - 12 : 12)
            ctx.beginPath()
            ctx.moveTo(p + (j ? -26 : 26), q)
            ctx.lineTo(p, q)
            ctx.lineTo(p, q + (k ? -23 : 23))
            ctx.stroke()
          }
        if (!slot.length) {
          ctx.fillStyle = ink
          ctx.font = 'bold 68px Arial'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(slotCode(i, cols), x + w / 2, y + h / 2)
        }
      })
      tex.needsUpdate = true
    },
  }
}

export type DeckHit = { slot: number; id?: string }
export function createDeckView(host: HTMLElement, onFail: () => void) {
  const canvas = document.createElement('canvas')
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', '立体配载图。方向键转动，滚轮缩放。也可以点货位标签。')
  const layer = document.createElement('div')
  layer.className = 'anchors'
  const renderer = new T.WebGLRenderer({ canvas, alpha: false, antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.02
  host.append(canvas, layer)
  const scene = new T.Scene()
  scene.background = new T.Color(0xc9e0e8)
  scene.fog = new T.FogExp2(0xc9deda, 0.0041)
  const pmrem = new T.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const reflection = pmrem.fromScene(room, 0.05)
  scene.environment = reflection.texture
  scene.environmentIntensity = 0.35
  room.dispose()
  pmrem.dispose()
  const sun = new T.DirectionalLight(0xffefd3, 3.25)
  sun.position.set(-22, 29, 8)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 30, bottom: -30, near: 0.5, far: 95 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = -0.00014
  sun.shadow.normalBias = 0.018
  sun.shadow.radius = 2.5
  const sky = new T.HemisphereLight(0xc7e3fa, 0xbab0a2, 1.12)
  const rim = new T.DirectionalLight(0xe0f3ff, 0.67)
  rim.position.set(9, 14, -17)
  scene.add(sun, sky, rim)
  const camera = new T.PerspectiveCamera(fov, 1, 0.12, 420)
  const target = homeTarget()
  let yaw = homeYaw,
    pitch = homePitch,
    zoom = 1,
    fitDistance = 45
  let cols = 4,
    active = false,
    disposed = false,
    frames = 0
  let ground = new T.Group()
  let lastEnvironment = '',
    lastItems = ''
  const guides = markingBoard()
  const edge = boxFrame(0xfffbb5)
  scene.add(guides.mesh, edge)
  const goods = new Map<string, T.Group>()
  let geometry: ReturnType<typeof deckGeometry> = { picks: [], targets: [] }
  type Marker = {
    pin: HTMLButtonElement
    point: T.Vector3
    end: T.Vector3
    line: SVGLineElement
    slot: number
    width: number
    height: number
  }
  const pins: Marker[] = []
  const ns = 'http://www.w3.org/2000/svg'
  const leads = document.createElementNS(ns, 'svg')
  layer.append(leads)
  const ray = new T.Raycaster()
  const vec = new T.Vector3()
  let raf: number | undefined
  let lastSelected = ''
  let floated: T.Group | undefined
  const homePosition = new T.Vector3()
  let width = 0,
    height = 0
  const markerResize = new ResizeObserver((entries) => {
    let changed = false
    for (const entry of entries) {
      const marker = pins.find((m) => m.pin === entry.target)
      if (!marker || marker.pin.hidden) continue
      const box = marker.pin.getBoundingClientRect()
      if (
        box.width > 0 &&
        box.height > 0 &&
        (Math.abs(marker.width - box.width) > 0.1 || Math.abs(marker.height - box.height) > 0.1)
      ) {
        marker.width = box.width
        marker.height = box.height
        changed = true
      }
    }
    if (changed) queue()
  })
  // Reconsider hidden labels after content or viewport changes. Measure in a
  // batch only at those boundaries, never during camera animation frames.
  function measureMarkers() {
    if (layer.hidden || host.hidden) return
    for (const m of pins) m.pin.hidden = false
    for (const m of pins) {
      const box = m.pin.getBoundingClientRect()
      if (box.width > 0 && box.height > 0) {
        m.width = box.width
        m.height = box.height
      }
    }
  }
  function pose() {
    orbitEye(target, yaw, pitch, fitDistance / zoom, camera.position)
    camera.lookAt(target)
    camera.updateMatrixWorld()
  }
  function project(v: T.Vector3) {
    vec.copy(v).project(camera)
    return {
      x: ((1 + vec.x) * width) / 2,
      y: ((1 - vec.y) * height) / 2,
      near: vec.z >= -1 && vec.z <= 1,
    }
  }
  function annotate() {
    if (layer.hidden) return
    const occupied: Box2[] = []
    const viewport = { x: 0, y: 0, w: width, h: height }
    for (const m of pins) {
      const end = project(m.end),
        box = project(m.point)
      const dir = m.slot < cols ? -1 : 1
      const placed = placeProjectedAnnotation(
        viewport,
        { ...box, visible: box.near },
        { ...end, visible: end.near },
        { w: m.width, h: m.height },
        dir,
        width < 560 ? 10 : 17,
        occupied,
      )
      m.pin.hidden = !placed
      m.line.style.display = placed ? '' : 'none'
      if (!placed) continue
      occupied.push(placed)
      const x = placed.x + placed.w / 2,
        y = placed.y + placed.h / 2
      m.pin.style.transform = 'translate(' + placed.x + 'px,' + placed.y + 'px)'
      m.line.setAttribute('x1', String(x))
      m.line.setAttribute('y1', String(y))
      m.line.setAttribute('x2', String(end.x))
      m.line.setAttribute('y2', String(end.y))
    }
  }
  function draw() {
    if (raf !== undefined) {
      cancelAnimationFrame(raf)
      raf = undefined
    }
    if (disposed || !active || !width || !height) return
    pose()
    renderer.render(scene, camera)
    frames++
    annotate()
  }
  function queue() {
    if (active && raf === undefined && !disposed) raf = requestAnimationFrame(draw)
  }
  function fit() {
    if (!active) return
    width = host.clientWidth
    height = host.clientHeight
    if (!width || !height) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    fitDistance = framingDistance(cols, camera.aspect)
  }
  function resize() {
    fit()
    measureMarkers()
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  function reset(top = false) {
    yaw = top ? 0 : homeYaw
    pitch = top ? 1.569 : frameDeck(geometry, fitDistance).pitch
    target.copy(homeTarget())
    zoom = 1
    draw()
  }
  function endLift() {
    if (!floated) return
    floated.position.copy(homePosition)
    edge.position.copy(homePosition).y += 1.295
    floated = undefined
    queue()
  }
  function show(spec: StackSpec, selected: string) {
    endLift()
    active = true
    host.hidden = false
    cols = spec.plan.columns
    const env = spec.plan.site + cols,
      change = env !== lastEnvironment
    if (change) {
      disposeScene(ground)
      ground = new T.Group()
      ground.add(makeSetting(spec.plan.site, cols), makeDeck(spec.plan.site, cols))
      scene.add(ground)
      lastEnvironment = env
    }
    const version = JSON.stringify(spec.items)
    if (lastItems !== version) {
      for (const object of goods.values()) disposeScene(object)
      goods.clear()
      for (const item of spec.items) {
        const obj = makeContainer(item)
        obj.traverse((part) => {
          if (part instanceof T.Mesh && !part.material.transparent) {
            part.castShadow = true
            part.receiveShadow = true
          }
        })
        goods.set(item.id, obj)
        scene.add(obj)
      }
      lastItems = version
    }
    for (const obj of goods.values()) obj.visible = false
    const placed = checkStack(spec)
    geometry = deckGeometry(spec, selected)
    if (pins.length !== cols * 2) {
      markerResize.disconnect()
      pins.length = 0
      layer.replaceChildren(leads)
      leads.replaceChildren()
      spec.slots.forEach((_, i) => {
        const pin = document.createElement('button')
        pin.className = 'dock-label'
        pin.type = 'button'
        pin.dataset.slot = String(i)
        const line = document.createElementNS(ns, 'line')
        pins.push({
          slot: i,
          pin,
          line,
          point: new T.Vector3(),
          end: new T.Vector3(),
          width: width < 560 ? 42 : innerWidth <= 1000 ? 55 : 92,
          height: 30,
        })
        leads.append(line)
        layer.append(pin)
        markerResize.observe(pin)
      })
    }
    edge.visible = false
    lastSelected = selected
    spec.slots.forEach((slot, i) => {
      const x = xOf(i, cols),
        z = zOf(i, cols),
        label = slotCode(i, cols)
      const fault = placed.issues.find((f) => f.slot === i)
      const m = pins[i],
        dir = i < cols ? -1 : 1
      const h = slot.length * 2.62
      m.end.set(x, i < cols ? h + 0.09 : 0.08, z + 1.1 * dir)
      const frontHeight = (spec.slots[i + cols]?.length ?? 0) * 2.62
      m.point.set(
        x,
        i < cols ? Math.max(2.7, h, frontHeight - 1.4) + 0.15 : -0.68,
        z + (i < cols ? 2.0 : 3.3) * dir,
      )
      m.pin.dataset.flag = fault ? 'alert' : slot.length ? 'stock' : 'open'
      m.pin.classList.toggle('chosen', slot.includes(selected))
      m.pin.textContent = label
      const weight = slot.reduce((sum, id) => sum + spec.items.find((item) => item.id === id)!.massT, 0)
      if (weight) {
        const tag = document.createElement('span')
        tag.textContent = weight + ' t'
        m.pin.append(tag)
      }
      let allowed = false,
        reason = ''
      if (selected)
        try {
          stackMove(spec, selected, i)
          allowed = true
        } catch (error) {
          reason = error instanceof Error ? error.message : '不可放入'
        }
      m.pin.dataset.rule = selected ? (allowed ? '可放入' : reason) : ''
      m.pin.classList.toggle('blocked', !!selected && !allowed && !slot.includes(selected))
      if (selected) {
        const extra = m.pin.querySelector('span') ?? document.createElement('span')
        extra.textContent = slot.includes(selected) ? '已选' : allowed ? '可放入' : '不可放'
        m.pin.append(extra)
      }
      m.pin.classList.toggle('available', allowed)
      const summary = [
        label,
        ...slot.map((id) => {
          const a = spec.items.find((item) => item.id === id)!
          return a.id + ' ' + a.massT + ' 吨，第 ' + a.rank + ' 批'
        }),
        fault?.message,
      ]
        .filter(Boolean)
        .join(' · ')
      m.pin.title =
        summary + (slot.length ? '' : ' · 空位') + (selected ? ' · ' + m.pin.dataset.rule : '')
      m.pin.setAttribute('aria-label', m.pin.title)
      slot.forEach((id, k) => {
        const obj = goods.get(id)!
        obj.visible = true
        obj.position.set(x, itemHeight(k, selected === id), z)
        if (selected === id) {
          edge.position.copy(obj.position)
          edge.position.y += 1.295
          edge.visible = true
        }
      })
    })
    measureMarkers()
    guides.paint(spec, selected)
    renderer.shadowMap.needsUpdate = true
    if (change || width !== host.clientWidth || height !== host.clientHeight) fit()
    if (change) reset()
    else draw()
  }
  function cast(x: number, y: number) {
    if (!active || !width || !height) return
    const box = host.getBoundingClientRect()
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) return
    ray.setFromCamera(
      new T.Vector2(((x - box.left) * 2) / width - 1, 1 - ((y - box.top) * 2) / height),
      camera,
    )
    return ray.ray
  }
  function pick(x: number, y: number, ignore?: string): DeckHit | undefined {
    const r = cast(x, y)
    if (!r) return
    let distance = Infinity,
      hit: DeckHit | undefined
    for (const m of geometry.picks) {
      if (ignore && m.id === ignore) continue
      const p = r.intersectBox(m.box, vec)
      if (p && p.distanceTo(r.origin) < distance) {
        distance = p.distanceTo(r.origin)
        hit = { slot: m.slot, id: m.id }
      }
    }
    return hit
  }
  function lift(id: string, x: number, y: number) {
    const r = cast(x, y),
      obj = goods.get(id)
    if (!r || !obj || !obj.visible || lastSelected !== id) return
    if (!floated) {
      homePosition.copy(obj.position)
      floated = obj
    }
    const point = r.intersectPlane(new T.Plane(new T.Vector3(0, 1, 0), -homePosition.y - 1.84), vec)
    if (point) {
      edge.position.copy(point)
      obj.position.copy(point)
      obj.position.y -= 1.295
      queue()
    }
  }
  const lost = (event: Event) => {
    event.preventDefault()
    onFail()
  }
  canvas.addEventListener('webglcontextlost', lost)
  return {
    show,
    pick,
    reset,
    lift,
    endLift,
    get draws() {
      return frames
    },
    get buffer() {
      return [canvas.width, canvas.height]
    },
    get stats() {
      return { drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles }
    },
    get inspection() {
      const rect = host.getBoundingClientRect()
      const centers = geometry.targets.map((box, slot) => {
        const center = box.getCenter(new T.Vector3())
        center.y = box.max.y
        const p = project(center)
        return { slot, x: rect.left + p.x, y: rect.top + p.y }
      })
      return { yaw, pitch, zoom, centers }
    },
    get markers() {
      return !layer.hidden
    },
    markersVisible(value: boolean) {
      layer.hidden = !value
      if (value) {
        measureMarkers()
        annotate()
      }
    },
    orbit(dx: number, dy: number) {
      yaw -= dx * 0.007
      pitch = limit(pitch + dy * 0.006, 0.18, 1.569)
      queue()
    },
    zoom(factor: number) {
      zoom = limit(zoom * factor, 0.62, 5.5)
      queue()
    },
    pan(dx: number, dy: number) {
      const step = (((2 * fitDistance) / zoom) * Math.tan((camera.fov * Math.PI) / 360)) / height
      target.x = limit(target.x + step * (-dx * Math.cos(yaw) - dy * Math.sin(yaw)), -24, 24)
      target.z = limit(target.z + step * (dx * Math.sin(yaw) - dy * Math.cos(yaw)), -16, 16)
      queue()
    },
    pause() {
      endLift()
      active = false
      host.hidden = true
    },
    dispose() {
      if (disposed) return
      disposed = true
      active = false
      observer.disconnect()
      markerResize.disconnect()
      if (raf !== undefined) cancelAnimationFrame(raf)
      canvas.removeEventListener('webglcontextlost', lost)
      disposeScene(scene)
      sun.shadow.dispose()
      reflection.dispose()
      renderer.dispose()
      host.replaceChildren()
    },
  }
}
export type DeckView = ReturnType<typeof createDeckView>
