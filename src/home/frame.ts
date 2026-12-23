import { calibrate, type FrameSpec, type Orbit, type Point3 } from '../spatial/interior'
import type { Projection } from '../spatial/layout'
import type { Home } from './sunroom'

export const hostSpot = (home: Home) => ({ x: home.room.w * 0.696, z: home.room.d * 0.575 })
export function shot(
  home: Home,
  view: Projection,
  orbit: Orbit,
  guide: boolean,
  aspect: number,
  face?: Point3,
): FrameSpec {
  const selected = view.focus?.actor
  const inspect = orbit.mode === 'inspect'
  const actors =
    inspect && selected
      ? [
          {
            ...selected,
            alert: false,
            model: {
              ...selected.model,
              pieces: selected.model.pieces.map((p) => ({ ...p, alert: false })),
            },
          },
        ]
      : view.rows.map((r) => r.actor)
  const sample = home.photo === 'sunroom-v1'
  const framing = face
    ? {
        target: { ...face, y: face.y - 0.075 },
        span: 0.47,
        height: 0.55,
        at: { x: 0.5, y: 0.49 },
        orbitDistance: 1.55,
      }
    : sample && guide
      ? {
          target: { x: aspect < 1.2 ? 3.15 : 2.775, y: 0.83, z: 1.66 },
          span: aspect < 1.2 ? 4.4 : 3.69,
          height: 2.31,
          at: { x: 0.5, y: aspect < 1 ? 0.445 : 0.438 },
        }
      : undefined
  return {
    room: view.room,
    source: calibrate(view.room, home.lens),
    actors,
    orbit,
    sample,
    guides: !inspect && !face,
    warn: !view.clear,
    debug: false,
    rightLight: home.light === 'right',
    focus: selected?.owner,
    framing,
  }
}
