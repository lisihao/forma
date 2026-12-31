import * as THREE from 'three'
import type {
  ActorContext,
  ActorInstance,
  ActorPerformance,
  FormaPlugin,
} from '../../src/plugins/types'
import { activePerformance } from '../../src/plugins/actor-pose'
import { readWorldResource } from '../../src/composer/world-resources'
import { decodeCard, nearestFrame, parseCard, type Card, type Frame } from './card'
import manifest from './plugin.json'

const resource = '/plugins/actor-turntable/companion.json'
// The portrait target and the high-resolution tile share a single crop.
const detailBottom = 1.325,
  detailHeight = 0.49
const parse = (bytes: ArrayBuffer | Uint8Array) =>
  parseCard(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
async function validate(file: File, signal: AbortSignal) {
  if (!/\.json$/i.test(file.name) || !file.size || file.size > 80_000_000)
    throw Error('请选择本地角色卡 JSON 文件')
  signal.throwIfAborted()
  const card = parse(await file.arrayBuffer())
  signal.throwIfAborted()
  const bitmap = await decodeCard(card)
  bitmap.close()
  signal.throwIfAborted()
}

// Keep one frame resident on the GPU. The decoded strip is only sampled when
// a different frame wins, never copied in response to a stationary camera.
function tile(card: Card, bitmap: ImageBitmap) {
  const rects = card.frames.flatMap((frame) => [
    frame.rect ?? { width: 1 / card.columns, height: 1 / card.rows },
    ...(frame.detail ? [frame.detail] : []),
  ])
  const width = Math.max(
    1,
    Math.min(1024, Math.round(bitmap.width * Math.max(...rects.map((r) => r.width)))),
  )
  const height = Math.max(
    1,
    Math.min(1536, Math.round(bitmap.height * Math.max(...rects.map((r) => r.height)))),
  )
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw Error('无法读取角色图集透明度')
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  let usedWidth = width,
    usedHeight = height
  const select = (rect: NonNullable<Frame['rect']>, w: number, h: number) => {
    usedWidth = w
    usedHeight = h
    context.clearRect(0, 0, width, height)
    context.drawImage(
      bitmap,
      rect.x * bitmap.width,
      rect.y * bitmap.height,
      rect.width * bitmap.width,
      rect.height * bitmap.height,
      0,
      0,
      w,
      h,
    )
    texture.needsUpdate = true
  }
  return {
    texture,
    select,
    hit(u: number, v: number) {
      return (
        context.getImageData(
          Math.floor(u * usedWidth),
          Math.min(usedHeight - 1, Math.floor((1 - v) * usedHeight)),
          1,
          1,
        ).data[3] > 8
      )
    },
  }
}
export function makeSprite(
  card: Card,
  bitmap: ImageBitmap,
  camera: THREE.Camera,
  surface = tile(card, bitmap),
) {
  const { texture } = surface
  const geometry = new THREE.BufferGeometry()
  // A billboard and a ground quad share one geometry, material, and draw call.
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0, -0.48, 0.008, -0.34, 0.48, 0.008, -0.34, 0.48,
        0.008, 0.34, -0.48, 0.008, 0.34,
      ],
      3,
    ),
  )
  geometry.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1], 2),
  )
  geometry.setAttribute('ground', new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 1, 1, 1], 1))
  geometry.setIndex([4, 6, 5, 4, 7, 6, 0, 1, 2, 0, 2, 3])
  const material = new THREE.ShaderMaterial({
    transparent: true,
    forceSinglePass: true,
    toneMapped: false,
    depthWrite: false,
    // Preserve the RGB blend, but mark opaque painted pixels in the floating
    // lens buffer. Thin alpha edges and the soft shadow keep the room exposure.
    blendEquationAlpha: THREE.ReverseSubtractEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    side: THREE.DoubleSide,
    uniforms: {
      atlas: { value: texture },
      extent: { value: new THREE.Vector2(1, 1) },
      span: { value: new THREE.Vector2(0, 1.8) },
      facing: { value: new THREE.Vector2(0, 1) },
      width: { value: (1.8 * (bitmap.width / card.columns)) / (bitmap.height / card.rows) },
      lean: { value: 0 },
    },
    vertexShader: `attribute float ground; uniform vec2 facing,span; uniform float width; uniform float lean; varying vec2 vUv; varying float vGround;
      void main() { vUv=uv; vGround=ground; vec3 p=position; if (ground < 0.5) { vec3 right=vec3(facing.y,0.0,-facing.x); p=right*(position.x*width+position.y*lean)+vec3(0.0,span.x+position.y*span.y,0.0); } gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }`,
    fragmentShader: `uniform sampler2D atlas;
      uniform vec2 extent;
      varying vec2 vUv;
      varying float vGround;
      void main() {
        if (vGround > 0.5) {
          vec2 d=(vUv-0.5)*2.0;
          float a=0.25*pow(max(0.0,1.0-dot(d,d)),2.0);
          gl_FragColor=vec4(0.03,0.025,0.03,a);
        } else {
          vec2 uv = vec2(vUv.x*extent.x, 1.0 - (1.0-vUv.y)*extent.y);
          gl_FragColor=texture2D(atlas,uv);
        }
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.frustumCulled = false
  const relative = new THREE.Vector3()
  let mood: string | undefined, pose: string | undefined
  let frame: Frame | undefined
  let portrait = false
  const edge = new THREE.Vector3()
  const boundary = (height: number) =>
    edge.set(0, height, 0).applyMatrix4(mesh.matrixWorld).project(camera).y
  const refresh = () => {
    mesh.updateWorldMatrix(true, false)
    camera.updateWorldMatrix(true, false)
    camera.getWorldPosition(relative)
    mesh.worldToLocal(relative)
    const length = Math.hypot(relative.x, relative.z)
    if (length > 1e-6) material.uniforms.facing.value.set(relative.x / length, relative.z / length)
    const angle = ((Math.atan2(relative.x, relative.z) * 180) / Math.PI + 360) % 360
    const selected = nearestFrame(card, angle, mood, pose)
    const close =
      !!selected.detail && boundary(detailBottom) < -1 && boundary(detailBottom + detailHeight) > 1
    if (selected === frame && close === portrait) return
    frame = selected
    portrait = close
    const rect = (close ? frame.detail : frame.rect) ?? {
      x: frame.column! / card.columns,
      y: frame.row! / card.rows,
      width: 1 / card.columns,
      height: 1 / card.rows,
    }
    // A narrow tile stretched to the widest gesture forces an unnecessarily
    // coarse mip for the entire body. Upload at native resolution instead.
    const w = Math.max(1, Math.min(texture.image.width, Math.round(bitmap.width * rect.width)))
    const h = Math.max(1, Math.min(texture.image.height, Math.round(bitmap.height * rect.height)))
    surface.select(rect, w, h)
    material.uniforms.extent.value.set(w / texture.image.width, h / texture.image.height)
    const span = material.uniforms.span.value
    if (close) span.set(detailBottom, detailHeight)
    else span.set(0, 1.8)
    material.uniforms.width.value = (span.y * bitmap.width * rect.width) / (bitmap.height * rect.height)
  }
  mesh.onBeforeRender = (renderer) => {
    material.blending = renderer.getRenderTarget()?.texture.userData.formaPainted
      ? THREE.CustomBlending
      : THREE.NormalBlending
    refresh()
  }
  return {
    mesh,
    tileSize: [texture.image.width, texture.image.height],
    selected() {
      refresh()
      return { ...frame, portrait }
    },
    pick(raycaster: THREE.Raycaster) {
      refresh()
      const facing = material.uniforms.facing.value as THREE.Vector2
      const ray = raycaster.ray
        .clone()
        .applyMatrix4(new THREE.Matrix4().copy(mesh.matrixWorld).invert())
      const hit = ray.intersectPlane(
        new THREE.Plane(new THREE.Vector3(facing.x, 0, facing.y), 0),
        new THREE.Vector3(),
      )
      const span = material.uniforms.span.value
      if (!hit || hit.y < span.x || hit.y > span.x + span.y) return false
      const worldHit = mesh.localToWorld(hit.clone())
      const distance = raycaster.ray.origin.distanceTo(worldHit)
      if (distance < raycaster.near || distance > raycaster.far) return false
      const v = (hit.y - span.x) / span.y
      const horizontal = hit.x * facing.y - hit.z * facing.x
      const u = (horizontal - v * material.uniforms.lean.value) / material.uniforms.width.value + 0.5
      if (u < 0 || u >= 1) return false
      return surface.hit(u, v)
    },
    hint(expression?: string, action?: string, lean = 0) {
      mood = expression
      pose = action
      material.uniforms.lean.value = lean
    },
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
      texture.dispose()
      bitmap.close()
    },
  }
}
function mount(ctx: ActorContext): ActorInstance {
  let sprite: ReturnType<typeof makeSprite> | undefined
  let disposed = false
  let cue: ActorPerformance | null = null
  let card: Card | undefined
  let speechEnd = 0
  const gone = () => disposed || ctx.signal.aborted
  void (async () => {
    const bytes = ctx.file ? await ctx.file.arrayBuffer() : await readWorldResource(resource)
    if (gone()) return
    card = parse(bytes)
    const bitmap = await decodeCard(card)
    if (gone()) return bitmap.close()
    try {
      sprite = makeSprite(card, bitmap, ctx.camera)
      ctx.root.add(sprite.mesh)
      ctx.request({ animate: 0.1, shadow: true })
    } catch (error) {
      bitmap.close()
      throw error
    }
  })().catch((error) => {
    if (!gone()) ctx.error('无法加载角色。' + (error instanceof Error ? error.message : String(error)))
  })
  return {
    update(view) {
      const { x, z, yaw } = view.guide.pose
      ctx.root.position.set(x, 0, z)
      ctx.root.rotation.y = Math.PI - yaw
    },
    head() {
      return sprite
        ? ctx.root.localToWorld(new THREE.Vector3(0, detailBottom + detailHeight / 2, 0))
        : undefined
    },
    pick(ray) {
      return sprite?.pick(ray) ?? false
    },
    speak(seconds) {
      if (!gone()) {
        speechEnd = seconds + 1.4
        ctx.request({ animate: 1.4 })
      }
    },
    perform(value) {
      if (gone()) return
      cue = value
      if (!value) {
        speechEnd = 0
        sprite?.hint()
      }
    },
    tick(seconds) {
      if (!sprite || gone()) return
      const active = activePerformance(cue, seconds)
      let lean = 0
      if (active?.target) {
        const target = active.target()
        if (target && Number.isFinite(target.x) && Number.isFinite(target.z)) {
          const local = ctx.root.worldToLocal(target.clone())
          lean = THREE.MathUtils.clamp(local.x * 0.04, -0.08, 0.08)
        }
      }
      if (active?.intent === 'speak' || active?.line || seconds < speechEnd)
        lean += Math.sin(seconds * 7) * 0.012
      sprite.hint(active?.mood, active?.intent, lean)
    },
    diagnostics: () => ({
      ready: !!sprite,
      frame: sprite?.selected(),
      tile: sprite?.tileSize,
      attribution: card?.attribution,
    }),
    dispose() {
      if (disposed) return
      disposed = true
      cue = null
      sprite?.dispose()
      sprite = undefined
    },
  }
}
const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const registration = host.actors.register({
      id: 'turntable',
      legacyAssets: false,
      title: '360° 转盘伴侣',
      resources: [resource],
      file: { accept: '.json', resource, validate },
      mount,
    })
    return () => registration.dispose()
  },
}
export default plugin
