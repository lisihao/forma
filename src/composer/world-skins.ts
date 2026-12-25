import type { WorldSkinId } from './habitat'

export type WorldSkin = Readonly<{
  title: string
  modern: boolean
  exposure: number
  reflection: number
  air: number
}>
export const worldSkins: Readonly<Record<WorldSkinId, WorldSkin>> = Object.freeze({
  'jiangnan-study': Object.freeze({
    title: '江南雨季书房',
    modern: false,
    exposure: 1.02,
    reflection: 0.46,
    air: 0.16,
  }),
  'modern-studio': Object.freeze({
    title: '现代极简画室',
    modern: true,
    exposure: 1.06,
    reflection: 0.64,
    air: 0.57,
  }),
})
