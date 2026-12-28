import type { ActorAppearance } from '../../src/composer/appearance'

export const styles = {
  ocean: { title: '星海蓝瞳', iris: '#4f86f7', hair: '#35416b', highlight: '#3f62b6', outfit: 'tide' },
  amber: { title: '琥珀暖秋', iris: '#c97b3e', hair: '#78433e', highlight: '#d6a77a', outfit: 'maple' },
  mint: { title: '薄荷清风', iris: '#3eb89a', hair: '#386268', highlight: '#81c6bb', outfit: 'breeze' },
} as const
export const cuts = {
  tide: { label: '经典白风衣' },
  maple: { label: '暖茶奶杏' },
  breeze: { label: '午夜墨蓝' },
}
export function palette(appearance?: ActorAppearance) {
  const preset = appearance?.preset ?? 'ocean'
  // An omitted preset is the original pilot; an explicit old preset keeps its colors.
  const style = appearance?.preset
    ? styles[preset]
    : {
        iris: '#8c9bcf',
        hair: '#373f60',
        highlight: '#3f62b6',
        outfit: 'tide' as const,
      }
  return {
    preset,
    iris: appearance?.iris ?? style.iris,
    hair: appearance?.hair ?? style.hair,
    highlight: appearance?.highlight ?? style.highlight,
    outfit: appearance?.outfit ?? style.outfit,
    pistol: appearance?.pistol ?? false,
  }
}
