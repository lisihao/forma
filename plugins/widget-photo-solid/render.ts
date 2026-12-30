import * as THREE from 'three'
import type { WidgetContext, WidgetInstance, WidgetState } from '../../src/plugins/types'
import { buildPhotoGeometry } from './geometry'
import { decodeBase64, photoSolidSchema, type PhotoSolidConfig } from './index'

const colors = {
  ivory: 0xe9dfcd,
  charcoal: 0x353738,
  bronze: 0x84634c,
  pearl: 0xd1d0c9,
  wine: 0x6e3940,
}
function surface(c: PhotoSolidConfig) {
  return new THREE.MeshStandardMaterial({
    color: colors[c.tone],
    roughness: c.finish === 'metal' ? 0.36 : c.finish === 'oak' ? 0.78 : 0.88,
    metalness: c.finish === 'metal' ? 0.76 : 0.04,
  })
}
function release(group: THREE.Object3D) {
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose()
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m instanceof THREE.MeshStandardMaterial) m.map?.dispose()
        m.dispose()
      }
    }
  })
  group.removeFromParent()
}
function loadTexture(c: PhotoSolidConfig): Promise<THREE.Texture> {
  return new Promise((resolve, reject) =>
    new THREE.TextureLoader().load(
      'data:image/webp;base64,' + c.texture,
      (t) => {
        t.colorSpace = THREE.SRGBColorSpace
        t.flipY = true
        resolve(t)
      },
      undefined,
      reject,
    ),
  )
}
function dimensions(c: PhotoSolidConfig) {
  const height = c.height * 0.025,
    width = Math.min(1.3, (height * c.width) / c.rows)
  return { height, width, depth: (height * c.depth) / 100 }
}
function stand(c: PhotoSolidConfig, width: number, depth: number) {
  const g = new THREE.Group()
  g.name = 'stand'
  g.userData.assemblyPart = 'stand'
  if (c.stand === 'none') return g
  const w = Math.max(0.16, width * 1.12),
    d = Math.max(0.14, depth * 1.7)
  for (const [y, h, factor, gold] of [
    [0.012, 0.024, 1, false],
    [0.026, 0.004, 0.98, true],
    [0.038, 0.02, 0.93, false],
  ] as const) {
    const geo =
      c.stand === 'oval' ? new THREE.CylinderGeometry(0.5, 0.5, h, 64) : new THREE.BoxGeometry(1, h, 1)
    geo.scale(w * factor, 1, d * factor)
    const mesh = new THREE.Mesh(
      geo,
      gold
        ? new THREE.MeshStandardMaterial({ color: 0xb49a6a, metalness: 0.8, roughness: 0.32 })
        : surface(c),
    )
    mesh.position.y = y
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.userData.assemblyPart = 'stand'
    g.add(mesh)
  }
  return g
}
function body(c: PhotoSolidConfig, geom: THREE.BufferGeometry, map?: THREE.Texture) {
  const { height, depth } = dimensions(c)
  const front = map
    ? new THREE.MeshBasicMaterial({ map, color: 0xffffff, toneMapped: false })
    : surface(c)
  const mesh = new THREE.Mesh(geom, [front, surface(c)])
  const bounds = geom.boundingBox!
  const factor = height / (bounds.max.y - bounds.min.y)
  const fit = Math.min(factor, 1.3 / (bounds.max.x - bounds.min.x))
  mesh.scale.set(fit, fit, (depth * fit) / factor)
  mesh.position.y = (c.stand === 'none' ? 0 : 0.048) - fit * bounds.min.y
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.userData.assemblyPart = c.progress === 3 ? 'finish' : c.progress === 1 ? 'stand' : 'body'
  return mesh
}
export async function photoSolidObject(input: PhotoSolidConfig): Promise<THREE.Group> {
  const c = photoSolidSchema.parse({ ...input, progress: 3 })
  const root = new THREE.Group()
  const { width, depth } = dimensions(c)
  const geometry = buildPhotoGeometry(c.width, c.rows, decodeBase64(c.field))
  try {
    const texture = await loadTexture(c)
    root.add(stand(c, width, depth), body(c, geometry, texture))
    root.rotation.y = THREE.MathUtils.degToRad(c.angle)
    return root
  } catch (error) {
    geometry.dispose()
    release(root)
    throw error
  }
}
export function mountPhotoSolid(ctx: WidgetContext): WidgetInstance<PhotoSolidConfig> {
  const root = new THREE.Group()
  ctx.root.add(root)
  let current: PhotoSolidConfig | undefined,
    geometry: THREE.BufferGeometry | undefined,
    bodyMesh: THREE.Mesh | undefined,
    base: THREE.Group | undefined,
    texture: THREE.Texture | undefined
  let signature = '',
    textureKey = '',
    token = 0,
    disposed = false,
    generation = 0,
    error = '',
    inspected: string | undefined
  const ids = ['stand', 'body', 'finish']
  function applyInspection() {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      const key = o.userData.assemblyPart
      const selected = !inspected || key === inspected || (key === 'finish' && inspected === 'body')
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        m.transparent = !selected
        m.opacity = selected ? 1 : 0.18
        m.depthWrite = selected
        m.needsUpdate = true
      }
    })
  }
  function sync({ config: c }: WidgetState<PhotoSolidConfig>) {
    if (disposed) return
    const next = JSON.stringify([c.width, c.rows, c.field])
    const rebuild = !geometry || next !== signature
    if (rebuild) {
      const g = buildPhotoGeometry(c.width, c.rows, decodeBase64(c.field))
      if (bodyMesh) {
        bodyMesh.removeFromParent()
        for (const m of bodyMesh.material as THREE.Material[]) m.dispose()
        bodyMesh = undefined
      }
      geometry?.dispose()
      geometry = g
      signature = next
      generation++
    }
    if (base) release(base)
    const d = dimensions(c)
    base = stand(c, d.width, d.depth)
    if (c.progress > 0 && c.stand !== 'none') root.add(base)
    if (bodyMesh) {
      bodyMesh.removeFromParent()
      for (const m of bodyMesh.material as THREE.Material[]) m.dispose()
      bodyMesh = undefined
    }
    if (c.texture !== textureKey) {
      texture?.dispose()
      texture = undefined
    }
    if (c.progress >= 2 || (c.progress === 1 && c.stand === 'none')) {
      bodyMesh = body(c, geometry!, c.progress === 3 ? texture : undefined)
      root.add(bodyMesh)
    }
    root.position.set(ctx.desk.x + c.position[0], ctx.desk.top, ctx.desk.z + c.position[1])
    root.rotation.y = THREE.MathUtils.degToRad(c.angle)
    if (c.texture !== textureKey) {
      textureKey = c.texture
      const id = ++token
      loadTexture(c).then(
        (t) => {
          if (disposed || id !== token) {
            t.dispose()
            return
          }
          texture = t
          error = ''
          if (current?.progress === 3)
            sync({ config: current, view: {} } as WidgetState<PhotoSolidConfig>)
          ctx.request()
        },
        (e) => {
          if (!disposed && id === token) {
            error = String(e)
            ctx.request()
          }
        },
      )
    }
    current = c
    applyInspection()
    ctx.geometryChanged?.()
    ctx.request()
  }
  function dispose() {
    if (disposed) return
    disposed = true
    token++
    ctx.signal.removeEventListener('abort', dispose)
    if (base) release(base)
    if (bodyMesh) {
      bodyMesh.removeFromParent()
      for (const m of bodyMesh.material as THREE.Material[]) m.dispose()
    }
    geometry?.dispose()
    texture?.dispose()
    root.removeFromParent()
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  if (ctx.signal.aborted) dispose()
  return {
    update: sync,
    parts: () => ids.slice(0, current?.progress ?? 0),
    pickPart(ray) {
      root.updateWorldMatrix(true, true)
      const hit = ray.intersectObject(root, true)[0]
      const name = hit?.object.userData.assemblyPart
      return typeof name === 'string' ? { name, distance: hit.distance } : undefined
    },
    inspectParts(open, part) {
      inspected = open ? part : undefined
      applyInspection()
      ctx.request()
    },
    diagnostics: () => ({
      progress: current?.progress ?? 0,
      total: 3,
      parts: ids.slice(0, current?.progress ?? 0),
      generation,
      textureError: error,
    }),
    dispose,
  }
}
