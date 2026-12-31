import { z } from 'zod'
import type { OpeningSpec } from '../../src/spatial/sdf-opening'
import type { WidgetDescription } from '../../src/world-query/components'
export const MODEL_SCALE = 0.18
export const facadeSchema = z.strictObject({
  position: z.tuple([z.number().min(-1.2).max(1.2), z.number().min(-0.4).max(0.4)]).default([0, 0]),
  angle: z.number().min(-180).max(180).default(0),
  tilt: z.number().int().min(-70).max(70).multipleOf(5).default(0),
  benchX: z.number().min(-1.25).max(-0.2).default(-1.03),
  width: z.number().int().min(1200).max(2900).default(2400),
  radius: z.number().int().min(0).max(350).default(120),
  pitch: z.number().int().min(100).max(300).default(160),
  finish: z.enum(['oak', 'metal', 'stone']).default('oak'),
  detail: z.boolean().default(true),
})
export type FacadeConfig = z.infer<typeof facadeSchema>
export const wallSpec = (c: FacadeConfig): OpeningSpec => ({
  width: 3.6,
  height: 3,
  depth: 0.23,
  openingWidth: c.width / 1000,
  openingHeight: 2.35,
  sill: 0.3,
  radius: c.radius / 1000,
})
export const slatCount = (c: FacadeConfig) => Math.max(2, Math.ceil((c.width * 36) / (100 * c.pitch)))
export const partTitles = {
  wall: '灰泥墙体',
  frame: '窗框',
  glass: '玻璃',
  screen: '遮阳格栅',
  terrace: '露台',
  bench: '长凳',
  pool: '水庭',
} as const
export function describeFacade(c: FacadeConfig): WidgetDescription {
  const opening = { widthMm: c.width, heightMm: 2350, radiusMm: c.radius }
  const materials = {
    wall: 'plaster',
    frame: c.finish,
    glass: 'glass',
    screen: c.finish,
    terrace: 'stone',
    bench: 'oak',
    pool: 'water',
  }
  const w = c.width / 1000,
    a = (c.angle * Math.PI) / 180
  // Interaction anchors and extents in the tabletop world; design measurements stay in mm.
  function space(x: number, y: number, z: number, width: number, height: number, depth: number) {
    const s = MODEL_SCALE
    return {
      offset: [
        s * (x * Math.cos(a) + z * Math.sin(a)),
        s * y,
        s * (z * Math.cos(a) - x * Math.sin(a)),
      ] as [number, number, number],
      bounds: [s * width, s * height, s * depth] as [number, number, number],
    }
  }
  const geometry = {
    wall: space(0, 1.68, 0, 3.6, 3, 0.23),
    frame: space(0, 1.655, 0.14, w + 0.12, 2.47, 0.066),
    glass: space(0, 1.655, 0.035, w - 0.055, 2.295, 0.01),
    screen: space(w * 0.32 - 0.045, 1.655, 0.225, w * 0.36, 2.23, 0.105),
    terrace: space(0, 0.08, 0.95, 3.8, 0.163, 3.15),
    bench: space(c.benchX, 0.65, 1.09, 0.88, 0.83, 0.37),
    pool: space(0.99, 0.18, 1.13, 1.3, 0.065, 1.68),
  }
  const dimensions = {
    wall: { widthMm: 3600, heightMm: 3000, depthMm: 230, openingMm: c.width },
    frame: opening,
    glass: opening,
    screen: { ...opening, pitchMm: c.pitch, count: slatCount(c), angleDeg: c.angle, tiltDeg: c.tilt },
    terrace: {},
    bench: { eyeHeightMm: 700 },
    pool: {},
  }
  return {
    position: c.position,
    bounds: [3.8 * MODEL_SCALE, 3.3 * MODEL_SCALE, 3.25 * MODEL_SCALE],
    state: { ...opening, pitchMm: c.pitch, count: slatCount(c), material: c.finish, angleDeg: c.angle },
    parts: (Object.keys(partTitles) as (keyof typeof partTitles)[]).map((key) => ({
      key,
      title: partTitles[key],
      ...geometry[key],
      state: { material: materials[key], ...dimensions[key] },
      capabilities:
        key === 'screen'
          ? ['resize', 'refinish', 'respace', 'tilt']
          : key === 'frame'
            ? ['resize', 'refinish', 'round']
            : key === 'wall' || key === 'glass'
              ? ['resize', 'round']
              : [],
    })),
  }
}
