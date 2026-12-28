import type { FormaPlugin, LensExtension } from './types'

/** Definitions are also used by the renderer's backwards-compatible API. */
export const builtinLensDefinitions: LensExtension[] = [
  { id: 'clean', title: '标准 3D', mode: 0, barrel: 0.005 },
  { id: 'handheld-real', title: '实拍镜头', mode: 1, barrel: 0.005 },
  { id: 'cinema', title: '电影镜头', mode: 2, barrel: 0.002, finish: 'cinema' },
  { id: 'film', title: '胶片镜头', mode: 2, barrel: 0.002, finish: 'film' },
  { id: 'natural', title: '自然镜头', mode: 2, barrel: 0, finish: 'natural' },
]

export const builtinLenses: FormaPlugin[] = builtinLensDefinitions.map((lens) => ({
  id: `lens-${lens.id}`,
  apiVersion: 1,
  version: '0.1.0',
  title: lens.title,
  description: `Built-in ${lens.title} lens.`,
  register(host) {
    const registration = host.lenses.register(lens)
    return () => registration.dispose()
  },
}))
