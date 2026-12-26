import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { z } from 'zod'
import type { FormaPlugin } from '../../src/plugins/types'
import { materials, sourcePath, wasmPath } from './kernel'
import { finishes, type MaterialLibrary } from './library'
import { bindFinish } from './finish'
import { inspect } from './inspector'
import manifest from './plugin.json'

// A real S0 widget lets any world put a sample on its desk. Other consumers
// subscribe directly, so enabling PBR never inserts data in a user's workspace.
const schema = z.strictObject({
  material: z.enum(materials).default('granite'),
  position: z
    .tuple([z.number().min(-1.35).max(1.35), z.number().min(-0.58).max(0.58)])
    // Leave clearance between the balance foot and the front row of ledger tiles.
    .default([-0.61, 0.12]),
})
export function materialPlugin(library: MaterialLibrary): FormaPlugin {
  return {
    ...manifest,
    apiVersion: 1,
    register(host) {
      host.widgets.register({
        id: 'matsynth-swatch',
        title: '材质样板',
        schema,
        resources: [wasmPath, sourcePath],
        inspector: ({ root, signal, frame }) =>
          inspect(root, signal, library, () => frame(0.185, 0.79, 6.5)),
        hint: '点击样板切换纹理',
        actions: {
          next: (config) => ({
            ...config,
            material: materials[(materials.indexOf(config.material) + 1) % materials.length],
          }),
        },
        mount(ctx) {
          const sample = new THREE.Mesh(
            new RoundedBoxGeometry(0.36, 0.043, 0.26, 3, 0.012),
            new THREE.MeshStandardMaterial({ color: 0xffffff }),
          )
          sample.name = 'matsynth-swatch'
          sample.receiveShadow = sample.castShadow = true
          ctx.root.add(sample)
          let last: string | undefined
          let release: (() => void) | undefined
          return {
            update({ config }) {
              const [x, z] = config.position
              sample.position.set(ctx.desk.x + x, ctx.desk.top + 0.022, ctx.desk.z + z)
              if (last === config.material) return
              release?.()
              last = config.material
              const metal = ['brushed_steel', 'chrome', 'aluminium', 'mill_steel'].includes(last)
              release = bindFinish(
                ctx,
                sample.material,
                config.material,
                { metalness: metal ? 1 : 0 },
                library,
              )
            },
            pick(ray) {
              sample.updateWorldMatrix(true, false)
              if (ray.intersectObject(sample, false).length) return 'next'
            },
            dispose() {
              release?.()
              sample.removeFromParent()
              sample.geometry.dispose()
              sample.material.dispose()
            },
          }
        },
      })
      const disable = library.enable()
      const diagnostic =
        typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('diagnostics')
      if (diagnostic)
        Object.defineProperty(window, '__matsynth', {
          configurable: true,
          get: () => library.diagnostics(),
        })
      return () => {
        disable()
        if (diagnostic) Reflect.deleteProperty(window, '__matsynth')
      }
    },
  }
}
export default materialPlugin(finishes)
