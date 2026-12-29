import { z } from 'zod'
import type { HomeConfig } from '../../plugins/world-co-built-home/config'
import type { AffordanceExtension } from '../plugins/types'
import { desk } from '../spatial/desk'
import { AffordanceRegistry, type Refusal } from './executor'
import { distance } from './query'
import { entityId, type Point, type SceneEntity, type WorldSnapshot } from './schema'

const surfaces = z.enum(['study_desk', 'window_shelf'])
const portable = z.enum(['desk_book', 'desk_cup'])
export const keepsakeSpotIds = [
  'desk_book_slot',
  'desk_cup_slot',
  'desk_middle',
  'desk_front',
  'desk_right',
  'shelf_right',
] as const
export type KeepsakeSpotId = (typeof keepsakeSpotIds)[number]
const keepsakeSpotSchema = z.enum(keepsakeSpotIds)
const binding = z.strictObject({
  target: entityId,
  capability: entityId.refine((id) => id !== 'lamp_remote'),
})
const stops = {
  desk: [3.5, 1.42, 3.76],
  chair: [0.93, 1.48, 2.25],
  seated: [0.82, 1.36, 1.52],
  shelf: [5.65, 1.48, 1.34],
  player: [4.42, 1.48, 1.53],
  window: [3.78, 1.48, 1.04],
  plant: [1.47, 1.48, 0.85],
  console: [2.24, 1.48, 1.55],
} satisfies Record<string, Point>
const station = z.enum(['entry', ...(Object.keys(stops) as (keyof typeof stops)[])])

/** Only mutable, public room facts belong in the Workspace. No code, history or private inventory. */
export const homeEntityStateSchema = z
  .strictObject({
    revision: z.number().int().nonnegative(),
    bookOn: surfaces,
    cupOn: surfaces,
    open: z.boolean(),
    lampOn: z.boolean(),
    playing: z.boolean(),
    at: station,
    remotes: z
      .array(portable)
      .max(2)
      .refine((a) => new Set(a).size === a.length),
    bindings: z
      .array(binding)
      .max(32)
      .refine((rows) => new Set(rows.map((r) => r.target + '/' + r.capability)).size === rows.length)
      .optional(),
    keepsakeSpot: keepsakeSpotSchema.optional(),
    lastKeepsakeSpot: keepsakeSpotSchema.optional(),
  })
  .refine((s) => s.bookOn === 'study_desk' || s.cupOn === 'study_desk', '窗边矮柜只有一个空位')
export type HomeEntityState = z.infer<typeof homeEntityStateSchema>
export const initialHomeEntities = (): HomeEntityState => ({
  revision: 0,
  bookOn: 'study_desk',
  cupOn: 'study_desk',
  open: false,
  lampOn: true,
  playing: false,
  at: 'entry',
  remotes: [],
})
export type Keepsake = { asset: string; title: string; glowing: boolean }
export type DeskAsset = {
  id: string
  asset: string
  title: string
  offset: [number, number]
  size?: Point
}

// Metre anchors shared by the logical projection and the room's existing prop groups.
// The built-in desk is 3.28 × 1.55. The bay's right shelf ends at x=6.20, with a vase on the left.
const deskSlots: Record<string, Point> = {
  desk_book: [desk.x - 0.1, desk.top, desk.z + 0.28],
  desk_cup: [desk.x + 0.46, desk.top, desk.z + 0.01],
}
const shelfSlot: Point = [5.93, 0.89, 0.55]
export const keepsakeSlots: Record<KeepsakeSpotId, { supportId: 'study_desk' | 'window_shelf'; anchor: Point }> = {
  desk_book_slot: { supportId: 'study_desk', anchor: deskSlots.desk_book },
  desk_cup_slot: { supportId: 'study_desk', anchor: deskSlots.desk_cup },
  desk_middle: { supportId: 'study_desk', anchor: [desk.x - 0.1, desk.top, desk.z - 0.07] },
  desk_front: { supportId: 'study_desk', anchor: [desk.x + 0.38, desk.top, desk.z + 0.43] },
  desk_right: { supportId: 'study_desk', anchor: [desk.x + 1, desk.top, desk.z + 0.48] },
  shelf_right: { supportId: 'window_shelf', anchor: shelfSlot },
}
export function homeSlot(id: string, on: string): Point {
  return [...(on === 'window_shelf' ? shelfSlot : deskSlots[id])]
}
const on = (targetId: string) => ({ kind: 'on', targetId })
const support = (e: SceneEntity) => e.relations.find((r) => r.kind === 'on')?.targetId
const approach: Record<string, keyof typeof stops> = {
  study_desk: 'desk',
  window_shelf: 'shelf',
  reading_chair: 'chair',
  home_console: 'console',
  turntable_player: 'player',
  desk_lamp: 'player',
  window_hook: 'window',
  corner_plant: 'plant',
  window_keepsake: 'window',
}
const step = (at: keyof typeof stops) => ({ at, origin: stops[at] })
const denied = (reason: string): Refusal => ({ status: 'precondition_failed', reason })
const empty = z.strictObject({})

function entity(
  id: string,
  kind: string,
  zh: string,
  en: string,
  aliases: [string[], string[]],
  tags: string[],
  position: Point,
  bounds: Point,
  state: SceneEntity['state'] = {},
  relations: SceneEntity['relations'] = [],
): SceneEntity {
  return {
    id,
    instanceOf: 'asset://co-built-home/' + id.replaceAll('_', '-') + '@1',
    kind,
    labels: { zh, en },
    aliases: { zh: aliases[0], en: aliases[1] },
    tags,
    state,
    position,
    bounds,
    relations,
    capabilities: [],
  }
}

// Keep explicit near edges symmetric when an object leaves a cluster. The query radius is independent.
function links(e: SceneEntity, all: SceneEntity[]) {
  return [
    ...e.relations.filter((r) => r.kind !== 'near'),
    ...all
      .filter((other) => e !== other && distance(e.position, other.position) <= 0.75)
      .map((other) => ({ kind: 'near', targetId: other.id })),
  ]
}

export function createHomeRegistry(
  config: HomeConfig,
  keepsake?: Keepsake,
  extensions: readonly AffordanceExtension[] = [homeAffordances],
  items: DeskAsset[] = [],
  projectCapabilities?: (registry: AffordanceRegistry) => void,
) {
  const s = config.entities ? homeEntityStateSchema.parse(config.entities) : initialHomeEntities()
  const entities = [
    entity(
      'desk_book',
      'book',
      '书本',
      'Desk book',
      [
        ['书', '笔记本', '读物'],
        ['book', 'notebook'],
      ],
      ['阅读', 'movable'],
      homeSlot('desk_book', s.bookOn),
      [0.41, 0.12, 0.33],
      { open: s.open },
      [on(s.bookOn)],
    ),
    entity(
      'desk_cup',
      'cup',
      '茶杯',
      'Tea cup',
      [
        ['杯', '杯子', '陶杯'],
        ['cup', 'mug'],
      ],
      ['茶具', 'movable'],
      homeSlot('desk_cup', s.cupOn),
      [0.3, 0.14, 0.3],
      { filled: true },
      [on(s.cupOn)],
    ),
    entity(
      'desk_lamp',
      'light',
      '桌灯',
      'Desk lamp',
      [
        ['灯', '台灯', '阅读灯'],
        ['light', 'lamp'],
      ],
      ['照明', 'light'],
      [desk.x + 0.85, desk.top + 0.5, desk.z - 0.48],
      [0.38, 0.68, 0.38],
      { on: s.lampOn },
      [on('study_desk')],
    ),
    entity(
      'reading_chair',
      'seat',
      '休闲椅',
      'Reading chair',
      [
        ['椅子', '阅读椅', '躺椅'],
        ['chair', 'seat'],
      ],
      ['阅读', 'seat'],
      [0.82, 0.685, 1.45],
      [0.76, 1.27, 0.82],
      { occupied: s.at === 'seated' },
    ),
    entity(
      'study_desk',
      'surface',
      '书桌',
      'Study desk',
      [
        ['桌子', '桌面', '桌上'],
        ['desk', 'table'],
      ],
      ['桌面', 'surface'],
      [desk.x, desk.top, desk.z],
      [3.28, desk.top, 1.55],
    ),
    entity(
      'window_shelf',
      'surface',
      '窗边矮柜',
      'Window shelf',
      [
        ['窗边柜', '书架', '矮柜', '窗台', '窗边架', '柜子'],
        ['shelf', 'cabinet'],
      ],
      ['窗边', 'surface'],
      [5.64, 0.89, 0.55],
      [1.12, 0.89, 0.5],
    ),
    entity(
      'home_console',
      'console',
      '电视游戏机',
      'Game console',
      [
        ['电视', '游戏机', '手柄'],
        ['tv', 'console'],
      ],
      ['娱乐', 'game'],
      config.anchors.home_console,
      [1.23, 0.83, 0.44],
      { cartridges: config.cartridges.length },
      [on('study_desk')],
    ),
    entity(
      'window_hook',
      'hook',
      '窗边挂钩',
      'Window hook',
      [
        ['挂钩', '挂点'],
        ['hook', 'hanger'],
      ],
      ['窗边', 'anchor'],
      config.anchors.window_hook,
      [0.1, 0.1, 0.1],
      { occupied: !!keepsake && !s.keepsakeSpot },
    ),
    entity(
      'corner_plant',
      'plant',
      '角落绿植',
      'Corner plant',
      [
        ['绿植', '盆栽'],
        ['plant', 'foliage'],
      ],
      ['窗边', 'decor'],
      [1.05, 0.7, 0.54],
      [0.58, 1.49, 0.54],
    ),
    entity(
      'turntable_player',
      'record_player',
      '唱片机',
      'Record player',
      [
        ['留声机', '黑胶唱机', '唱机'],
        ['phonograph', 'vinyl'],
      ],
      ['娱乐', 'audio'],
      [desk.x + 1.27, 0.916, desk.z - 0.49],
      [0.34, 0.13, 0.28],
      { playing: s.playing },
      [on('study_desk')],
    ),
  ]
  if (keepsake) {
    const [x, y, z] = config.anchors.window_hook
    const hidden = s.keepsakeSpot ? keepsakeSlots[s.keepsakeSpot] : undefined
    entities.push({
      ...entity(
        'window_keepsake',
        'keepsake',
        keepsake.title,
        'Window keepsake',
        [['纪念物', '挂灯'], ['pendant']],
        ['窗边', 'light'],
        hidden ? [hidden.anchor[0], hidden.anchor[1] + 0.25, hidden.anchor[2]] : [x, y - 0.25, z],
        [0.3, 0.5, 0.3],
        hidden ? { glowing: keepsake.glowing, hidden: true } : { glowing: keepsake.glowing },
        [hidden ? on(hidden.supportId) : { kind: 'hangingAt', targetId: 'window_hook' }],
      ),
      instanceOf: keepsake.asset,
    })
  }
  for (const {
    id,
    asset,
    title,
    offset: [x, z],
    size,
  } of items) {
    const slug = asset.split('/').at(-1)!.split('@')[0]
    entities.push({
      ...entity(
        id,
        'asset',
        title,
        slug.replace(/[-_]/g, ' '),
        [[], [slug]],
        ['桌面物件'],
        [desk.x + x, desk.top, desk.z + z],
        size ?? [0.3, 0.3, 0.3],
        {},
        [on('study_desk')],
      ),
      instanceOf: asset,
    })
  }
  for (const e of entities) e.relations = links(e, entities)
  const origin = s.at === 'entry' ? config.userAvatar.home.origin : stops[s.at]
  const actor = { at: s.at, origin, reach: config.userAvatar.capabilities.reach }
  return new AffordanceRegistry(
    { actor, entities },
    {
      revision: s.revision,
      install(registry) {
        for (const extension of extensions)
          if (extension.world === 'co-built-home') extension.install(registry)
        for (const id of s.remotes) registry.attachAffordance(id, 'lamp_remote')
        for (const { target, capability } of s.bindings ?? []) {
          // A disabled plugin leaves a dormant public declaration, never executable code.
          if (
            registry.get(capability)?.attachTo?.includes(target) &&
            entities.some((e) => e.id === target) &&
            !registry
              .snapshot()
              .entities.find((e) => e.id === target)
              ?.capabilities.includes(capability)
          )
            registry.attachAffordance(target, capability)
        }
        projectCapabilities?.(registry)
      },
    },
  )
}

export function homeEntityState(
  { actor, entities }: WorldSnapshot,
  revision: number,
  bindings?: HomeEntityState['bindings'],
  previous?: Pick<HomeEntityState, 'keepsakeSpot' | 'lastKeepsakeSpot'>,
): HomeEntityState {
  const get = (id: string) => entities.find((e) => e.id === id)!
  return homeEntityStateSchema.parse({
    revision,
    bookOn: support(get('desk_book')),
    cupOn: support(get('desk_cup')),
    open: get('desk_book').state.open,
    lampOn: get('desk_lamp').state.on,
    playing: get('turntable_player').state.playing,
    at: actor.at,
    remotes: entities.filter((e) => e.capabilities.includes('lamp_remote')).map((e) => e.id),
    ...(bindings?.length && { bindings }),
    ...(previous?.keepsakeSpot && { keepsakeSpot: previous.keepsakeSpot }),
    ...(previous?.lastKeepsakeSpot && { lastKeepsakeSpot: previous.lastKeepsakeSpot }),
  })
}

function toggleLamp(world: WorldSnapshot, on?: boolean) {
  const lamp = world.entities.find((e) => e.id === 'desk_lamp')!
  return {
    changes:
      on === lamp.state.on ? [] : [{ id: lamp.id, state: { ...lamp.state, on: on ?? !lamp.state.on } }],
  }
}
const lampParams = z.strictObject({ on: z.boolean().optional() })

/** S0 installs code per world. An archive may opt into a reviewed binding, never introduce code. */
export const homeAffordances: AffordanceExtension = {
  id: 'home-controls',
  title: '书房交互',
  world: 'co-built-home',
  install(registry) {
    registry.register({
      id: 'inspect',
      title: '查看',
      verbs: [
        '看',
        '查',
        '寻找',
        '找',
        '定位',
        '哪里',
        '哪儿',
        '什么',
        'look',
        'show',
        'find',
        'where',
        'locate',
        'inspect',
      ],
      params: empty,
      reach: false,
      effect: () => ({ changes: [] }),
    })
    registry.register({
      id: 'approach',
      title: '走近',
      verbs: ['靠近', '走到', '移步', '到达', '去往', 'approach', 'walk to', 'go to', 'move closer'],
      params: empty,
      reach: false,
      precondition: ({ world }) =>
        world.actor.at === 'seated' ? denied('请先从椅子上起身') : undefined,
      effect: ({ target }) => ({
        changes: [],
        stance: step(approach[target.id] ?? approach[support(target)!]),
      }),
    })
    for (const e of registry.snapshot().entities) {
      registry.attachAffordance(e.id, 'inspect')
      registry.attachAffordance(e.id, 'approach')
    }
    registry.attachAffordance('desk_lamp', {
      id: 'toggle_light',
      title: '开关桌灯',
      verbs: ['切换', '开关', '点亮', '熄灭', 'turn on', 'turn off', 'toggle', 'switch'],
      params: lampParams,
      reach: true,
      effect: ({ world }, { on }) => toggleLamp(world, on),
    })
    registry.register({
      id: 'lamp_remote',
      title: '遥控桌灯',
      verbs: ['遥控', '遥控器', '控制', '控灯', '操控', '远控', 'remote', 'control'],
      attachTo: [...portable.options],
      controls: 'desk_lamp',
      params: lampParams,
      reach: true,
      effect: ({ world }, { on }) => toggleLamp(world, on),
    })
    registry.attachAffordance('turntable_player', {
      id: 'toggle_turntable',
      title: '开关唱机',
      verbs: [
        '启动',
        '停止',
        '播放',
        '暂停',
        '切换',
        '开关',
        'play',
        'start',
        'stop',
        'pause',
        'toggle',
        'switch',
      ],
      params: z.strictObject({ playing: z.boolean().optional() }),
      reach: true,
      effect: ({ target }, { playing }) => ({
        changes:
          playing === target.state.playing
            ? []
            : [{ id: target.id, state: { playing: playing ?? !target.state.playing } }],
      }),
    })
    for (const [id, title, open] of [
      ['open_book', '翻开书', true],
      ['close_book', '合上书', false],
    ] as const) {
      registry.attachAffordance('desk_book', {
        id,
        title,
        verbs: open
          ? ['翻开', '展开', '打开', 'open', 'read']
          : ['合上', '合起', '合拢', '关上', '关闭', 'close', 'shut'],
        params: empty,
        reach: true,
        precondition: ({ target }) =>
          target.state.open === open ? denied(open ? '书已翻开' : '书已合上') : undefined,
        effect: ({ target }) => ({ changes: [{ id: target.id, state: { ...target.state, open } }] }),
      })
    }
    for (const [id, title, seated] of [
      ['sit', '坐下', true],
      ['stand', '起身', false],
    ] as const) {
      registry.attachAffordance('reading_chair', {
        id,
        title,
        verbs: seated ? ['坐', '入座', 'sit', 'take a seat'] : ['起立', '站起', 'stand', 'get up'],
        params: empty,
        reach: seated,
        precondition: ({ target }) =>
          target.state.occupied === seated ? denied(seated ? '椅子已有人坐' : '还没有坐下') : undefined,
        effect: ({ target }) => ({
          stance: step(seated ? 'seated' : 'chair'),
          changes: [{ id: target.id, state: { occupied: seated } }],
        }),
      })
    }
    registry.register({
      id: 'move_to_surface',
      title: '移动',
      verbs: [
        '移',
        '搬',
        '挪',
        '放',
        '摆',
        '送到',
        '带到',
        '拿到',
        '拿回',
        '搁',
        'move',
        'carry',
        'put',
        'place',
        'bring',
        'relocate',
        'shift',
        'transfer',
      ],
      params: z.strictObject({ surfaceId: entityId }),
      reach: true,
      precondition({ target, world }, { surfaceId }) {
        const dest = world.entities.find((e) => e.id === surfaceId)
        if (!dest) return { status: 'not_found', reason: '找不到目标表面' }
        if (!surfaces.safeParse(surfaceId).success || dest.kind !== 'surface')
          return denied('这里不能放置物件')
        if (support(target) === surfaceId) return denied('物件已经放在这里')
        if (world.actor.at === 'seated') return denied('请先起身')
        if (surfaceId === 'window_shelf' && world.entities.some((e) => support(e) === surfaceId))
          return denied('窗边矮柜的空位已用完')
        // Carry to a declared standing point, then check the receiving slot independently.
        if (distance(stops[approach[surfaceId]], homeSlot(target.id, surfaceId)) > world.actor.reach)
          return { status: 'unreachable', reason: '从落点也够不到放置位置' }
      },
      effect({ target, world }, { surfaceId }) {
        target.position = homeSlot(target.id, surfaceId)
        target.relations = [on(surfaceId)]
        const changes = world.entities.flatMap((e) => {
          const relations = links(e, world.entities)
          if (e !== target && JSON.stringify(relations) === JSON.stringify(e.relations)) return []
          return [{ id: e.id, ...(e === target && { position: e.position }), relations }]
        })
        return { changes, stance: step(approach[surfaceId]) }
      },
    })
    for (const id of portable.options) registry.attachAffordance(id, 'move_to_surface')
  },
}
