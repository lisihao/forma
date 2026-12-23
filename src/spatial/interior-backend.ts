import type { Camera, FrameSpec, XY } from './interior'
export type InteriorFrame = {
  id: number
  revision: number
  camera: Camera
  width: number
  height: number
  ms: number
  motion: boolean
  workers: number
  parts: number
}
export type InteriorHit = {
  frameId: number
  revision: number
  owner: number
  piece: number
  depth: number
}
/** A pixel belongs to a specific displayed frame. Owner is the actor's positive integer key,
 * piece is its ZERO-based index in actor.model.pieces, depth is camera-forward metres. */
export interface InteriorRenderer {
  readonly kind: 'cpu' | 'gpu'
  readonly latest: InteriorFrame | undefined
  readonly idle: boolean
  start(): Promise<void>
  setPhoto(photo: ImageData): void
  show(spec: FrameSpec, revision: number, motion?: boolean): void
  hit(p: XY): InteriorHit | undefined
  /** Copy of the displayed frame. Camera-forward metres, in top-down row order. */
  readDepth(): { width: number; height: number; depth: Float32Array } | undefined
  stop(): void
}
export type InteriorFactory = (
  canvas: HTMLCanvasElement,
  frame: (f: InteriorFrame) => void,
  fail: (message: string) => void,
) => InteriorRenderer
