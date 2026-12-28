import type { ActorAppearance } from '../../src/composer/appearance'

export const styles = {
  ocean: { title: '星海蓝瞳', iris: '#4f86f7', hair: '#35416b', outfit: 'tide' },
  amber: { title: '琥珀暖秋', iris: '#c97b3e', hair: '#78433e', outfit: 'maple' },
  mint: { title: '薄荷清风', iris: '#3eb89a', hair: '#386268', outfit: 'breeze' },
} as const
export const cuts = {
  tide: { label: '潮汐长裙', ink: '#21305c', silk: '#38659b', gem: '#55d5df', length: 30 },
  maple: { label: '枫叶外套', ink: '#602f46', silk: '#ae4a50', gem: '#ffb45b', length: 47 },
  breeze: { label: '风铃百褶', ink: '#194a50', silk: '#398681', gem: '#a5f3b2', length: 59 },
}
export function palette(appearance?: ActorAppearance) {
  const preset = appearance?.preset ?? 'ocean'
  const style = styles[preset]
  return {
    preset,
    iris: appearance?.iris ?? style.iris,
    hair: appearance?.hair ?? style.hair,
    outfit: appearance?.outfit ?? style.outfit,
  }
}
export type Cut = keyof typeof cuts
