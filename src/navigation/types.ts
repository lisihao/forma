/** S0 navigation is a spatial query. Metres, +Y up; only the host can move an actor. */
export type Point = [number, number, number]
export type Body = { radius: number; height: number }
export type Floor = { positions: number[]; indices: number[] }
export type Obstacle = { id: string; center: Point; size: Point; yaw?: number }
export type Route = { reachable: boolean; waypoints: Point[]; lengthM: number }
export type NavigationMesh = {
  readonly revision: number
  readonly disposed: boolean
  /** Replace the live set by identity. Unchanged solids retain their handles. */
  setObstacles(boxes: readonly Obstacle[]): void
  path(from: Point, to: Point): Route
  isPathValid(waypoints: readonly Point[]): boolean
  dispose(): void
}
export type NavigationProvider = {
  id: string
  title: string
  create(floor: Floor, body: Body, signal: AbortSignal): Promise<NavigationMesh>
}
export type NavigationProfile = {
  provider: string
  body: Body
  floor: Floor | [number, number, number, number]
  obstacles: Obstacle[]
}

export function rectangle([x0, x1, z0, z1]: readonly number[], y = 0): Floor {
  return { positions: [x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], indices: [0, 2, 1, 0, 3, 2] }
}
