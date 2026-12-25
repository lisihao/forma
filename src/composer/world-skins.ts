export type WorldSkin = Readonly<{
  title: string
  modern: boolean
  exposure: number
  reflection: number
  air: number
  mix: Readonly<{ rain: number; birds: number; wind: number }>
}>
export const worldSkins = Object.freeze({
  'jiangnan-study': Object.freeze({
    title: '江南雨季书房',
    modern: false,
    exposure: 1.02,
    reflection: 0.46,
    air: 0.16,
    mix: Object.freeze({ rain: 0.32, birds: 0.24, wind: 0.38 }),
  }),
  'modern-studio': Object.freeze({
    title: '现代极简画室',
    modern: true,
    exposure: 1.06,
    reflection: 0.64,
    air: 0.57,
    mix: Object.freeze({ rain: 0, birds: 0, wind: 0.5 }),
  }),
} satisfies Record<string, WorldSkin>)
