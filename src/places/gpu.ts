import {
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  Euler,
  HemisphereLight,
  LatheGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearToneMapping,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Raycaster,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  SphereGeometry,
  SpotLight,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { levels, shapes, materials } from './render'
import { basis, config, type Lens, type Screen } from './camera'
import type { FrameInfo, Pic, Projection, Quality, RenderBackend, RenderHit, Shot } from './render'
import type { Palette, Solid } from './solid'

const allowedShapes = new Set(shapes)
const allowedMaterials = new Set(materials)
function validate(shot: Shot) {
  if (!Array.isArray(shot.parts) || shot.parts.length > 1536)
    throw Error('每个空间至多容纳 1536 个几何部件')
  if (Object.keys(shot.prints ?? {}).length > 127) throw Error('最多支持 127 张本地贴图')
  for (const [i, p] of shot.parts.entries()) {
    if (
      !allowedShapes.has(p.shape) ||
      !allowedMaterials.has(p.material) ||
      p.at.length !== 3 ||
      p.size.length !== 3 ||
      (p.rot && p.rot.length !== 3) ||
      ![...p.at, ...p.size, ...(p.rot ?? []), p.round ?? 0, p.detail ?? 0, ...(p.profile ?? [])].every(
        Number.isFinite,
      ) ||
      p.size.some((n) => n <= 0) ||
      !Number.isInteger(p.color) ||
      p.color < 0 ||
      p.color > 0xffffff ||
      (p.print && !shot.prints?.[p.print]) ||
      (p.shape === 'vessel' && !p.profile)
    )
      throw Error('无效的几何或材质，第 ' + (i + 1) + ' 个部件')
  }
}

type Item = { key: string; mesh: Mesh; geometry: BufferGeometry; materials: MeshStandardMaterial[] }

/** WebGL2 raster backend for the illuminated static-solid subset. */
export class GpuRenderer implements RenderBackend {
  private renderer?: WebGLRenderer
  private scene = new Scene()
  private camera = new PerspectiveCamera()
  private items: Item[] = []
  private lights: SpotLight[] = []
  private ambient = new AmbientLight(0xfff4e8, 0.4)
  private bounce = new HemisphereLight(0xfff8ec, 0x76635a, 0.25)
  private textures = new Map<Pic, DataTexture>()
  private panos = new Map<Palette, Pic>()
  private observer: ResizeObserver
  private shot?: Shot
  private displayed?: { shot: Shot; aspect: number; id: number }
  private quality: Quality = 'balanced'
  private revision = 0
  private rid = 0
  private raf?: number
  private finalTimer?: number
  private stopped = false
  private ready = false
  private quick = false
  private onFrame: (f: FrameInfo) => void
  private onError: (s: string) => void
  private canvas: HTMLCanvasElement
  private ray = new Raycaster()
  private lost = (event: Event) => {
    event.preventDefault()
    if (!this.stopped) {
      this.stop()
      this.onError('WebGL 上下文丢失，请切换到 CPU 渲染器')
    }
  }
  private visibility = () => {
    if (document.hidden) this.cancel()
    else if (this.shot) this.request(false)
  }
  constructor(canvas: HTMLCanvasElement, frame: (f: FrameInfo) => void, error: (s: string) => void) {
    this.canvas = canvas
    this.onFrame = frame
    this.onError = error
    this.observer = new ResizeObserver(() => {
      if (this.shot) this.request(false)
    })
    this.observer.observe(canvas)
    canvas.addEventListener('webglcontextlost', this.lost)
    document.addEventListener('visibilitychange', this.visibility)
    this.scene.add(this.ambient, this.bounce)
  }
  get latest(): Lens | undefined {
    return this.displayed?.shot.lens
  }
  get projection(): Projection | undefined {
    const f = this.displayed
    return (
      f && {
        eye: f.shot.lens,
        aspect: f.aspect,
        worldRevision: f.shot.worldRevision ?? 0,
        frameId: f.id,
      }
    )
  }
  get idle() {
    return this.raf === undefined && this.finalTimer === undefined
  }
  get mode() {
    return this.quality
  }
  async start() {
    if (this.stopped) throw Error('渲染器已停止')
    if (this.ready) return
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      failIfMajorPerformanceCaveat: true,
    })
    if (!gl) throw Error('本机无法使用 WebGL2 硬件渲染')
    try {
      this.renderer = new WebGLRenderer({ canvas: this.canvas, context: gl, antialias: true })
      this.renderer.outputColorSpace = SRGBColorSpace
      this.renderer.toneMapping = LinearToneMapping
      this.renderer.shadowMap.enabled = true
      this.renderer.shadowMap.type = PCFShadowMap
      this.ready = true
      if (this.shot) this.request(false)
    } catch (e) {
      this.stop()
      throw e
    }
  }
  setQuality(quality: Quality) {
    if (!Object.hasOwn(levels, quality)) throw Error('未知的画质档位')
    this.quality = quality
    if (this.shot) this.request(false)
  }
  setSky(sky: Palette, pic: Pic) {
    this.panos.set(sky, pic)
  }
  skyReady(sky: Palette) {
    return this.panos.has(sky)
  }
  show(shot: Shot, motion = false) {
    if (this.stopped) return
    config(shot.lens, 2, 2, motion)
    validate(shot)
    if (shot.actors?.length || shot.parts.some((p) => p.shape === 'vessel'))
      throw Error('WebGL 渲染器暂不支持角色网格或器皿')
    this.shot = shot
    this.request(motion)
  }
  discard() {
    this.cancel()
    this.shot = undefined
    this.displayed = undefined
  }
  private cancel() {
    if (this.raf !== undefined) cancelAnimationFrame(this.raf)
    if (this.finalTimer !== undefined) clearTimeout(this.finalTimer)
    this.raf = this.finalTimer = undefined
    this.canvas.setAttribute('aria-busy', 'false')
  }
  private request(motion: boolean) {
    this.revision++
    this.quick = motion
    if (this.finalTimer !== undefined) clearTimeout(this.finalTimer)
    this.finalTimer = undefined
    if (!this.ready || this.stopped || document.hidden) return
    this.canvas.setAttribute('aria-busy', 'true')
    if (this.raf === undefined)
      this.raf = requestAnimationFrame(() => {
        this.raf = undefined
        try {
          this.draw()
        } catch (e) {
          this.stop()
          this.onError(e instanceof Error ? e.message : 'WebGL 绘制失败')
        }
      })
    if (motion)
      this.finalTimer = window.setTimeout(() => {
        this.finalTimer = undefined
        this.request(false)
      }, 160)
  }
  private texture(pic: Pic, repeat = false) {
    let t = this.textures.get(pic)
    if (!t) {
      if (
        !Number.isInteger(pic.w) ||
        !Number.isInteger(pic.h) ||
        pic.w < 1 ||
        pic.h < 1 ||
        pic.data.length !== pic.w * pic.h * 4
      )
        throw Error('纹理数据无效')
      t = new DataTexture(pic.data, pic.w, pic.h, RGBAFormat)
      t.colorSpace = SRGBColorSpace
      t.flipY = true
      t.magFilter = LinearFilter
      t.minFilter = LinearMipmapLinearFilter
      t.generateMipmaps = true
      t.anisotropy = Math.min(8, this.renderer?.capabilities.getMaxAnisotropy() ?? 1)
      t.wrapS = t.wrapT = repeat ? RepeatWrapping : t.wrapS
      t.needsUpdate = true
      this.textures.set(pic, t)
    }
    return t
  }
  private geometry(p: Solid): BufferGeometry {
    const [x, y, z] = p.size
    switch (p.shape) {
      case 'box':
        return p.round ? new RoundedBoxGeometry(x, y, z, 3, p.round) : new BoxGeometry(x, y, z)
      case 'oval': {
        const g = new SphereGeometry(1, 32, 20)
        g.scale(x / 2, y / 2, z / 2)
        return g
      }
      case 'tube': {
        const r = Math.min(Math.max(0, p.round ?? 0), x / 2, y / 2, z / 2)
        if (!r) {
          const g = new CylinderGeometry(1, 1, y, 40)
          g.scale(x / 2, 1, z / 2)
          return g
        }
        const radius = x / 2,
          half = y / 2
        const profile = [new Vector2(0, -half), new Vector2(radius - r, -half)]
        for (let i = 1; i <= 5; i++) {
          const a = (i * Math.PI) / 10
          profile.push(new Vector2(radius - r + r * Math.sin(a), -half + r - r * Math.cos(a)))
        }
        profile.push(new Vector2(radius, half - r))
        for (let i = 1; i <= 5; i++) {
          const a = (i * Math.PI) / 10
          profile.push(new Vector2(radius - r + r * Math.cos(a), half - r + r * Math.sin(a)))
        }
        profile.push(new Vector2(0, half))
        const g = new LatheGeometry(profile, 40)
        g.scale(1, 1, z / x)
        return g
      }
      case 'capsule': {
        const r = Math.min(x, y, z) / 2
        const g = new CapsuleGeometry(r, Math.max(0, y - 2 * r), 8, 24)
        g.scale(x / (2 * r), 1, z / (2 * r))
        return g
      }
      case 'ring': {
        const g = new TorusGeometry(Math.max(0.0001, (x - y) / 2), y / 2, 12, 48)
        g.rotateX(Math.PI / 2)
        g.scale(1, 1, z / x)
        return g
      }
      default:
        throw Error('WebGL 渲染器不支持此几何')
    }
  }
  private material(p: Solid, shot: Shot, front = false) {
    const print = front && p.print ? shot.prints?.[p.print] : undefined
    const wood = p.material === 'wood' || p.material === 'floor' ? shot.wood : undefined
    const metallic = p.material === 'steel' || p.material === 'brass'
    const m = new MeshStandardMaterial({
      color: print ? 0xffffff : wood ? new Color(p.color).lerp(new Color(0xfff8e9), 0.55) : p.color,
      roughness: metallic ? 0.35 : p.material === 'leather' ? 0.62 : 0.93,
      metalness: metallic ? 0.78 : 0,
      map: print ? this.texture(print) : wood ? this.texture(wood, true) : null,
      emissive: p.material === 'light' ? new Color(p.color) : new Color(0),
      emissiveIntensity: p.material === 'light' ? 0.7 : 0,
    })
    // World-space microvariation supplies a restrained matte surface grain without image downloads.
    const variation = print
      ? 0
      : ((
          {
            plaster: 0.027,
            stone: 0.025,
            cloth: 0.032,
            woven: 0.035,
            leather: 0.026,
            steel: 0.012,
            brass: 0.012,
            floor: 0.018,
            wood: 0.018,
          } as Partial<Record<Solid['material'], number>>
        )[p.material] ?? 0)
    if (variation) {
      m.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 formaWorld;')
          .replace(
            '#include <worldpos_vertex>',
            '#include <worldpos_vertex>\nformaWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
          )
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 formaWorld;')
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>\nfloat formaGrain = fract(sin(dot(floor(formaWorld * 320.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);\ndiffuseColor.rgb *= 1.0 + (formaGrain - 0.5) * ${variation.toFixed(4)};`,
          )
      }
      m.customProgramCacheKey = () => 'forma-grain-' + variation
    }
    if (p.shadowOnly) {
      m.colorWrite = false
      m.depthWrite = false
    }
    return m
  }
  private syncParts(shot: Shot) {
    const retained = new Set<Pic>()
    for (const [i, p] of shot.parts.entries()) {
      const print = p.print ? shot.prints?.[p.print] : undefined
      const wood = p.material === 'wood' || p.material === 'floor' ? shot.wood : undefined
      if (print) retained.add(print)
      if (wood) retained.add(wood)
      const old = this.items[i]
      // Geometry and materials survive transform-only animation; pictures are compared by identity.
      const key = JSON.stringify([p.shape, p.size, p.round, p.color, p.material, p.print, p.shadowOnly])
      let item = old
      if (
        !old ||
        old.key !== key ||
        old.mesh.userData.print !== print ||
        old.mesh.userData.wood !== wood
      ) {
        if (old) this.remove(old)
        const geometry = this.geometry(p)
        const base = this.material(p, shot)
        const materials =
          p.shape === 'box' && print
            ? [base, base, base, base, this.material(p, shot, true), base]
            : [base]
        const mesh = new Mesh(geometry, materials.length === 1 ? base : materials)
        mesh.userData.print = print
        mesh.userData.wood = wood
        this.scene.add(mesh)
        item = { key, mesh, geometry, materials }
        this.items[i] = item
      }
      item.mesh.position.set(...p.at)
      item.mesh.rotation.copy(new Euler(...(p.rot ?? [0, 0, 0]), 'YXZ'))
      item.mesh.castShadow = !p.noShadow
      item.mesh.receiveShadow = !p.shadowOnly
      item.mesh.userData.owner = p.owner ?? ''
      item.mesh.userData.shadowOnly = !!p.shadowOnly
      item.mesh.updateMatrixWorld()
    }
    while (this.items.length > shot.parts.length) this.remove(this.items.pop()!)
    for (const [pic, texture] of this.textures)
      if (!retained.has(pic)) {
        texture.dispose()
        this.textures.delete(pic)
      }
  }
  private remove(item: Item) {
    this.scene.remove(item.mesh)
    item.geometry.dispose()
    for (const m of new Set(item.materials)) m.dispose()
  }
  private syncLights(shot: Shot) {
    const lights = shot.lens.lights
    this.ambient.intensity = lights ? ((Math.PI * lights.ambient) / 125) * 0.78 : 1.15
    this.bounce.intensity = lights ? 0.36 : 0.7
    const spots = lights?.spots ?? []
    while (this.lights.length < spots.length) {
      const light = new SpotLight(0xfff2dc)
      light.castShadow = true
      light.shadow.mapSize.set(1024, 1024)
      light.shadow.bias = -0.0002
      light.shadow.normalBias = 0.015
      light.shadow.radius = 3
      this.scene.add(light, light.target)
      this.lights.push(light)
    }
    while (this.lights.length > spots.length) {
      const light = this.lights.pop()!
      this.scene.remove(light, light.target)
      light.shadow.dispose()
      light.dispose()
    }
    for (const [i, spot] of spots.entries()) {
      const light = this.lights[i]
      light.position.set(...spot.at)
      light.target.position.set(...spot.aim)
      const distance2 = light.position.distanceToSquared(light.target.position)
      light.intensity = ((Math.PI * spot.lux) / 300) * distance2
      light.angle = (spot.angle * Math.PI) / 180
      light.penumbra = 0.25
      light.distance = 0
      light.decay = 2
      light.target.updateMatrixWorld()
    }
  }
  private draw() {
    const renderer = this.renderer,
      shot = this.shot
    if (!renderer || !shot || document.hidden) return
    const start = performance.now(),
      rect = this.canvas.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) {
      this.canvas.setAttribute('aria-busy', 'false')
      return
    }
    const q = levels[this.quality]
    const budget = this.quick ? (shot.detail ? q.detail : q.motion) : q.still
    const scale = Math.min(
      this.quick ? 1 : q.gain * Math.min(1.4, devicePixelRatio || 1),
      Math.sqrt(budget / (rect.width * rect.height)),
    )
    const w = Math.max(2, Math.min(4096, Math.round(rect.width * scale)))
    const h = Math.max(2, Math.min(4096, Math.round(rect.height * scale)))
    renderer.setSize(w, h, false)
    renderer.toneMappingExposure = Math.max(0.25, Math.min(2, shot.lens.exposure ?? 1))
    this.scene.background = new Color(shot.lens.studio ? 0xe8e4d9 : 0xbfcdd2)
    this.camera.position.set(...shot.lens.at)
    this.camera.rotation.set(shot.lens.pitch, -shot.lens.yaw, 0, 'YXZ')
    this.camera.fov = shot.lens.fov
    this.camera.aspect = w / h
    this.camera.near = 0.02
    this.camera.far = 128
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
    this.syncParts(shot)
    this.syncLights(shot)
    renderer.render(this.scene, this.camera)
    const id = ++this.rid
    this.displayed = { shot, aspect: w / h, id }
    this.canvas.setAttribute('aria-busy', 'false')
    // ms measures CPU submission time; WebGL commands may still be executing on the GPU.
    this.onFrame({
      w,
      h,
      ms: performance.now() - start,
      workers: 0,
      phase: this.quick ? 'motion' : 'clear',
      tests: 0,
      solids: shot.parts.length,
      triangles: renderer.info.render.triangles,
      meshMs: 0,
      reused: 0,
      rid: id,
      quality: this.quality,
      revision: this.revision,
      worldRevision: shot.worldRevision ?? 0,
    })
  }
  hit(p: Screen): RenderHit | undefined {
    const f = this.displayed
    if (!f || p.x < 0 || p.x >= 1 || p.y < 0 || p.y >= 1) return
    this.ray.setFromCamera(new Vector2(p.x * 2 - 1, 1 - p.y * 2), this.camera)
    const found = this.ray.intersectObjects(
      this.items.filter((i) => !i.mesh.userData.shadowOnly).map((i) => i.mesh),
      false,
    )[0]
    if (!found) return
    const point: [number, number, number] = [found.point.x, found.point.y, found.point.z]
    const forward = basis(f.shot.lens).forward
    const delta = new Vector3(...point).sub(new Vector3(...f.shot.lens.at))
    const depth = delta.dot(new Vector3(...forward))
    return {
      id: found.object.userData.owner,
      depth,
      point,
      eye: f.shot.lens,
      aspect: f.aspect,
      worldRevision: f.shot.worldRevision ?? 0,
      frameId: f.id,
    }
  }
  stop() {
    if (this.stopped) return
    this.stopped = true
    this.ready = false
    this.cancel()
    this.observer.disconnect()
    this.canvas.removeEventListener('webglcontextlost', this.lost)
    document.removeEventListener('visibilitychange', this.visibility)
    for (const item of this.items) this.remove(item)
    this.items = []
    for (const light of this.lights) {
      this.scene.remove(light, light.target)
      light.shadow.dispose()
      light.dispose()
    }
    this.lights = []
    for (const t of this.textures.values()) t.dispose()
    this.textures.clear()
    this.panos.clear()
    this.renderer?.dispose()
    this.renderer = undefined
    this.shot = undefined
    this.displayed = undefined
  }
}
