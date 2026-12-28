// Regenerate the public root-directory inventory. No asset contents are downloaded.
import { writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { simreadyTree, useCliProxy } from './simready-tree.mjs'

const minimumDirectories = 3285 // Guard against a truncated inventory; upstream additions are allowed.
const pageBase = 'https://huggingface.co/datasets/nvidia/simready-assets/tree/main/'
const resolveBase = 'https://huggingface.co/datasets/nvidia/simready-assets/resolve/main/'
const categories = [
  ['food', '食品'],
  ['kitchen', '厨房用品'],
  ['furniture', '家具'],
  ['tools', '工具'],
  ['vehicles', '车辆和零件'],
  ['industrial', '工业设备'],
  ['storage', '储存与包装'],
  ['electronics', '电子设备'],
  ['medical', '医疗'],
  ['decor', '装饰'],
  ['safety', '安全'],
  ['cleaning', '清洁和卫生'],
  ['office', '文具与办公'],
  ['paint', '涂料'],
  ['personal', '个人用品和玩具'],
  ['consumables', '耗材'],
  ['other', '其他'],
]
const groups = [
  'food grocery',
  'kitchenware dishware utensil utensils cookware appliance refrigerator',
  'furniture cabinet chair table lighting lamp blinds bed bedding desk sofa stool facilityFurniture',
  'handTool powerTool serviceTool testingTool tireTool tool tools hardware socket screw ladder',
  'vehicle vehicleSupport bodyPart engineComponent engineAssembly interiorPart drivetrain suspension brakeSystem steeringSystem wheelAssembly tire fuelSystem exhaustSystem coolingSystem steering engine carFrame automotive',
  'equipment factory fixture modular structure conveyor warehouse airSystem hvac electricalSystem construction climate extrusion hopper pipe ventilation facilitySystem facilityEquipment machine machineGuard scaffold drainage grid rail supply workshopSystem workstation robotics',
  'box container crate storage pallet rack drum pail bucket bin pack case trolley handTruck palletJack paperbag storageSystem tiltTruck cart ibcTank shelve ramp',
  'computer digitalSystem electrical screen wire monitor power security',
  'Xray labware needle bandage instrument bottle device facemask medical robot stethoscope syringe ultrasound wheelChair tray light',
  'decor textileDecor env mirror',
  'safety ppe fireProtection barrier signage sign detector fireExtinguisher safetyBoard',
  'cleaning trashCan wasteManagement waste trash sanitary fauset washBasin purifier',
  'stationery stationary paper book magazines set',
  'paint',
  'toy toys personal accessory clogs',
  'consumable fluid tape',
].map((s) => new Set(s.split(' ')))
const translations = {
  kettle: '水壶',
  electric: '电',
  teapot: '茶壶',
  tea: '茶',
  coffee: '咖啡',
  chair: '椅子',
  table: '桌子',
  cup: '杯子',
  mug: '马克杯',
  plate: '盘子',
  bowl: '碗',
  bottle: '瓶子',
  spoon: '勺子',
  fork: '叉子',
  knife: '刀',
  pan: '平底锅',
  pot: '锅',
  oven: '烤箱',
  refrigerator: '冰箱',
  lamp: '灯',
  sofa: '沙发',
  cabinet: '柜子',
  box: '箱子',
  pallet: '托盘',
  crate: '货箱',
  shelf: '货架',
  rack: '货架',
  screwdriver: '螺丝刀',
  screw: '螺丝',
  apple: '苹果',
  banana: '香蕉',
  orange: '橙子',
  bread: '面包',
  car: '汽车',
  wheel: '车轮',
  tire: '轮胎',
  wrench: '扳手',
  hammer: '锤子',
  eyeglasses: '眼镜',
  glasses: '眼镜',
  xray: 'X 光机',
  filter: '滤芯',
  compressor: '压缩机',
  pliers: '钳子',
  ratchet: '棘轮',
  drill: '电钻',
  saw: '锯子',
  conveyor: '输送机',
  warehouse: '仓库',
  forklift: '叉车',
  robot: '机器人',
  engine: '发动机',
  vehicle: '车辆',
  brake: '刹车',
  container: '容器',
  cardboard: '纸板',
  barrel: '桶',
  bucket: '桶',
  bag: '袋子',
  bin: '收纳箱',
  tape: '胶带',
  soap: '肥皂',
  towel: '毛巾',
  trash: '垃圾',
  computer: '电脑',
  keyboard: '键盘',
  monitor: '显示器',
  mouse: '鼠标',
  printer: '打印机',
  notebook: '笔记本',
  book: '书',
  pen: '笔',
  pencil: '铅笔',
  light: '灯',
  lighting: '照明',
  desk: '书桌',
  bed: '床',
  blinds: '百叶窗',
  plant: '植物',
  door: '门',
  ladder: '梯子',
  stove: '炉灶',
  dishwasher: '洗碗机',
  microwave: '微波炉',
  toaster: '烤面包机',
  fridge: '冰箱',
  spatula: '锅铲',
  chopsticks: '筷子',
  beverage: '饮料',
  beer: '啤酒',
  lemon: '柠檬',
  cucumber: '黄瓜',
  pear: '梨',
  grape: '葡萄',
  potato: '土豆',
  egg: '鸡蛋',
  donut: '甜甜圈',
  cake: '蛋糕',
  canned: '罐装',
  boxed: '盒装',
  metal: '金属',
  plastic: '塑料',
  ceramic: '陶瓷',
  glass: '玻璃',
}
const classify = (id) => {
  const prefix = id.split('_')[0]
  if (prefix === 'consumable' && /_(cup|organizer_condiment|sugarPacket)_/.test(id)) return 1
  if (prefix === 'consumable' && /_(absorbent|microfiber|paperTowel)_/.test(id)) return 11
  if (prefix === 'misc') {
    if (/^misc_(bag|basket|box|cardboardBox)/.test(id)) return 6
    if (/^misc_(notebook|printerPaper|sticker|tape)/.test(id)) return 12
    if (/^misc_(toy|ball|golfBall|slipper|eyeGlasses)/.test(id)) return 14
    if (/^misc_(cassette|headphones|speaker)/.test(id)) return 7
    if (/^misc_(glass|hanger)/.test(id)) return 9
  }
  if (prefix === 'prop' && id.includes('_cleaning_')) return 11
  const i = groups.findIndex((g) => g.has(prefix))
  return i < 0 ? categories.length - 1 : i
}
useCliProxy()
const { entries: root, pages } = await simreadyTree()
const entries = []
const seenSlugs = new Set()
for (const entry of root) {
  if (entry.type !== 'directory') continue
  const id = entry.path,
    slug = id.toLowerCase()
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id) || seenSlugs.has(slug))
    throw Error(`Unsafe or colliding asset path: ${id}`)
  seenSlugs.add(slug)
  entries.push([classify(id), id])
}
if (entries.length < minimumDirectories)
  throw Error(
    `Expected at least ${minimumDirectories} directories, received ${entries.length}; review upstream before updating baseline`,
  )
entries.sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
const index = {
  version: 1,
  license: 'CC-BY-4.0',
  attribution: 'NVIDIA SimReady Assets (CC BY 4.0)',
  pageBase,
  resolveBase,
  categories,
  translations,
  assets: entries,
}
const data = JSON.stringify(index) + '\n'
const raw = Buffer.byteLength(data),
  gzip = gzipSync(data, { level: 9 }).length
if (raw >= 300_000 || gzip >= 60_000) throw Error(`Index exceeds size budget: ${raw}/${gzip}`)
await writeFile(new URL('../public/assets/hub/simready-index.json', import.meta.url), data)
console.log(
  JSON.stringify({
    pages,
    directories: entries.length,
    raw,
    gzip,
    categories: categories.map(([name], i) => [name, entries.filter((e) => e[0] === i).length]),
  }),
)
