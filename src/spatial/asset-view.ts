import * as THREE from 'three'
import type { GlbAsset } from './glb'
import type { PbrTexture } from './pbr'
import type { Projection } from './layout'
import type { Change } from './space-contract'
import { movable } from './layout'
import type { Piece } from './upholstery'
import type { Room } from './floor'
import { createInterior, type InteriorFinish } from './room-interior'
import { WorldFigures, type WorldCast } from './world-figure'
import { createBoundLights, projectBoundLight } from './bound-lights'
import { daylightProbe, contactFalloff } from './daylight'
export type { WorldCast } from './world-figure'

type Options = {
  onChange: (change: Change) => void
  onSelect?: (id: string, partKey: string) => void
  onCharacter?: (id: string) => void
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
type MeshInfo = {
  id: string
  partKey: string
  index: number
  movable: boolean
  boundEmission?: boolean
}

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

/** Share a single depth buffer and opt into shadows by invalidation only. */
export function createAssetRenderer(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: false })
  if (!context) throw Error('WebGL2 不可用')
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: false })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  return renderer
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
  const lamps = new THREE.Group()
  scene.add(lamps)
  // This daylight rig uses relative intensities (~2 for the sun). Convert the
  // display contribution only. Measurements and snapshots stay in candela.
  const boundLights = createBoundLights(lamps, 1 / 180)
  const figureGroup = new THREE.Group()
  scene.add(figureGroup)
  const figures = new WorldFigures(figureGroup, options.error)
  const hemisphere = new THREE.HemisphereLight(0xffffff, 0x9d9486, 2.0)
  const fill = new THREE.DirectionalLight(0xffebd8, 0)
  fill.position.set(2, 2, 4)
  scene.add(hemisphere, fill)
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
  let interior: ReturnType<typeof createInterior> | undefined
  let roomSignature = ''
  let timber: THREE.Texture | undefined
  let probe: ReturnType<typeof daylightProbe>
  let probeBuilds = 0,
    shadowPasses = 0
  const pbrTextureCache = new Map<string, THREE.Texture>()
  let regions: readonly GroundRegion[] = []

  function loadPbrTexture(tex: PbrTexture, channel = 0): THREE.Texture {
    const key = channel + ':' + tex.key
    const existing = pbrTextureCache.get(key)
    if (existing) return existing
    const texture = new THREE.Texture()
    texture.flipY = false
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.colorSpace = tex.colorSpace === 'srgb' ? THREE.SRGBColorSpace : THREE.NoColorSpace
    if (renderer) texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    texture.channel = channel
    pbrTextureCache.set(key, texture)
    if (typeof Blob !== 'undefined' && typeof Image !== 'undefined' && typeof URL !== 'undefined') {
      const blob = new Blob([tex.bytes.slice()], { type: tex.mimeType })
      const url = URL.createObjectURL(blob)
      const img = new Image()
      const ready = new Promise<void>((resolve, reject) => {
        img.onload = () => {
          URL.revokeObjectURL(url)
          if (!disposed) {
            texture.image = img
            texture.needsUpdate = true
            render()
          }
          resolve()
        }
        img.onerror = () => {
          URL.revokeObjectURL(url)
          reject(new Error('材质贴图无法解码'))
        }
      })
      texture.userData.ready = ready
      void ready.catch((e) => {
        if (!disposed) options.error?.(e.message)
      })
      img.src = url
    }
    return texture
  }

  function clearRoom() {
    if (interior) {
      scene.remove(interior.group)
      interior.dispose()
      interior = undefined
    }
    timber?.dispose()
    timber = undefined
    scene.environment = null
    probe?.dispose()
    probe = undefined
    roomSignature = ''
  }
  function updateRoom(room?: Room, finish?: InteriorFinish) {
    hemisphere.intensity = finish ? 1.48 : 2
    fill.intensity = finish ? 0.54 : 0
    light.intensity = finish ? 2.05 : 2.3
    if (!room?.enclosure) {
      if (interior) clearRoom()
      floor.visible = true
      grid.visible = true
      return
    }
    const signature = JSON.stringify([room.w, room.d, room.enclosure, !!finish])
    if (signature === roomSignature) return
    clearRoom()
    interior = createInterior(room, finish)
    if (finish) {
      if (renderer) {
        probe = daylightProbe(renderer, interior.group, room.w, room.d)
        if (probe) {
          scene.environment = probe.texture
          scene.environmentIntensity = 0.27
          probeBuilds++
        }
      }
      timber = new THREE.Texture(finish.oak)
      timber.colorSpace = THREE.SRGBColorSpace
      timber.wrapS = timber.wrapT = THREE.RepeatWrapping
      timber.repeat.set(0.62, 0.25)
      timber.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1
      timber.needsUpdate = true
    }
    roomSignature = signature
    scene.add(interior.group)
    floor.visible = false
    grid.visible = false
  }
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
      // Probe this same canvas once. The software path is an expected backend
      // on machines where WebGL2 is unavailable, not a renderer exception.
      renderer = createAssetRenderer(canvas)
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
  const shadowTexture = renderer ? contactFalloff() : undefined
  const shadowShape = new THREE.PlaneGeometry(2, 2)
  const shadowInk = new THREE.MeshBasicMaterial({
    map: shadowTexture ?? null,
    color: 0x2e2419,
    transparent: true,
    opacity: 0.4,
    depthWrite: false,
  })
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
        character?: string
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
  function interiorMeshes() {
    const result: THREE.Mesh[] = []
    interior?.group.traverseVisible((object) => {
      if ((object as THREE.Mesh).isMesh) result.push(object as THREE.Mesh)
    })
    return result
  }
  function characterHit(x: number, y: number) {
    const rect = surface.getBoundingClientRect()
    if (!rect.width || !rect.height) return undefined
    pointer.set((x / rect.width) * 2 - 1, 1 - (y / rect.height) * 2)
    raycaster.setFromCamera(pointer, camera)
    const first = raycaster.intersectObjects(
      [...meshes, ...figures.meshes(), ...interiorMeshes()],
      false,
    )[0]
    return first?.object.userData.characterId as string | undefined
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
    clearShadows()
  }
  function clearShadows() {
    shadowGroup.clear()
    shadows = []
  }
  function invalidateShadows() {
    if (renderer) renderer.shadowMap.needsUpdate = true
  }
  function resetCamera() {
    if (disposed) return
    const box = new THREE.Box3().setFromObject(model)
    box.union(new THREE.Box3().setFromObject(figureGroup))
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
  // Scratch buffers belong only to the software renderer; WeakMap entries do not retain removed meshes.
  const softwareMeshes = new WeakMap<
    THREE.Mesh,
    {
      pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute
      idx: THREE.BufferAttribute | null
      posVersion: number
      idxVersion: number
      world: number[]
      projected: Float64Array
      shades: Float64Array
    }
  >()
  let softwareImage: ImageData | undefined, softwareDepth: Float32Array | undefined
  function software() {
    if (!ctx) return
    const w = surface.width,
      h = surface.height,
      image =
        softwareImage?.width === w && softwareImage.height === h
          ? softwareImage
          : (softwareImage = ctx.createImageData(w, h)),
      data = image.data,
      depth =
        softwareDepth?.length === w * h ? softwareDepth : (softwareDepth = new Float32Array(w * h))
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
      edge = new THREE.Vector3(),
      lightDir = new THREE.Vector3(-0.4, 1, 0.5).normalize()
    for (const mesh of [...interiorMeshes(), ...meshes, ...figures.meshes()]) {
      const geom = mesh.geometry,
        pos = geom.getAttribute('position'),
        idx = geom.getIndex()
      if (!pos) continue
      const indexAt = (i: number) => (idx ? idx.getX(i) : i)
      const indexCount = idx ? idx.count : pos.count
      const matrix = new THREE.Matrix4().multiplyMatrices(vp, mesh.matrixWorld),
        material = mesh.material as THREE.MeshStandardMaterial,
        color = material.color,
        pixels = material.userData.figurePixels as ImageData | undefined,
        vertexColor = geom.getAttribute('color'),
        uv = geom.getAttribute('uv'),
        blend = geom.getAttribute('figureBlend')
      // The software backend keeps the emitter visibly lit. It does not
      // simulate point-light illumination on surrounding surfaces.
      const emission = (mesh.userData as MeshInfo).boundEmission ? material.emissive : undefined
      const strength = emission ? material.emissiveIntensity : 0
      const er = (emission?.r ?? 0) * strength,
        eg = (emission?.g ?? 0) * strength,
        eb = (emission?.b ?? 0) * strength
      const version = 'version' in pos ? pos.version : pos.data.version
      const indexVersion = idx?.version ?? -1
      let cache = softwareMeshes.get(mesh)
      if (
        !cache ||
        cache.pos !== pos ||
        cache.idx !== idx ||
        cache.projected.length !== pos.count * 3 ||
        cache.shades.length !== indexCount / 3
      ) {
        cache = {
          pos,
          idx,
          posVersion: -1,
          idxVersion: -1,
          world: [],
          projected: new Float64Array(pos.count * 3),
          shades: new Float64Array(indexCount / 3),
        }
        softwareMeshes.set(mesh, cache)
      }
      const world = mesh.matrixWorld.elements
      const dirty =
        cache.posVersion !== version ||
        cache.idxVersion !== indexVersion ||
        world.some((value, i) => value !== cache!.world[i])
      if (dirty) {
        cache.posVersion = version
        cache.idxVersion = indexVersion
        cache.world = world.slice()
        cache.shades.fill(0)
      }
      const projected = cache.projected
      for (let i = 0; i < pos.count; i++) {
        a.fromBufferAttribute(pos, i).applyMatrix4(matrix)
        const at = i * 3
        projected[at] = ((a.x + 1) * w) / 2
        projected[at + 1] = ((1 - a.y) * h) / 2
        projected[at + 2] = a.z
      }
      for (let n = 0; n < indexCount; n += 3) {
        const ia = indexAt(n),
          ib = indexAt(n + 1),
          ic = indexAt(n + 2)
        const ai = ia * 3,
          bi = ib * 3,
          ci = ic * 3
        const az = projected[ai + 2],
          bz = projected[bi + 2],
          cz = projected[ci + 2]
        if (az < -1 || az > 1 || bz < -1 || bz > 1 || cz < -1 || cz > 1) continue
        const ax = projected[ai],
          ay = projected[ai + 1],
          bx = projected[bi],
          by = projected[bi + 1],
          cx = projected[ci],
          cy = projected[ci + 1]
        const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if (Math.abs(den) < 0.01) continue
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))),
          x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx))),
          y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))),
          y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)))
        if (x0 > x1 || y0 > y1) continue
        if (cache.shades[n / 3] === 0) {
          a.fromBufferAttribute(pos, ia)
          b.fromBufferAttribute(pos, ib)
          c.fromBufferAttribute(pos, ic)
          normal
            .subVectors(b, a)
            .cross(edge.subVectors(c, a))
            .transformDirection(mesh.matrixWorld)
            .normalize()
          cache.shades[n / 3] = 0.46 + 0.54 * Math.abs(normal.dot(lightDir))
        }
        const shade = cache.shades[n / 3]
        const textured = pixels && vertexColor && uv && blend
        const red = textured
            ? 0
            : Math.round(Math.pow(Math.min(1, color.r * shade + er), 1 / 2.2) * 255),
          green = textured ? 0 : Math.round(Math.pow(Math.min(1, color.g * shade + eg), 1 / 2.2) * 255),
          blue = textured ? 0 : Math.round(Math.pow(Math.min(1, color.b * shade + eb), 1 / 2.2) * 255)
        for (let y = y0; y <= y1; y++)
          for (let x = x0; x <= x1; x++) {
            const u = ((by - cy) * (x + 0.5 - cx) + (cx - bx) * (y + 0.5 - cy)) / den,
              v = ((cy - ay) * (x + 0.5 - cx) + (ax - cx) * (y + 0.5 - cy)) / den,
              t = 1 - u - v
            if (u < 0 || v < 0 || t < 0) continue
            const z = u * az + v * bz + t * cz,
              j = y * w + x
            if (z >= depth[j]) continue
            depth[j] = z
            const k = j * 4
            if (pixels && vertexColor && uv && blend) {
              const mix = (
                attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
                channel: number,
              ) =>
                u * attribute.getComponent(ia, channel) +
                v * attribute.getComponent(ib, channel) +
                t * attribute.getComponent(ic, channel)
              const tx = Math.max(0, Math.min(pixels.width - 1, Math.floor(mix(uv, 0) * pixels.width)))
              const ty = Math.max(
                0,
                Math.min(pixels.height - 1, Math.floor(mix(uv, 1) * pixels.height)),
              )
              const texel = (ty * pixels.width + tx) * 4,
                weight = Math.max(0, Math.min(1, mix(blend, 0)))
              for (let channel = 0; channel < 3; channel++)
                data[k + channel] = Math.round(
                  (mix(vertexColor, channel) * 255 * (1 - weight) +
                    pixels.data[texel + channel] * weight) *
                    shade,
                )
            } else {
              data[k] = red
              data[k + 1] = green
              data[k + 2] = blue
            }
          }
      }
    }
    ctx.putImageData(image, 0, 0)
  }
  let ready = false
  let figureRaf: number | undefined
  function scheduleFigures() {
    if (figureRaf !== undefined || disposed || !figures.characters().some((person) => person.live))
      return
    figureRaf = requestAnimationFrame(tickFigures)
  }
  function tickFigures() {
    figureRaf = undefined
    if (disposed) return
    const live = figures.tick(performance.now() / 1000, camera.position)
    invalidateShadows()
    render()
    if (live && !disposed && figureRaf === undefined) figureRaf = requestAnimationFrame(tickFigures)
  }
  // Motion already owns the next paint, including its last tick. Keep
  // transforms synchronous for picking but avoid a second full-scene draw.
  function drawGesture() {
    if (figureRaf === undefined) render()
  }
  let draws = 0
  function render() {
    if (disposed) return
    draws++
    interior?.update(camera)
    scene.updateMatrixWorld(true)
    if (renderer) {
      if (renderer.shadowMap.needsUpdate) shadowPasses++
      renderer.render(scene, camera)
    } else software()
    if (ready) options.onRender?.()
  }
  function show(
    next: Projection,
    assets: Readonly<Record<string, ViewAsset>>,
    nextRevision: number,
    cast?: WorldCast,
    finish?: InteriorFinish,
  ) {
    if (disposed) return
    boundLights.sync(next.rows)
    updateRoom(next.room, finish)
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
      const binding = projectBoundLight(row)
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
            if (primitive.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(primitive.uvs, 2))
            if (primitive.uv2) geometry.setAttribute('uv1', new THREE.BufferAttribute(primitive.uv2, 2))
            geometry.setIndex(new THREE.BufferAttribute(primitive.indices, 1))
            const pbr = primitive.material
            const mat = new THREE.MeshStandardMaterial({
              roughness: pbr ? pbr.roughnessFactor : 0.72,
              metalness: pbr ? pbr.metallicFactor : 0.08,
              side: THREE.DoubleSide,
            })
            if (pbr?.baseColorTexture) mat.map = loadPbrTexture(pbr.baseColorTexture)
            if (pbr?.lightMapTexture && primitive.uv2) {
              mat.lightMap = loadPbrTexture(pbr.lightMapTexture, 1)
              mat.lightMapIntensity = pbr.lightMapIntensity ?? 1
            }
            if (pbr?.normalTexture) {
              mat.normalMap = loadPbrTexture(pbr.normalTexture)
              mat.normalScale.set(pbr.normalScale, pbr.normalScale)
            }
            if (pbr?.metallicRoughnessTexture) {
              const mrTex = loadPbrTexture(pbr.metallicRoughnessTexture)
              mat.roughnessMap = mrTex
              mat.metalnessMap = mrTex
            }
            mesh = new THREE.Mesh(geometry, mat)
            mesh.matrixAutoUpdate = false
            mesh.castShadow = true
            mesh.receiveShadow = true
            model.add(mesh)
          }
          const stdMat = mesh.material as THREE.MeshStandardMaterial
          if (primitive.material) {
            const [r, g, b] = primitive.material.baseColorFactor
            stdMat.color.setRGB(r, g, b, THREE.LinearSRGBColorSpace)
          } else {
            stdMat.color.setHex(primitive.color)
            const wood =
              !!timber &&
              !!primitive.uvs &&
              ['leg', 'platform', 'frame', 'base'].includes(original[index].role)
            if (wood) stdMat.color.lerp(new THREE.Color(0xfbeadc), 0.72)
            if (stdMat.map !== (wood ? timber : null)) {
              stdMat.map = wood ? timber! : null
              stdMat.needsUpdate = true
            }
          }
          // A detached part has its own assessment. A cushion in the aisle
          // should not tint a clear frame and all other cushions.
          const blocked = projected[index].alert ?? (row.blocked || row.overlap || !row.inside)
          if (!next.room.enclosure) {
            stdMat.emissive.setHex(0)
            stdMat.emissiveIntensity = 0
          }
          if (next.room.enclosure) {
            const visual = row.item.appearance
            const active = visual?.activeField && row.object.fields[visual.activeField]
            stdMat.emissive.setHex(
              blocked
                ? (visual?.alertColor ?? 0xc84028)
                : active
                  ? (visual?.activeColor ?? 0x187749)
                  : 0,
            )
            stdMat.emissiveIntensity = blocked ? 0.51 : 0.17
            if (blocked) stdMat.color.lerp(new THREE.Color(0xdd4830), 0.48)
          }
          const boundEmission = binding?.part === index && !(next.room.enclosure && blocked)
          if (boundEmission) {
            stdMat.emissive.setHex(binding.color)
            stdMat.emissiveIntensity = Math.min(0.8, Math.sqrt(binding.intensity / 300))
          }
          mesh.matrix.copy(transform)
          mesh.matrixWorldNeedsUpdate = true
          mesh.userData = {
            id: row.id,
            partKey: part.key,
            index,
            movable: movable(original[index]),
            ...(boundEmission ? { boundEmission: true } : {}),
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
    invalidateShadows()
    scene.updateMatrixWorld(true)
    const sceneBounds = new THREE.Box3().setFromObject(model)
    if (!sceneBounds.isEmpty()) {
      const center = sceneBounds.getCenter(new THREE.Vector3()),
        extent = sceneBounds.getSize(new THREE.Vector3()),
        span = Math.max(2, extent.length() * 1.5)
      light.position
        .copy(center)
        .add(
          finish
            ? new THREE.Vector3(-span * 1.7, span * 1.45, span * 0.91)
            : new THREE.Vector3(-span, span * 2, span),
        )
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
      if (renderer) {
        shadowInk.opacity = finish?.oak ? 0.45 : 0.22
        const contact = new THREE.Mesh(shadowShape, shadowInk)
        contact.rotation.x = -Math.PI / 2
        // Place the overlay above the tallest floor covering, including its binding.
        contact.position.set(
          shadow.x,
          finish && next.room.enclosure?.rug ? 0.011 : next.room.enclosure ? 0.003 : -0.006,
          shadow.z,
        )
        contact.scale.set(shadow.rx * 1.18, shadow.rz * 1.18, 1)
        contact.userData = { id: row.id, x: shadow.x, z: shadow.z }
        shadowGroup.add(contact)
      }
    }
    figures.update(next, cast, camera.position, performance.now() / 1000)
    size()
    if (!framed && (meshes.length || figures.meshes().length)) {
      framed = true
      resetCamera()
    } else render()
    scheduleFigures()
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
    if (d.root) boundLights.preview(d.hit.id, d.deltaX, d.deltaZ)
    if (d.root) moveContact(d.hit.id, d.deltaX, d.deltaZ)
    invalidateShadows()
    const translation = new THREE.Matrix4().makeTranslation(d.deltaX, 0, d.deltaZ)
    for (const entry of d.matrices) {
      entry.mesh.matrix.copy(translation).multiply(entry.matrix)
      entry.mesh.matrixWorldNeedsUpdate = true
    }
  }
  function moveContact(id: string, dx: number, dz: number) {
    const contact = shadowGroup.children.find((child) => child.userData.id === id)
    if (contact) {
      contact.position.x = contact.userData.x + dx
      contact.position.z = contact.userData.z + dz
    }
  }
  function restoreDrag(d: NonNullable<typeof drag>) {
    if (d.hit && d.root) boundLights.preview(d.hit.id, 0, 0)
    if (d.hit && d.root) moveContact(d.hit.id, 0, 0)
    if (d.hit) invalidateShadows()
    for (const entry of d.matrices) {
      entry.mesh.matrix.copy(entry.matrix)
      entry.mesh.matrixWorldNeedsUpdate = true
    }
  }
  const touches = new Map<number, { x: number; y: number }>()
  let pinchDistance: number | undefined
  function touchDistance() {
    const points = [...touches.values()]
    return points.length === 2 ? Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) : 0
  }
  function down(e: PointerEvent) {
    if (disposed) return
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touches.size === 2) {
        if (drag) restoreDrag(drag)
        drag = undefined
        pinchDistance = touchDistance()
        surface.setPointerCapture(e.pointerId)
        render()
        return
      }
      if (touches.size > 2) return
    }
    if (e.button !== 0 || drag) return
    const p = position(e),
      character = characterHit(p.x, p.y),
      selected = character ? undefined : hit(p.x, p.y),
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
      character,
      root,
      moved: false,
      azimuth,
      elevation,
    }
    surface.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent) {
    if (touches.has(e.pointerId)) {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pinchDistance !== undefined) {
        const next = touchDistance()
        if (next > 1 && pinchDistance > 1) zoom(pinchDistance / next)
        pinchDistance = next
        return
      }
    }
    if (!drag || drag.pointer !== e.pointerId || drag.generation !== generation) return
    const p = position(e),
      dx = p.x - drag.x,
      dy = p.y - drag.y
    drag.currentX = p.x
    drag.currentY = p.y
    if (Math.hypot(dx, dy) > 3) drag.moved = true
    if (!drag.moved) return
    if (drag.character) return
    if (!drag.hit) {
      azimuth = drag.azimuth - dx * 0.008
      elevation = Math.max(0.12, Math.min(1.5, drag.elevation + dy * 0.008))
      isTopDown = false
      cameraUpdate()
    } else previewDrag()
    drawGesture()
  }
  function up(e: PointerEvent) {
    if (touches.has(e.pointerId)) {
      touches.delete(e.pointerId)
      if (pinchDistance !== undefined) {
        if (!touches.size) pinchDistance = undefined
        return
      }
    }
    const d = drag
    if (!d || d.pointer !== e.pointerId || d.generation !== generation) return
    if (d.hit && d.moved) {
      const p = position(e)
      d.currentX = p.x
      d.currentY = p.y
      previewDrag()
    }
    drag = undefined
    if (d.character) {
      if (!d.moved) options.onCharacter?.(d.character)
      return
    }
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
    touches.clear()
    pinchDistance = undefined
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
    drawGesture()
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
  function setView(next: { azimuth?: number; elevation?: number; distance?: number }) {
    if (disposed) return
    if (next.azimuth !== undefined && Number.isFinite(next.azimuth)) azimuth = next.azimuth
    if (next.elevation !== undefined && Number.isFinite(next.elevation))
      elevation = Math.max(0.05, Math.min(Math.PI / 2 - 0.01, next.elevation))
    if (next.distance !== undefined && Number.isFinite(next.distance))
      distance = Math.max(0.1, Math.min(10000, next.distance))
    isTopDown = false
    cameraUpdate()
    previewDrag()
    render()
  }
  return {
    show,
    get draws() {
      return draws
    },
    get boundLights() {
      return boundLights.snapshot()
    },
    get lighting() {
      return { probeBuilds, shadowPasses, environment: !!scene.environment }
    },
    async materialsReady() {
      const ready = new Set<Promise<void>>()
      for (const mesh of meshes) {
        const mat = mesh.material as THREE.MeshStandardMaterial
        for (const texture of [
          mat.map,
          mat.normalMap,
          mat.roughnessMap,
          mat.metalnessMap,
          mat.lightMap,
        ])
          if (texture?.userData.ready) ready.add(texture.userData.ready)
      }
      await Promise.all(ready)
    },
    speak(id: string) {
      if (disposed) return
      figures.speak(id, performance.now() / 1000)
      figures.tick(performance.now() / 1000, camera.position)
      invalidateShadows()
      render()
      scheduleFigures()
    },
    characters: () => figures.characters(),
    focusCharacter(id: string) {
      if (disposed) return
      const person = figures.characters().find((item) => item.id === id)
      if (!person) throw Error('人物不存在 · ' + id)
      target.set(person.head.x, person.head.y - 0.12, person.head.z)
      distance = Math.min(distance, 1.8)
      elevation = 0.12
      isTopDown = false
      cameraUpdate()
      render()
    },
    walk(right: number, forward: number) {
      if (disposed || !Number.isFinite(right) || !Number.isFinite(forward)) return
      target.x += right * Math.cos(azimuth) - forward * Math.sin(azimuth)
      target.z += -right * Math.sin(azimuth) - forward * Math.cos(azimuth)
      cameraUpdate()
      render()
    },
    resetCamera,
    setView,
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
      touches.clear()
      pinchDistance = undefined
      observer?.disconnect()
      surface.removeEventListener('pointerdown', down)
      surface.removeEventListener('pointermove', move)
      surface.removeEventListener('pointerup', up)
      surface.removeEventListener('pointercancel', cancel)
      surface.removeEventListener('lostpointercapture', cancel)
      surface.removeEventListener('wheel', wheel)
      if (figureRaf !== undefined) cancelAnimationFrame(figureRaf)
      figureRaf = undefined
      softwareImage = undefined
      softwareDepth = undefined
      figures.clear()
      clearModel()
      shadowShape.dispose()
      shadowInk.dispose()
      shadowTexture?.dispose()
      light.shadow.dispose()
      boundLights.dispose()
      clearPads()
      clearRoom()
      for (const tex of pbrTextureCache.values()) tex.dispose()
      pbrTextureCache.clear()
      floor.geometry.dispose()
      ;(floor.material as THREE.Material).dispose()
      grid.geometry.dispose()
      ;(grid.material as THREE.Material).dispose()
      renderer?.dispose()
      surface.remove()
    },
  }
}
