import * as THREE from 'three'
import type { FormaPlugin, WidgetContext, WidgetInstance } from '../plugins/types'
import { glbConfig, readSimreadyModel, SIMREADY_WIDGET, type GlbConfig } from './simready-glb'

type Placement = { x: number; z: number; size?: [number, number, number] }

/** Preserve the GLB node hierarchy. Fit its actual transformed vertices, not
 * the local accessor bounds, so a Z-up conversion and offset roots still land on the desk. */
export async function decodeSimready(bytes: ArrayBuffer) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const manager = new THREE.LoadingManager().setURLModifier((url) => {
    if (!url.startsWith('blob:') && !url.startsWith('data:')) throw Error('GLB 资源必须全部内嵌')
    return url
  })
  const { scene, scenes } = await new GLTFLoader(manager).parseAsync(bytes, '')
  const root = new THREE.Group()
  root.name = 'simready-model'
  const resources = new Set<{ dispose(): void }>()
  const images = new Set<ImageBitmap>()
  let triangles = 0
  for (const group of scenes)
    group.traverse((node) => {
      if (!(node instanceof THREE.Mesh || node instanceof THREE.Line || node instanceof THREE.Points))
        return
      resources.add(node.geometry)
      if (node instanceof THREE.SkinnedMesh) resources.add(node.skeleton)
      if (node instanceof THREE.InstancedMesh) resources.add(node)
      if (node instanceof THREE.Mesh) {
        node.castShadow = node.receiveShadow = true
        triangles += (node.geometry.index ?? node.geometry.attributes.position).count / 3
      }
      for (const mat of Array.isArray(node.material) ? node.material : [node.material]) {
        resources.add(mat)
        for (const value of Object.values(mat)) {
          if (!(value instanceof THREE.Texture)) continue
          resources.add(value)
          if (typeof ImageBitmap !== 'undefined' && value.image instanceof ImageBitmap)
            images.add(value.image)
        }
      }
    })
  function dispose() {
    root.removeFromParent()
    resources.forEach((item) => item.dispose())
    resources.clear()
    images.forEach((image) => image.close())
    images.clear()
  }
  const box = new THREE.Box3().setFromObject(scene, true)
  const extent = box.getSize(new THREE.Vector3())
  if (
    !scene.getObjectByProperty('isMesh', true) ||
    !extent.toArray().every((n) => n > 1e-8 && n < 1e8)
  ) {
    dispose()
    throw Error('SimReady GLB 的三维包围盒无效')
  }
  const footprint = box.getCenter(new THREE.Vector3())
  footprint.y = box.min.y
  scene.position.sub(footprint)
  root.add(scene)
  function place({ x, z, size }: Placement, desk: WidgetContext['desk']) {
    root.position.set(desk.x + x, desk.top, desk.z + z)
    if (size) root.scale.fromArray(size).divide(extent)
    else root.scale.setScalar(1)
    root.updateMatrixWorld(true)
  }
  return { root, place, dispose, triangles, extent }
}

type Model = Awaited<ReturnType<typeof decodeSimready>>
type Mount =
  | { phase: 'empty' | 'disposed' }
  | { phase: 'loading' | 'failed'; key: string }
  | { phase: 'ready'; key: string; model: Model }

export function mountSimready(
  ctx: WidgetContext,
  load = async (config: GlbConfig) => {
    const file = await readSimreadyModel(config.source, config)
    ctx.signal.throwIfAborted()
    return decodeSimready(file.bytes)
  },
): WidgetInstance<GlbConfig> {
  let state: Mount = { phase: 'empty' }
  let placement: Placement
  function release() {
    if (state.phase === 'ready') state.model.dispose()
  }
  function place(model: Model) {
    model.place(placement, ctx.desk)
    ctx.geometryChanged?.()
  }
  return {
    update({ config, view }) {
      if (state.phase === 'disposed' || ctx.signal.aborted) return
      const [x, z] = config.position
      const size = view.spec.widgets?.find((w) => w.id === ctx.id)?.size
      const moved =
        !placement || x !== placement.x || z !== placement.z || String(size) !== String(placement.size)
      placement = { x, z, size }
      const key = [config.source, config.sha256, config.bytes].join('/')
      if ('key' in state && state.key === key) {
        if (moved && state.phase === 'ready') place(state.model)
        return
      }
      release()
      const ticket = (state = { phase: 'loading' as const, key })
      void load(config).then(
        (model) => {
          // A superseded load can only dispose its own scene, even if an undo
          // and redo have already selected the same digest again.
          if (state !== ticket || ctx.signal.aborted) return model.dispose()
          state = { phase: 'ready', key, model }
          ctx.root.add(model.root)
          place(model)
        },
        (error) => {
          if (state !== ticket || ctx.signal.aborted) return
          state = { phase: 'failed', key }
          ctx.error?.(error instanceof Error ? error.message : String(error))
          ctx.request()
        },
      )
    },
    pick(ray) {
      if (state.phase === 'ready' && ray.intersectObject(state.model.root, true).length)
        return 'inspect'
    },
    diagnostics() {
      if (state.phase !== 'ready') return { phase: state.phase }
      const { root, triangles, extent } = state.model
      return {
        phase: state.phase,
        triangles,
        size: extent.clone().multiply(root.scale).toArray(),
        foot: root.position.toArray(),
      }
    },
    dispose() {
      release()
      state = { phase: 'disposed' }
    },
  }
}

export const simreadyWidget: FormaPlugin = {
  id: 'widget-simready-glb',
  apiVersion: 1,
  version: '1.0.0',
  title: 'SimReady 物件',
  description: '从本机缓存或离线作品装配经过校验的 GLB。',
  register(host) {
    host.widgets.register<GlbConfig>({
      id: SIMREADY_WIDGET,
      title: 'SimReady 物件',
      hint: '点击近看物件与来源',
      schema: glbConfig,
      mount: mountSimready,
    })
  },
}
