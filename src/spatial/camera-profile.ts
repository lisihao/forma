/** The lens belongs to the renderer. A missing field keeps older archives readable. */
export const cameraPresets = ['clean', 'handheld-real', 'cinema'] as const
export type CameraPreset = (typeof cameraPresets)[number]
export const defaultCamera: CameraPreset = 'handheld-real'

/** Invert the same normalized mapping used by the resolve for point labels. */
export const barrel = 0.005
export function lensScale(x: number, y: number) {
  return 1 + barrel * (0.5 * (x * x + y * y) - 1)
}
export function displayScale(x: number, y: number) {
  const k = 1 / lensScale(x, y)
  return 1 / lensScale(x * k, y * k)
}
