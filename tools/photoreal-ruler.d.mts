export interface RulerImage {
  width: number
  height: number
  data: Uint8Array
}
export interface RulerMetrics {
  width: number
  height: number
  pixels: number
  over: number
  d40: number
  p5: number | null
  p50: number | null
  p95: number | null
  S50: number | null
  S90: number | null
  darkA: number | null
  darkB: number | null
  hf50: number | null
  flat: number | null
  samples: { saturation: number; dark: number; tiles: number }
}
export function decodePng(data: Uint8Array): RulerImage
export function loadImage(path: string): Promise<RulerImage>
export function measureImage(image: RulerImage): RulerMetrics
export function measureFile(path: string): Promise<RulerMetrics>
