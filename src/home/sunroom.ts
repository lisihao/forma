import { sampleLens, type Calibration } from '../spatial/interior'
import type { Definition } from '../spatial/space-contract'
import type { Room } from '../spatial/floor'
import type { Choice } from './selection'
export type Home = {
  label: string
  photo: string
  room: Room
  lens: Calibration
  light: 'left' | 'right'
  error: number
}
export const sunroom: Home = {
  label: '日光客厅',
  photo: 'sunroom-v1',
  lens: sampleLens,
  light: 'left',
  error: 0.01,
  room: {
    w: 5.6,
    d: 3.4,
    clearance: 0.9,
    route: [
      { x: 4.22, z: 0 },
      { x: 5.12, z: 3.4 },
    ],
    obstacles: [{ x: 0.34, z: 3, w: 0.49, d: 0.53, yaw: 0 }],
  },
}
export function shopping(home: Home, list: Choice[], budgetFen = 2000000): Definition {
  return {
    room: home.room,
    space: home.photo + '|' + JSON.stringify(home.lens),
    budgetFen,
    uncertainty: home.error,
    catalogue: list.map(({ item, model }) => ({
      key: item.id,
      name: item.name,
      model,
      priceFen:
        item.price !== undefined && item.price > 0 && item.currency === 'CNY'
          ? Math.round(item.price * 100)
          : undefined,
    })),
  }
}
export function preferred(home: Home, choice: Choice) {
  const large = (choice.item.depth ?? 1) > 1.33
  return { x: home.room.w * 0.414, z: home.room.d * (large ? 0.608 : 0.546), yaw: large ? 0 : -0.194 }
}
