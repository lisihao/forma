import { Vector3 } from 'three'
let figuresClass: typeof import('../spatial/world-figure').WorldFigures | undefined
export async function prepareFigures() {
  figuresClass ??= (await import('../spatial/world-figure')).WorldFigures
}
import type { FormaPlugin } from './types'

export const lin: FormaPlugin = {
  id: 'actor-lin',
  apiVersion: 1,
  version: '0.1.0',
  title: '林岚（GNM 内置）',
  description: '桌边常驻向导、姿态和对白。',
  register(host) {
    host.actors.register({
      id: 'lin',
      legacyAssets: true,
      title: '林岚（GNM 内置）',
      resources: ['/habitat/lin.fgp', '/habitat/lin.webp', '/habitat/wardrobe.webp'],
      mount({ root, camera, assets, daylight, error, signal }) {
        if (!figuresClass) throw Error('引导员尚未准备完成')
        const figures = new figuresClass(root, error, daylight)
        let last = ''
        let seconds = performance.now() / 1000
        return {
          update(view) {
            const key = JSON.stringify([view.guide.name, view.guide.pose])
            if (last === key) return
            figures.update(
              view.projection,
              { specs: [view.guide], states: view.characters, assets, worldId: assets },
              camera.position,
              performance.now() / 1000,
            )
            last = key
          },
          canManipulate: () => !!figures.characters().length,
          head() {
            const head = figures.characters()[0]?.head
            return head && new Vector3(head.x, head.y - 0.18, head.z)
          },
          speak(now) {
            figures.perform(null)
            figures.speak('host', now, 1)
          },
          perform(cue) {
            if (signal.aborted) return
            figures.perform(cue)
            figures.tick((seconds = performance.now() / 1000), camera.position)
          },
          tick(now) {
            seconds = now
            figures.tick(seconds, camera.position)
          },
          pick(ray) {
            return !!ray.intersectObjects(figures.meshes(), false).length
          },
          diagnostics() {
            return { ...figures.characters()[0], grip: figures.grip() }
          },
          dispose() {
            figures.clear()
          },
        }
      },
    })
  },
}
