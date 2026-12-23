import * as THREE from 'three'
import type { GlbAsset } from './glb'
import type { Projection } from './layout'
import type { Change } from './space-contract'
import { movable } from './layout'
import type { Piece } from './upholstery'

type Options = {
  onChange: (change: Change) => void
  onSelect?: (id: string, partKey: string) => void
  error?: (message: string) => void
  backend?: 'auto' | 'cpu' | 'gpu'
  onRender?: () => void
  insets?: () => { top: number; right: number; bottom: number; left: number }
  initialView?: { azimuth: number; elevation: number }
  /** Optional spatial drop targets. They are ground markings, never pickable mesh IDs. */
  regions?: () => readonly GroundRegion[]
}
export type GroundRegion = { x: number; z: number; w: number; d: number; color: number }
export type ViewAsset = { parts: Pick<GlbAsset['parts'][number], 'key' | 'primitives'>[] }
type Primitive = GlbAsset['parts'][number]['primitives'][number]
type Hit = { id: string; partKey: string; index: number; point: { x: number; y: number; z: number } }
type MeshInfo = { id: string; partKey: string; index: number; movable: boolean }

/** The same basis as soft-parts.axes: yaw rotates x toward +z. */
export function pieceMatrix(p: Pick<Piece, 'x' | 'y' | 'z' | 'yaw' | 'tilt' | 'roll'>): THREE.Matrix4 {
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw),
    ct = Math.cos(p.tilt),
    st = Math.sin(p.tilt),
    cr = Math.cos(p.roll),
    sr = Math.sin(p.roll)
  return new THREE.Matrix4().set(
    c * cr,
    -c * sr * ct - s * st,
    c * sr * st - s * ct,
    p.x,
    sr,
    cr * ct,
    -cr * st,
    p.y,
    s * cr,
    -s * sr * ct + c * st,
    s * sr * st + c * ct,
    p.z,
    0,
    0,
    0,
    1,
  )
}
export function partTransform(
  original: Piece,
  projected: Piece,
  pose: { x: number; z: number; yaw: number },
): THREE.Matrix4 {
  const root = new THREE.Matrix4().makeRotationY(-pose.yaw).setPosition(pose.x, 0, pose.z)
  return root.multiply(pieceMatrix(projected)).multiply(pieceMatrix(original).invert())
}

/** Render and pick exactly the same triangles for both rendering backends. */
export function mountAssetView(element: HTMLElement, options: Options) {
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', '三维资产舞台')
  element.appendChild(canvas)
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0xe9e6df)
  const camera = new THREE.PerspectiveCamera(37, 1, 0.01, 10000)
  const model = new THREE.Group()
  scene.add(model)
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9d9486, 2.0))
  const light = new THREE.DirectionalLight(0xfff8ee, 2.3)
  light.position.set(-3, 8, 5)
  light.castShadow = true
  light.shadow.mapSize.set(2048, 2048)
  light.shadow.bias = -0.00015
  light.shadow.normalBias = 0.008
  light.shadow.radius = 4
  scene.add(light, light.target)
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(2000, 2000),
    new THREE.MeshStandardMaterial({ color: 0xd9d5cd, roughness: 1 }),
  )
  floor.receiveShadow = true
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -0.012
  scene.add(floor)
  const grid = new THREE.GridHelper(200, 200, 0xbcb6ab, 0xcac5bc)
  grid.position.y = -0.008
  ;(grid.material as THREE.Material).transparent = true
  ;(grid.material as THREE.Material).opacity = 0.12
  scene.add(grid)
  const pads = new THREE.Group()
  scene.add(pads)
  let regions: readonly GroundRegion[] = []
  function clearPads() {
    for (const o of pads.children) {
      const m = o as THREE.Mesh
      m.geometry.dispose()
      ;(m.material as THREE.Material).dispose()
    }
    pads.clear()
  }
  function updatePads() {
    const next = options.regions?.() ?? []
    if (
      next.length > 24 ||
      next.some(
        (p) =>
          !Number.isInteger(p.color) ||
          p.color < 0 ||
          p.color > 0xffffff ||
          ![p.w, p.d, p.x, p.z].every(Number.isFinite) ||
          p.w < 0.1 ||
          p.d < 0.1 ||
          p.w > 100 ||
          p.d > 100,
      )
    )
      throw Error('无效的分区图层')
    if (JSON.stringify(next) === JSON.stringify(regions)) return
    clearPads()
    regions = next.map((r) => ({ ...r }))
    if (renderer)
      for (const r of regions) {
        const face = new THREE.Mesh(
          new THREE.PlaneGeometry(r.w - 0.075, r.d - 0.075),
          new THREE.MeshStandardMaterial({
            color: r.color,
            roughness: 1,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -2,
          }),
        )
        face.rotation.x = -Math.PI / 2
        face.position.set(r.x, -0.007, r.z)
        face.receiveShadow = true
        pads.add(face)
      }
  }
  let renderer: THREE.WebGLRenderer | undefined
  if (options.backend !== 'cpu') {
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false })
      renderer.shadowMap.enabled = true
      renderer.shadowMap.type = THREE.PCFShadowMap
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    } catch (e) {
      if (options.backend === 'gpu')
        options.error?.(`图形加速不可用，使用软件渲染：${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const backend: 'gpu' | 'cpu' = renderer ? 'gpu' : 'cpu'
  // A failed WebGL context can prevent acquiring a 2D context on the same canvas.
  let surface = canvas
  if (!renderer && !canvas.getContext('2d')) {
    surface = document.createElement('canvas')
    surface.style.cssText = canvas.style.cssText
    surface.tabIndex = 0
    surface.setAttribute('aria-label', '三维资产舞台')
    canvas.replaceWith(surface)
  }
  const ctx = renderer ? null : surface.getContext('2d')
  let view: Projection | undefined,
    revision = 0,
    generation = 0,
    disposed = false,
    framed = false
  let target = new THREE.Vector3(),
    distance = 6,
    azimuth = Number.isFinite(options.initialView?.azimuth) ? options.initialView!.azimuth : 0.75,
    elevation = Number.isFinite(options.initialView?.elevation)
      ? Math.max(0.12, Math.min(1.5, options.initialView!.elevation))
      : 0.58
  let lastFreeView = { azimuth, elevation },
    isTopDown = false
  let viewWidth = 1,
    viewHeight = 1,
    usableRatio = 1
  let meshes: THREE.Mesh[] = []
  let meshCache = new Map<string, { mesh: THREE.Mesh; primitive: Primitive }>()
  let shadows: { x: number; z: number; rx: number; rz: number }[] = []
  const shadowGroup = new THREE.Group()
  scene.add(shadowGroup)
  const raycaster = new THREE.Raycaster(),
    pointer = new THREE.Vector2()
  let drag:
    | {
        pointer: number
        generation: number
        x: number
        y: number
        anchor: THREE.Vector3
        height: number
        currentX: number
        currentY: number
        deltaX: number
        deltaZ: number
        matrices: { mesh: THREE.Mesh; matrix: THREE.Matrix4 }[]
        hit?: Hit
        root: boolean
        moved: boolean
        azimuth: number
        elevation: number
      }
    | undefined
  function cameraUpdate() {
    // Camera-relative depth precision keeps ground markings and fine parts
    // distinct across both desktop objects and multi-metre work areas.
    camera.near = Math.max(0.002, distance * 0.016)
    camera.far = Math.max(80, distance * 15)
    camera.position.set(
      target.x + distance * Math.cos(elevation) * Math.sin(azimuth),
      target.y + distance * Math.sin(elevation),
      target.z + distance * Math.cos(elevation) * Math.cos(azimuth),
    )
    camera.lookAt(target)
    camera.updateMatrixWorld()
    camera.updateProjectionMatrix()
  }
  function size() {
    const rect = element.getBoundingClientRect(),
      w = Math.max(1, Math.round(rect.width)),
      h = Math.max(1, Math.round(rect.height))
    const raw = options.insets?.() ?? { top: 0, right: 0, bottom: 0, left: 0 }
    const safe = (n: number, max: number) => (Number.isFinite(n) ? Math.max(0, Math.min(n, max)) : 0)
    const left = safe(raw.left, w * 0.45),
      right = safe(raw.right, w * 0.45),
      top = safe(raw.top, h * 0.45),
      bottom = safe(raw.bottom, h * 0.45)
    const newRatio = Math.min((w - left - right) / w, (h - top - bottom) / h)
    const oldFov = Math.min(1, viewWidth / viewHeight) * usableRatio
    const newFov = Math.min(1, w / h) * newRatio
    if (
      framed &&
      oldFov > 0 &&
      newFov > 0 &&
      (w !== viewWidth || h !== viewHeight || usableRatio !== newRatio)
    )
      distance *= oldFov / newFov
    viewWidth = w
    viewHeight = h
    usableRatio = newRatio
    camera.aspect = w / h
    camera.setViewOffset(w, h, -(left - right) / 2, -(top - bottom) / 2, w, h)
    cameraUpdate()
    if (renderer) renderer.setSize(w, h, false)
    else {
      const scale = Math.min(1, 720 / w, 540 / h)
      surface.width = Math.max(1, Math.round(w * scale))
      surface.height = Math.max(1, Math.round(h * scale))
    }
  }
  function project(x: number, y: number, z: number) {
    const p = new THREE.Vector3(x, y, z).project(camera),
      rect = surface.getBoundingClientRect()
    return {
      x: ((p.x + 1) * rect.width) / 2,
      y: ((1 - p.y) * rect.height) / 2,
      depth: p.z,
      visible: p.z >= -1 && p.z <= 1,
    }
  }
  function worldPoint(id: string, partKey: string, x: number, y: number, z: number) {
    const mesh = meshes.find((m) => {
      const data = m.userData as MeshInfo
      return data.id === id && data.partKey === partKey
    })
    if (!mesh) return undefined
    return new THREE.Vector3(x, y, z).applyMatrix4(mesh.matrix)
  }
  /** Projects an asset-local anchor using the currently displayed part matrix, including drag preview. */
  function projectPart(id: string, partKey: string, x: number, y: number, z: number) {
    const p = worldPoint(id, partKey, x, y, z)
    return p && project(p.x, p.y, p.z)
  }
  function hit(x: number, y: number): Hit | undefined {
    const rect = surface.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    pointer.set((x / rect.width) * 2 - 1, 1 - (y / rect.height) * 2)
    raycaster.setFromCamera(pointer, camera)
    const found = raycaster.intersectObjects(meshes, false)[0]
    if (!found) return
    const data = found.object.userData as MeshInfo
    return {
      id: data.id,
      partKey: data.partKey,
      index: data.index,
      point: { x: found.point.x, y: found.point.y, z: found.point.z },
    }
  }
  function planeAt(x: number, y: number, height: number) {
    const rect = surface.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    pointer.set((x / rect.width) * 2 - 1, 1 - (y / rect.height) * 2)
    raycaster.setFromCamera(pointer, camera)
    return (
      raycaster.ray.intersectPlane(
        new THREE.Plane(new THREE.Vector3(0, 1, 0), -height),
        new THREE.Vector3(),
      ) ?? undefined
    )
  }
  function clearModel() {
    for (const mesh of meshes) {
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
    meshes = []
    meshCache.clear()
    model.clear()
    for (const child of shadowGroup.children.slice()) {
      const shadow = child as THREE.Mesh
      shadow.geometry.dispose()
      ;(shadow.material as THREE.Material).dispose()
      shadowGroup.remove(shadow)
    }
    shadows = []
  }
  function clearShadows() {
    for (const child of shadowGroup.children.slice()) {
      const shadow = child as THREE.Mesh
      shadow.geometry.dispose()
      ;(shadow.material as THREE.Material).dispose()
      shadowGroup.remove(shadow)
    }
    shadows = []
  }
  function resetCamera() {
    if (disposed) return
    const box = new THREE.Box3().setFromObject(model)
    for (const { x, z, w, d } of regions)
      for (const sign of [-1, 1])
        box.expandByPoint(new THREE.Vector3(x + (w / 2) * sign, 0, z + (d / 2) * sign))
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3()),
        extent = box.getSize(new THREE.Vector3())
      target = center
      const halfFov = THREE.MathUtils.degToRad(camera.fov / 2)
      const radius = Math.max(0.35, extent.length() / 2)
      distance =
        ((radius / Math.sin(Math.min(halfFov, Math.atan(Math.tan(halfFov) * camera.aspect)))) * 1.15) /
        usableRatio
    } else {
      target.set((view?.room.w ?? 4) / 2, 0.5, (view?.room.d ?? 4) / 2)
      distance = 6
    }
    azimuth = Number.isFinite(options.initialView?.azimuth) ? options.initialView!.azimuth : 0.75
    elevation = Number.isFinite(options.initialView?.elevation)
      ? Math.max(0.12, Math.min(1.5, options.initialView!.elevation))
      : 0.58
    lastFreeView = { azimuth, elevation }
    isTopDown = false
    cameraUpdate()
    render()
  }
  function software() {
    if (!ctx) return
    const w = surface.width,
      h = surface.height,
      image = ctx.createImageData(w, h),
      data = image.data,
      depth = new Float32Array(w * h)
    depth.fill(Infinity)
    const inv = new THREE.Matrix4().multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse)
    const origin = camera.position,
      sample = new THREE.Vector3()
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4,
          t = y / h
        let tone = 0,
          pad = -1
        sample
          .set(((x + 0.5) / w) * 2 - 1, 1 - ((y + 0.5) / h) * 2, 0.5)
          .applyMatrix4(inv)
          .sub(origin)
        if (sample.y < -1e-7) {
          const k = -origin.y / sample.y,
            gx = origin.x + sample.x * k,
            gz = origin.z + sample.z * k
          if (k > 0) {
            tone = -5
            for (const r of regions)
              if (Math.abs(gx - r.x) < (r.w - 0.075) / 2 && Math.abs(gz - r.z) < (r.d - 0.075) / 2)
                pad = r.color
            const line = Math.min(Math.abs(gx - Math.round(gx)), Math.abs(gz - Math.round(gz)))
            if (line < 0.008 * Math.max(1, k)) tone -= 5
            for (const shadow of shadows) {
              const q = ((gx - shadow.x) / shadow.rx) ** 2 + ((gz - shadow.z) / shadow.rz) ** 2
              if (q < 1) tone -= 18 * (1 - q) ** 2
            }
          }
        }
        data[i] = (pad < 0 ? 235 - t * 18 : pad >> 16) + tone
        data[i + 1] = (pad < 0 ? 232 - t * 18 : (pad >> 8) & 255) + tone
        data[i + 2] = (pad < 0 ? 225 - t * 17 : pad & 255) + tone
        data[i + 3] = 255
      }
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const a = new THREE.Vector3(),
      b = new THREE.Vector3(),
      c = new THREE.Vector3(),
      normal = new THREE.Vector3(),
      lightDir = new THREE.Vector3(-0.4, 1, 0.5).normalize()
    for (const mesh of meshes) {
      const geom = mesh.geometry,
        pos = geom.getAttribute('position'),
        idx = geom.getIndex()
      if (!idx) continue
      const matrix = new THREE.Matrix4().multiplyMatrices(vp, mesh.matrixWorld),
        color = (mesh.material as THREE.MeshStandardMaterial).color
      for (let n = 0; n < idx.count; n += 3) {
        a.fromBufferAttribute(pos, idx.getX(n))
        b.fromBufferAttribute(pos, idx.getX(n + 1))
        c.fromBufferAttribute(pos, idx.getX(n + 2))
        normal
          .subVectors(b, a)
          .cross(new THREE.Vector3().subVectors(c, a))
          .transformDirection(mesh.matrixWorld)
          .normalize()
        const shade = 0.46 + 0.54 * Math.abs(normal.dot(lightDir))
        a.applyMatrix4(matrix)
        b.applyMatrix4(matrix)
        c.applyMatrix4(matrix)
        if ([a, b, c].some((p) => p.z < -1 || p.z > 1)) continue
        const ax = ((a.x + 1) * w) / 2,
          ay = ((1 - a.y) * h) / 2,
          bx = ((b.x + 1) * w) / 2,
          by = ((1 - b.y) * h) / 2,
          cx = ((c.x + 1) * w) / 2,
          cy = ((1 - c.y) * h) / 2
        const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if (Math.abs(den) < 0.01) continue
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))),
          x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx))),
          y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))),
          y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)))
        for (let y = y0; y <= y1; y++)
          for (let x = x0; x <= x1; x++) {
            const u = ((by - cy) * (x + 0.5 - cx) + (cx - bx) * (y + 0.5 - cy)) / den,
              v = ((cy - ay) * (x + 0.5 - cx) + (ax - cx) * (y + 0.5 - cy)) / den,
              t = 1 - u - v
            if (u < 0 || v < 0 || t < 0) continue
            const z = u * a.z + v * b.z + t * c.z,
              j = y * w + x
            if (z >= depth[j]) continue
            depth[j] = z
            const k = j * 4
            data[k] = Math.round(Math.pow(color.r * shade, 1 / 2.2) * 255)
            data[k + 1] = Math.round(Math.pow(color.g * shade, 1 / 2.2) * 255)
            data[k + 2] = Math.round(Math.pow(color.b * shade, 1 / 2.2) * 255)
          }
      }
    }
    ctx.putImageData(image, 0, 0)
  }
  let ready = false
  function render() {
    if (disposed) return
    scene.updateMatrixWorld(true)
    if (renderer) renderer.render(scene, camera)
    else software()
    if (ready) options.onRender?.()
  }
  function show(next: Projection, assets: Readonly<Record<string, ViewAsset>>, nextRevision: number) {
    if (disposed) return
    updatePads()
    generation++
    drag = undefined
    view = next
    revision = nextRevision
    const previous = meshCache
    meshCache = new Map()
    const nextMeshes: THREE.Mesh[] = []
    clearShadows()
    for (const row of next.rows) {
      const asset = assets[row.item.key]
      if (!asset) {
        options.error?.(`缺少资产：${row.item.name}`)
        continue
      }
      const original = row.item.model?.pieces,
        projected = row.actor.model.pieces
      if (
        !original ||
        original.length !== asset.parts.length ||
        projected.length !== asset.parts.length
      ) {
        options.error?.(`资产部件与场景不一致：${row.item.name}`)
        continue
      }
      asset.parts.forEach((part, index) => {
        const transform = partTransform(original[index], projected[index], row.object.pose)
        part.primitives.forEach((primitive, primitiveIndex) => {
          const key = JSON.stringify([row.id, part.key, primitiveIndex])
          const old = previous.get(key)
          const same =
            old &&
            old.primitive.positions === primitive.positions &&
            old.primitive.normals === primitive.normals &&
            old.primitive.indices === primitive.indices
          let mesh: THREE.Mesh
          if (same) {
            mesh = old.mesh
            previous.delete(key)
          } else {
            const geometry = new THREE.BufferGeometry()
            geometry.setAttribute('position', new THREE.BufferAttribute(primitive.positions, 3))
            geometry.setAttribute('normal', new THREE.BufferAttribute(primitive.normals, 3))
            geometry.setIndex(new THREE.BufferAttribute(primitive.indices, 1))
            mesh = new THREE.Mesh(
              geometry,
              new THREE.MeshStandardMaterial({
                roughness: 0.72,
                metalness: 0.08,
                side: THREE.DoubleSide,
              }),
            )
            mesh.matrixAutoUpdate = false
            mesh.castShadow = true
            mesh.receiveShadow = true
            model.add(mesh)
          }
          ;(mesh.material as THREE.MeshStandardMaterial).color.setHex(primitive.color)
          mesh.matrix.copy(transform)
          mesh.matrixWorldNeedsUpdate = true
          mesh.userData = {
            id: row.id,
            partKey: part.key,
            index,
            movable: movable(original[index]),
          } satisfies MeshInfo
          nextMeshes.push(mesh)
          meshCache.set(key, { mesh, primitive })
        })
      })
    }
    for (const { mesh } of previous.values()) {
      model.remove(mesh)
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
    meshes = nextMeshes
    scene.updateMatrixWorld(true)
    const sceneBounds = new THREE.Box3().setFromObject(model)
    if (!sceneBounds.isEmpty()) {
      const center = sceneBounds.getCenter(new THREE.Vector3()),
        extent = sceneBounds.getSize(new THREE.Vector3()),
        span = Math.max(2, extent.length() * 1.5)
      light.position.copy(center).add(new THREE.Vector3(-span, span * 2, span))
      light.target.position.copy(center)
      const shadowCamera = light.shadow.camera
      shadowCamera.left = -span
      shadowCamera.right = span
      shadowCamera.top = span
      shadowCamera.bottom = -span
      shadowCamera.near = 0.01
      shadowCamera.far = span * 6
      shadowCamera.updateProjectionMatrix()
    }
    for (const row of next.rows) {
      const owned = meshes.filter((m) => (m.userData as MeshInfo).id === row.id)
      if (!owned.length) continue
      const bounds = new THREE.Box3()
      for (const mesh of owned) bounds.union(new THREE.Box3().setFromObject(mesh))
      if (bounds.isEmpty()) continue
      const center = bounds.getCenter(new THREE.Vector3()),
        extent = bounds.getSize(new THREE.Vector3())
      const shadow = {
        x: center.x,
        z: center.z,
        rx: Math.max(0.1, extent.x * 0.65),
        rz: Math.max(0.1, extent.z * 0.65),
      }
      shadows.push(shadow)
      for (let i = 0; i < 5; i++) {
        const disk = new THREE.Mesh(
          new THREE.CircleGeometry(1, 40),
          new THREE.MeshBasicMaterial({
            color: 0x544c43,
            transparent: true,
            opacity: 0.028,
            depthWrite: false,
          }),
        )
        disk.rotation.x = -Math.PI / 2
        disk.position.set(shadow.x, -0.006 + i * 0.0001, shadow.z)
        disk.scale.set(shadow.rx * (1 - i * 0.13), shadow.rz * (1 - i * 0.13), 1)
        shadowGroup.add(disk)
      }
    }
    size()
    if (!framed && meshes.length) {
      framed = true
      resetCamera()
    } else render()
  }
  function position(e: PointerEvent | WheelEvent) {
    const r = surface.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  function previewDrag() {
    const d = drag
    if (!d || !d.hit || !d.moved || d.generation !== generation) return
    const point = planeAt(d.currentX, d.currentY, d.height)
    if (!point) return
    d.deltaX = point.x - d.anchor.x
    d.deltaZ = point.z - d.anchor.z
    const translation = new THREE.Matrix4().makeTranslation(d.deltaX, 0, d.deltaZ)
    for (const entry of d.matrices) {
      entry.mesh.matrix.copy(translation).multiply(entry.matrix)
      entry.mesh.matrixWorldNeedsUpdate = true
    }
  }
  function restoreDrag(d: NonNullable<typeof drag>) {
    for (const entry of d.matrices) {
      entry.mesh.matrix.copy(entry.matrix)
      entry.mesh.matrixWorldNeedsUpdate = true
    }
  }
  function down(e: PointerEvent) {
    if (disposed || e.button !== 0 || drag) return
    const p = position(e),
      selected = hit(p.x, p.y),
      height = selected?.point.y ?? 0,
      anchor = planeAt(p.x, p.y, height)
    if (!anchor) return
    const info =
      selected &&
      (meshes.find(
        (m) =>
          (m.userData as MeshInfo).id === selected.id &&
          (m.userData as MeshInfo).partKey === selected.partKey,
      )?.userData as MeshInfo | undefined)
    const root = e.shiftKey || !info?.movable
    const matrices = selected
      ? meshes
          .filter((m) => {
            const data = m.userData as MeshInfo
            return data.id === selected.id && (root || data.partKey === selected.partKey)
          })
          .map((mesh) => ({ mesh, matrix: mesh.matrix.clone() }))
      : []
    drag = {
      pointer: e.pointerId,
      generation,
      x: p.x,
      y: p.y,
      currentX: p.x,
      currentY: p.y,
      height,
      anchor,
      deltaX: 0,
      deltaZ: 0,
      matrices,
      hit: selected,
      root,
      moved: false,
      azimuth,
      elevation,
    }
    surface.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent) {
    if (!drag || drag.pointer !== e.pointerId || drag.generation !== generation) return
    const p = position(e),
      dx = p.x - drag.x,
      dy = p.y - drag.y
    drag.currentX = p.x
    drag.currentY = p.y
    if (Math.hypot(dx, dy) > 3) drag.moved = true
    if (!drag.moved) return
    if (!drag.hit) {
      azimuth = drag.azimuth - dx * 0.008
      elevation = Math.max(0.12, Math.min(1.5, drag.elevation + dy * 0.008))
      isTopDown = false
      cameraUpdate()
    } else previewDrag()
    render()
  }
  function up(e: PointerEvent) {
    const d = drag
    if (!d || d.pointer !== e.pointerId || d.generation !== generation) return
    if (d.hit && d.moved) {
      const p = position(e)
      d.currentX = p.x
      d.currentY = p.y
      previewDrag()
    }
    drag = undefined
    if (!d.hit || !view) return
    if (!d.moved) {
      options.onSelect?.(d.hit.id, d.hit.partKey)
      return
    }
    restoreDrag(d)
    render()
    const row = view.rows.find((r) => r.id === d.hit!.id)
    if (!row) return
    try {
      if (!d.root) {
        const piece = row.actor.model.pieces[d.hit.index],
          c = Math.cos(row.object.pose.yaw),
          s = Math.sin(row.object.pose.yaw)
        options.onChange({
          op: 'drop',
          id: row.id,
          index: d.hit.index,
          x: row.object.pose.x + piece.x * c - piece.z * s + d.deltaX,
          z: row.object.pose.z + piece.x * s + piece.z * c + d.deltaZ,
          yaw: row.object.pose.yaw + piece.yaw,
          flat: 'auto',
        })
      } else
        options.onChange({
          op: 'move',
          id: row.id,
          pose: {
            ...row.object.pose,
            x: row.object.pose.x + d.deltaX,
            z: row.object.pose.z + d.deltaZ,
          },
        })
    } catch (e) {
      options.error?.(e instanceof Error ? e.message : String(e))
    }
  }
  function cancel() {
    if (drag) {
      restoreDrag(drag)
      drag = undefined
      render()
    }
  }
  function zoom(factor: number) {
    if (disposed || !Number.isFinite(factor) || factor <= 0) return
    distance = Math.max(0.1, Math.min(10000, distance * factor))
    cameraUpdate()
    previewDrag()
    render()
  }
  function topDown(enabled: boolean) {
    if (disposed || enabled === isTopDown) return
    if (enabled) {
      lastFreeView = { azimuth, elevation }
      elevation = Math.PI / 2 - 0.001
    } else {
      azimuth = lastFreeView.azimuth
      elevation = lastFreeView.elevation
    }
    isTopDown = enabled
    cameraUpdate()
    previewDrag()
    render()
  }
  function wheel(e: WheelEvent) {
    e.preventDefault()
    zoom(Math.exp(e.deltaY * 0.001))
  }
  surface.addEventListener('pointerdown', down)
  surface.addEventListener('pointermove', move)
  surface.addEventListener('pointerup', up)
  surface.addEventListener('pointercancel', cancel)
  surface.addEventListener('lostpointercapture', cancel)
  surface.addEventListener('wheel', wheel, { passive: false })
  const observer =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(() => {
          if (!disposed) {
            size()
            previewDrag()
            render()
          }
        })
  observer?.observe(element)
  size()
  render()
  ready = true
  return {
    show,
    resetCamera,
    topDown,
    zoom,
    backend,
    project,
    projectPart,
    worldPoint,
    hit,
    get revision() {
      return revision
    },
    dispose() {
      if (disposed) return
      disposed = true
      generation++
      drag = undefined
      observer?.disconnect()
      surface.removeEventListener('pointerdown', down)
      surface.removeEventListener('pointermove', move)
      surface.removeEventListener('pointerup', up)
      surface.removeEventListener('pointercancel', cancel)
      surface.removeEventListener('lostpointercapture', cancel)
      surface.removeEventListener('wheel', wheel)
      clearModel()
      clearPads()
      floor.geometry.dispose()
      ;(floor.material as THREE.Material).dispose()
      grid.geometry.dispose()
      ;(grid.material as THREE.Material).dispose()
      renderer?.dispose()
      surface.remove()
    },
  }
}
