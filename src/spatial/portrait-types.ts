import type { Camera, Point3 } from './interior'
export type PortraitMesh = {
  indices: Uint16Array
  colors: Uint8Array // three sRGB bytes per vertex
  uv: Float32Array // u, v, blend, v=0 at the top
  positions: Float32Array // dynamic world xyz
  normals: Float32Array // dynamic world unit xyz
}
export type RoomDepth = { width: number; height: number; depth: Float32Array }
export type FigureLight = { center: Point3; right: boolean; detail?: boolean }
export interface PortraitRenderer {
  readonly kind: 'cpu' | 'gpu'
  /** Canvas dimensions are set by the caller before drawing. */
  draw(camera: Camera, room?: RoomDepth, light?: FigureLight): void
  clear(): void
  stop(): void
}
