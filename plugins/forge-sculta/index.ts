import * as THREE from 'three'
import type { FormaPlugin, WidgetContext, WidgetInstance } from '../../src/plugins/types'
import type { GlbAsset } from '../../src/spatial/glb'
import { createLibrary, displayName, resources, schema, type Config, type Library } from './artifact'
import { buildObject } from './finish'
import { edit } from './editor'
import manifest from './plugin.json'

const rotate = (config: Config) => ({ ...config, turn: (config.turn + 1) % 8 })
type Display = ReturnType<typeof buildObject> & { digest: string }
type MountState =
  | { phase: 'empty' | 'disposed' }
  | { phase: 'loading'; design: string; previous?: Display }
  | { phase: 'ready'; design: string; display: Display }
  | { phase: 'error'; design: string; message: string }

export function mountObject(
  ctx: WidgetContext,
  library: Pick<Library, 'model'> & Partial<Pick<Library, 'onReview'>>,
): WidgetInstance<Config> {
  let state: MountState = { phase: 'empty' }
  let config: Config
  function visible() {
    return state.phase === 'ready'
      ? state.display
      : state.phase === 'loading'
        ? state.previous
        : undefined
  }
  function release(display?: Display) {
    display?.group.removeFromParent()
    display?.dispose()
  }
  function pose(display: Display) {
    const [x, z] = config.position
    display.group.position.set(ctx.desk.x + x, ctx.desk.top, ctx.desk.z + z)
    display.group.rotation.y = (config.turn * Math.PI) / 4
    ctx.geometryChanged?.()
  }
  function attach(design: string, asset: GlbAsset) {
    const display = { ...buildObject(ctx, asset), digest: asset.digest }
    ctx.root.add(display.group)
    release(visible())
    state = { phase: 'ready', design, display }
    pose(display)
  }
  const unwatch = library.onReview?.(({ design, asset }) => {
    if (!ctx.signal.aborted && state.phase === 'error' && state.design === design) attach(design, asset)
  })
  function dispose() {
    if (state.phase === 'disposed') return
    unwatch?.()
    release(visible())
    state = { phase: 'disposed' }
    ctx.signal.removeEventListener('abort', dispose)
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  return {
    update({ config: next }) {
      if (ctx.signal.aborted || state.phase === 'disposed') return
      const previous = config
      config = next
      if ('design' in state && state.design === next.design) {
        if (
          state.phase === 'ready' &&
          (next.turn !== previous.turn || next.position.some((n, i) => n !== previous.position[i]))
        )
          pose(state.display)
        return
      }
      // Keep the mounted drawing until the successor owns its finish leases.
      // This also avoids re-baking shared textures during a parameter edit.
      const request = { phase: 'loading', design: next.design, previous: visible() } as const
      state = request
      void library
        .model(next.design)
        .then((asset) => {
          // A→B→A still has three distinct owners. A late callback from the
          // first A must not allocate any GL handle for the last A.
          if (state !== request || ctx.signal.aborted) return
          attach(request.design, asset)
        })
        .catch((error) => {
          if (state !== request || ctx.signal.aborted) return
          release(request.previous)
          const message = error instanceof Error ? error.message : '无法读取作品'
          state = { phase: 'error', design: request.design, message }
          ctx.geometryChanged?.()
          ctx.error?.(message)
        })
    },
    pick(ray) {
      if (state.phase !== 'ready') return
      state.display.group.updateWorldMatrix(true, true)
      if (ray.intersectObject(state.display.group, true).length) return 'turn'
    },
    diagnostics() {
      if (state.phase !== 'ready')
        return { phase: state.phase, error: state.phase === 'error' ? state.message : undefined }
      const meshes = state.display.group.children.filter(
        (o): o is THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> =>
          o instanceof THREE.Mesh && !!o.userData.partKey,
      )
      const bound = meshes.filter(
        (m) =>
          m.material.map?.name.startsWith('Matsynth/') &&
          m.material.normalMap &&
          m.material.roughnessMap,
      )
      return {
        phase: state.phase,
        digest: state.display.digest,
        turn: config.turn,
        meshes: meshes.length,
        finished: bound.length,
        finishes: [...new Set(bound.map((m) => m.material.map!.name.split('/')[1]))].sort(),
      }
    },
    dispose,
  }
}

const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const library = createLibrary()
    host.widgets.register<Config>({
      id: 'forge',
      title: '造物',
      schema,
      resources,
      hint: '点击作品旋转 45°，在透视台的「造物」中换一件。',
      summary: (config) => displayName(config.design) + '　' + config.turn * 45 + '°',
      actions: { turn: rotate },
      bindings: {
        turn: (config) => config.turn,
        custom: (config) => Number(config.design.startsWith('v1.')),
      },
      editor: (context) => edit(context, library),
      mount: (ctx) => mountObject(ctx, library),
      render2d(ctx) {
        const rotate = document.createElement('button')
        rotate.type = 'button'
        rotate.onclick = () => ctx.dispatch('turn')
        ctx.root.append(rotate)
        return {
          update({ config }) {
            rotate.textContent = displayName(config.design) + '　' + config.turn * 45 + '°　旋转'
          },
          dispose() {
            rotate.remove()
          },
        }
      },
    })
  },
}
export default plugin
