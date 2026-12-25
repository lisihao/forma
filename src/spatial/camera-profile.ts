import { builtinLensDefinitions } from '../plugins/builtin-lenses'

/** The lens belongs to the renderer. A missing field keeps older archives readable. */
export const cameraPresets = builtinLensDefinitions.map((lens) => lens.id)
export type CameraPreset = string
export const defaultCamera: CameraPreset = 'handheld-real'

/** Invert the same normalized mapping used by the resolve for point labels. */
export const barrel = 0.005
export function lensScale(x: number, y: number, distortion = barrel) {
  return 1 + distortion * (0.5 * (x * x + y * y) - 1)
}
export function displayScale(x: number, y: number, distortion = barrel) {
  let k = 1
  for (let i = 0; i < 6; i++) k = 1 / lensScale(x * k, y * k, distortion)
  return k
}
