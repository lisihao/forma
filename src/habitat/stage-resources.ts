import type { WorldExtension } from '../plugins/types'
import type { DeskMaps } from '../spatial/desk-furnishings'

export type DeskAssets = {
  oak: ImageBitmap | HTMLImageElement
  deskMaps: DeskMaps
  linen: ImageBitmap
  dispose(): void
}

export const habitatLights = Object.freeze({
  'jiangnan-study': '/habitat/jiangnan-study.ktx2',
  'modern-studio': '/habitat/modern-studio.ktx2',
} as const)

export const deskPreviewPaths = ['/habitat/desk-preview.webp'] as const

/** These are host-owned reusable furnishing materials, not a scene ID list. */
export const deskFurnishingPaths = [
  '/habitat/oak.webp',
  '/habitat/walnut.webp',
  '/habitat/polish.webp',
  '/habitat/polish-normal.webp',
  '/habitat/linen.webp',
] as const
export const roomFurnishingPaths = [
  '/habitat/art.webp',
  '/habitat/vase.fgp',
  '/objects/vase.jpg',
  '/objects/vase-normal.jpg',
  '/habitat/court-finish.webp',
  '/habitat/courtyard.webp',
  '/habitat/studio-court.webp',
  '/habitat/bark.webp',
] as const

export function worldFurnishingPlan(style?: Pick<WorldExtension, 'furnishing'>) {
  const kind = style?.furnishing?.kind ?? 'room'
  const lights = style?.furnishing
    ? style.furnishing.lightmap
      ? [style.furnishing.lightmap]
      : []
    : Object.keys(habitatLights)
  if (kind === 'desk' && lights.length) throw Error('Desk furnishing cannot bind a room lightmap')
  for (const id of lights)
    if (!Object.hasOwn(habitatLights, id)) throw Error('Unknown room lightmap: ' + id)
  const previewPaths: readonly string[] = kind === 'desk' ? deskPreviewPaths : []
  const paths: string[] = [...deskFurnishingPaths, ...previewPaths]
  if (style?.furnishing?.environment) paths.push(style.furnishing.environment)
  if (kind === 'room') paths.push(...roomFurnishingPaths)
  if (lights.length)
    paths.push(
      '/habitat/basis.wasm.gzip',
      ...lights.map((id) => habitatLights[id as keyof typeof habitatLights]),
    )
  return { kind, lights, paths, previewPaths } as const
}
