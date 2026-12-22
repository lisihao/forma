import scans from './scans.json'
import type { ItemSpec } from '../places/blueprint'
import type { Vec } from '../places/solid'

export type AssetKey = keyof typeof scans
type Edition = {
  name: string
  tag: string
  price: number
  mass: number
  height: number
  yaw: number
  description: string
}
// Illustrative prices (fen), weights (grams), exhibit sizes (m). They do not
// describe a retailer, a historical attribution, or measurements of the files.
export const editions: Record<AssetKey, Edition> = {
  vase: {
    name: '青花瓶',
    tag: 'ceramic',
    price: 68000,
    mass: 1230,
    height: 0.407,
    yaw: 0.15,
    description: '放大瓶肩，细看釉下的花枝和瓶口边缘。',
  },
  elephant: {
    name: '木雕象',
    tag: 'wood',
    price: 26000,
    mass: 520,
    height: 0.209,
    yaw: -0.29,
    description: '转到侧面，木纹沿象背延伸到卷起的鼻尖。',
  },
  shell: {
    name: '海螺',
    tag: 'marine',
    price: 15800,
    mass: 245,
    height: 0.082,
    yaw: 0.32,
    description: '翻看螺口，浅色内壁和螺壳上的棱脊触感迥异。',
  },
  brass: {
    name: '黄铜瓶',
    tag: 'metal',
    price: 46000,
    mass: 930,
    height: 0.359,
    yaw: 0.06,
    description: '转动瓶身，暖色反光会沿曲面移动。',
  },
  whale: {
    name: '铜鲸',
    tag: 'metal',
    price: 82000,
    mass: 1560,
    height: 0.186,
    yaw: 1.02,
    description: '从底座转到尾鳍，看看金属表面的深浅变化。',
  },
  jug: {
    name: '陶壶',
    tag: 'ceramic',
    price: 32000,
    mass: 710,
    height: 0.192,
    yaw: -0.52,
    description: '拿起来看壶嘴、把手，以及两处与壶身相接的地方。',
  },
  slender: {
    name: '细颈瓶',
    tag: 'ceramic',
    price: 38500,
    mass: 650,
    height: 0.342,
    yaw: 0.4,
    description: '从斜上方能看见细长的瓶口和圆肩。',
  },
  ceramic: {
    name: '陶瓶',
    tag: 'ceramic',
    price: 39500,
    mass: 1070,
    height: 0.338,
    yaw: -0.18,
    description: '沿瓶腹缓慢旋转，比较不同角度的釉面。',
  },
  bust: {
    name: '半身像',
    tag: 'stone',
    price: 128000,
    mass: 3580,
    height: 0.393,
    yaw: 0.21,
    description: '贴近观察雕像表面，再绕到背面看衣褶与发丝。',
  },
  bowl: {
    name: '木碗',
    tag: 'wood',
    price: 13500,
    mass: 345,
    height: 0.074,
    yaw: 0.02,
    description: '从上方看碗内细纹，翻过来观察碗底。',
  },
  compass: {
    name: '罗盘',
    tag: 'metal',
    price: 54000,
    mass: 395,
    height: 0.144,
    yaw: -0.07,
    description: '稍微向下转，刻度盘与铰链都能单独看清。',
  },
  basket: {
    name: '藤篮',
    tag: 'weave',
    price: 21800,
    mass: 435,
    height: 0.069,
    yaw: 0,
    description: '查看篮口，沿着边缘辨认交错的编织纹路。',
  },
}
export const assetKeys = Object.keys(editions) as AssetKey[]
export const isAsset = (id: string): id is AssetKey => Object.hasOwn(editions, id)
export const sizes = Object.freeze(
  Object.fromEntries(
    assetKeys.map((id) => {
      const { height } = editions[id]
      return [id, Object.freeze({ height, radius: (scans[id].radius * height) / scans[id].size[1] })]
    }),
  ) as Record<AssetKey, { height: number; radius: number }>,
)
export const displayNames = assetKeys.map((k) => editions[k].name)
export function known(name: string): AssetKey {
  const key = assetKeys.find((k) => editions[k].name === name || k === name)
  if (!key) throw Error('当前目录没有“' + name + '”')
  return key
}
export function piece(id: AssetKey): ItemSpec {
  const { name, tag, price, mass, yaw, description } = editions[id]
  const { radius: r, height: h } = sizes[id]
  // A portable analytic proxy is useful even in a host which has no scan viewer.
  const at: Vec = [0, h / 2, 0]
  return {
    id,
    name,
    kind: 'custom',
    tone: 'milk',
    info: description,
    tag,
    fields: { price, mass },
    yaw,
    proxy: { radius: r, height: h },
    look: { assetKey: id },
    parts: [
      {
        shape: 'oval',
        size: [2 * r, h, 2 * r],
        at,
        material: tag === 'metal' ? 'brass' : tag === 'wood' ? 'wood' : 'glaze',
        color: tag === 'metal' ? 0xb78b4e : tag === 'wood' ? 0x936039 : 0xddd8cc,
      },
    ],
  }
}
