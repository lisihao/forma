import { z } from 'zod'
import { Vector3 } from 'three'
import { createDesktopItems } from '../spatial/desktop-items'
import { desktopLabels, desktopLayout } from '../habitat/layout'
import type { FormaPlugin } from './types'

/** The same tile/book batch serves all desk worlds and both live portals.
 * The world can supply interpolated poses without changing the declaration. */
export const desktopItems: FormaPlugin = {
  id: 'widget-desk-items',
  apiVersion: 1,
  version: '1.0.0',
  title: '桌面物件',
  description: '随账目与待办变化的木牌、砝码和书册。',
  register(host) {
    host.widgets.register({
      id: 'desk-items',
      title: '桌面物件',
      schema: z.strictObject({}),
      resources: ['/habitat/walnut.webp', '/habitat/linen.webp'],
      mount({ root, desk, finish }) {
        const items = createDesktopItems(!!finish?.modern, finish?.scans)
        root.add(items.group)
        let last: unknown
        return {
          update({ view, poses, frame }) {
            if (last !== view) {
              items.update(desktopLabels(view))
              last = view
            }
            const positions =
              poses ??
              desktopLayout(
                view,
                new Vector3(-0.435, 0.315, 0),
                new Vector3(0.435, 0.315, 0),
                undefined,
              )
            items.place(positions, view.links, desk.top, (frame ?? view.environment).lampGlow)
          },
          pick(ray) {
            const hit = ray.intersectObject(items.mesh, false)[0]
            return hit?.instanceId === undefined ? undefined : items.at(hit.instanceId)
          },
          dispose() {
            items.group.removeFromParent()
            items.dispose()
          },
        }
      },
    })
  },
}
