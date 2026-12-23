import { sourcePriceFen } from '../spatial/source-coverage'
import catalogue from './catalogue.json'
import type { FurnitureItem } from '../spatial/furniture-page'
import { assemble, renderable, type Assembly, type Upholstery } from '../spatial/upholstery'

export type Entry = FurnitureItem & {
  manual?: boolean
  cn?: string
  oldPrice?: number
  promo?: string
  evidence?: string
  observedAt?: string
  sha256?: string
}
export type Choice = { item: Entry; model?: Assembly; profile: boolean }
/** Optional catalogue data. The same generic seats, cushions and surface
 * generator also work when no visual descriptor is available. */
const looks: Record<string, Partial<Upholstery>> = {
  STOCKHOLM: {
    style: 'loose',
    color: 0xab7147,
    finish: 'leather',
    leg: 'metal',
    legHeight: 0.127,
    arm: 0.088,
    armTop: 0.672,
    seatHeight: 0.43,
    seats: 2,
    backs: 3,
  },
  VISKAFORS: {
    style: 'shelter',
    color: 0xbda993,
    legHeight: 0.097,
    leg: 'wood',
    arm: 0.184,
    armTop: 0.656,
    seatHeight: 0.438,
    seats: 2,
    backs: 3,
  },
  LANDSKRONA: {
    style: 'tufted',
    color: 0x41584a,
    legHeight: 0.151,
    leg: 'metal',
    arm: 0.115,
    armTop: 0.65,
    seatHeight: 0.452,
    seats: 2,
    backs: 2,
  },
  KIVIK: {
    style: 'classic',
    color: 0x678889,
    leg: 'plinth',
    legHeight: 0.022,
    arm: 0.224,
    armTop: 0.55,
    seatHeight: 0.445,
    seats: 2,
    backs: 2,
  },
  JÄTTEBO: {
    style: 'modular',
    color: 0xd1bba4,
    finish: 'cord',
    leg: 'plinth',
    legHeight: 0.021,
    arm: 0.18,
    armTop: 0.7,
    seatHeight: 0.465,
    seats: 4,
    backs: 5,
    chaise: 'right',
    seatDepth: 0.95,
  },
  GULLVALLA: {
    style: 'compact',
    color: 0x75856c,
    leg: 'wood',
    legHeight: 0.15,
    arm: 0.113,
    armTop: 0.572,
    seatHeight: 0.448,
    seats: 2,
    backs: 2,
  },
  VIMLE: {
    style: 'classic',
    color: 0x333337,
    finish: 'leather',
    legHeight: 0.042,
    leg: 'wood',
    arm: 0.162,
    armTop: 0.675,
    seatHeight: 0.48,
    seats: 4,
    backs: 4,
    returnSide: 'left',
    chaise: 'right',
    seatDepth: 0.98,
    chaiseDepth: 1.64,
  },
  MANNARP: {
    style: 'high',
    color: 0xdcd7bd,
    leg: 'wood',
    legHeight: 0.162,
    arm: 0.079,
    armTop: 0.645,
    seatHeight: 0.453,
    seats: 1,
    backs: 2,
  },
  'IKEA PS 2026': {
    style: 'daybed',
    color: 0xd4c7bc,
    leg: 'wood',
    legHeight: 0.123,
    arm: 0,
    armTop: 0.42,
    seatHeight: 0.436,
    seats: 1,
    backs: 2,
  },
}
export function choices(entries: Entry[]): Choice[] {
  return entries.map((item) => {
    const ref = catalogue.find(
      (row) =>
        row.id === item.sku?.replaceAll('.', '') && new URL(item.href).hostname === 'www.ikea.cn',
    )
    const look = ref ? looks[ref.name] : undefined
    return { item, model: renderable(item) ? assemble(item, look) : undefined, profile: !!look }
  })
}
export const samples = () => choices(catalogue)
export function label(item: Entry) {
  return (
    item.name
      .split(/\s+[\u3400-\u9fff]/u)[0]
      .trim()
      .slice(0, 50) || item.name
  )
}
export const yuan = (value: number) => '¥' + value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
export const priceOf = (item: Entry) =>
  item.price == null
    ? '价格待核'
    : item.currency === 'CNY'
      ? sourcePriceFen(item) === undefined
        ? '价格待核'
        : yuan(item.price)
      : [item.price, item.currency || '币种待核'].join(' ')
export const centimetres = (v: number) => Math.round(v * 100)
export const sizeOf = (item: Entry) =>
  !item.width || !item.depth
    ? '尺寸待核'
    : [item.width, item.depth, ...(item.height ? [item.height] : [])].map(centimetres).join(' × ') +
      ' cm'
export const queryPage = 'https://www.ikea.cn/cn/zh/cat/bu-yi-san-ren-sha-fa-10670/'
export const sampleLink =
  'https://www.ikea.cn/cn/zh/p/stockholm-si-de-ge-er-mo-san-ren-sha-fa-xi-ge-lao-la-zi-ran-se-30245044/'
