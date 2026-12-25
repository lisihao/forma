/**
 * Single linear-space PBR material & texture representation shared across
 * GLB import (`glb.ts`) and rendering (`asset-view.ts`).
 */

export type PbrTexture = {
  mimeType: 'image/png' | 'image/jpeg'
  bytes: Uint8Array
  colorSpace: 'srgb' | 'linear'
  key: string
}

export type PbrMaterial = {
  /** Linear RGBA base color factor in [0, 1]. */
  baseColorFactor: [number, number, number, number]
  /** Linear metallic factor in [0, 1]. */
  metallicFactor: number
  /** Linear roughness factor in [0, 1]. */
  roughnessFactor: number
  /** Tangent-space normal scale (default 1). */
  normalScale: number
  baseColorTexture?: PbrTexture
  normalTexture?: PbrTexture
  metallicRoughnessTexture?: PbrTexture
  /** Linear baked illumination sampled from the second UV channel. */
  lightMapTexture?: PbrTexture
  lightMapIntensity?: number
}

export function srgbToLinear(c: number): number {
  const x = Math.max(0, Math.min(1, c))
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
}

export function linearToSrgb(c: number): number {
  const x = Math.max(0, Math.min(1, c))
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055
}

export function linearRgbToSrgbHex(r: number, g: number, b: number): number {
  const sr = Math.round(linearToSrgb(r) * 255)
  const sg = Math.round(linearToSrgb(g) * 255)
  const sb = Math.round(linearToSrgb(b) * 255)
  return (sr << 16) | (sg << 8) | sb
}

export function defaultPbrMaterial(
  baseColorFactor: [number, number, number, number] = [1, 1, 1, 1],
  metallicFactor = 0,
  roughnessFactor = 0.78,
): PbrMaterial {
  return {
    baseColorFactor,
    metallicFactor,
    roughnessFactor,
    normalScale: 1,
  }
}
