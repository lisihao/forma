import { Vector3 } from 'three'
import { WorldFigures } from '../spatial/world-figure'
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
      title: '林岚（GNM 内置）',
      resources: ['/habitat/lin.fgp', '/habitat/lin.webp', '/habitat/wardrobe.webp'],
      mount({ root, camera, assets, daylight, error }) {
        const figures = new WorldFigures(root, error, daylight)
        let last = ''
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
          head() {
            const head = figures.characters()[0]?.head
            return head && new Vector3(head.x, head.y - 0.18, head.z)
          },
          speak(seconds) {
            figures.speak('host', seconds, 1)
          },
          tick(seconds) {
            figures.tick(seconds, camera.position)
          },
          pick(ray) {
            return !!ray.intersectObjects(figures.meshes(), false).length
          },
          diagnostics() {
            return figures.characters()[0]
          },
          dispose() {
            figures.clear()
          },
        }
      },
    })
  },
}
