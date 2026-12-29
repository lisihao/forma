import { z } from 'zod'
import { homeConfig, homeSchema, type HomeConfig } from '../../plugins/world-co-built-home/config'
import { assetUri } from '../assets-hub/uri'
import { assets, embeddedAsset, type AssetEntry, type AssetHub } from '../assets-hub/store'
import { readHabitat, widgetConfig, type HabitatSpec } from '../composer/habitat'
import { editHabitat, openHabitat, previewHabitat, saveHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import { planWithModel } from '../plugins/plan'
import { recompileWorld } from '../world-ir/compiler'
import { parseWorldIR, type WorldIR } from '../world-ir/ir'
import { liveWorldIR } from '../world-ir/source'
import {
  executeAction,
  initialHomeEntities,
  type ActionRequest,
  type ActionResult,
  type AffordanceRegistry,
  type InversePatch,
  type KeepsakeSpotId,
} from '../world-query'
import { adoptRoom } from '../world-skills/execution'
import { markRoomAction } from '../world-capabilities/edges'
import type { CompanionRoutine } from '../world-companion'
import { projectRoom, roomRegistry } from './home-room'
import { FERRY_GOAL, FERRY_ROUNDS } from './ferry-logic'

export { projectRoom, roomRegistry } from './home-room'

export type Control = 'user' | 'companion-guided' | 'autonomous'
export type Cartridge = HomeConfig['cartridges'][number]
export type HomeTime = HomeConfig['time']
export type HomeStyle = HomeConfig['style']
type Trip = { place: 'ferry'; control: Exclude<Control, 'autonomous'>; cartridge: Cartridge }
type Visit =
  | { place: 'home'; control: 'user' | 'autonomous' }
  | Trip
  | { place: 'proposal'; control: 'autonomous' }
const home = (): Visit => ({ place: 'home', control: 'user' })

const award = z.strictObject({
  asset: assetUri,
  title: z.string().trim().min(1).max(280),
  cartridge: z.string().min(1).max(40),
})
export const memories = z.strictObject({
  version: z.literal(1),
  earned: z.array(award).max(64),
  sharedMemory: z.string().max(600),
})
export type Memories = z.infer<typeof memories>
export const emptyMemories = (): Memories => ({ version: 1, earned: [], sharedMemory: '' })
export function memoryKey(world: string, { userAvatar, aiCompanion }: HomeConfig) {
  return ['forma.home.private.v1', world, userAvatar.id, aiCompanion.id].join('/')
}

export function party(config: HomeConfig, spec: HabitatSpec, trip: Visit) {
  const visiting = trip.place === 'ferry'
  const { userAvatar, aiCompanion } = config
  return {
    place: visiting ? 'ferry' : 'home',
    control: trip.control,
    userAvatar: {
      id: userAvatar.id,
      name: userAvatar.name,
      appearance: visiting ? userAvatar.ferry.appearance : userAvatar.home.appearance,
    },
    aiCompanion: {
      id: aiCompanion.id,
      name: spec.character.name,
      appearance: visiting ? aiCompanion.ferry.appearance : (spec.character.actor ?? 'lin'),
    },
  }
}

type Skill = HomeConfig['userAvatar']['capabilities']['skills'][number]
// Metres and skill tags are declared by the world. No skeleton, frame or renderer participates.
export function canUse(config: HomeConfig, skill: Skill, anchor: keyof HomeConfig['anchors']) {
  const actor = config.userAvatar
  const origin = (anchor === 'ferry_pickup' ? actor.ferry : actor.home).origin
  const distance = Math.hypot(...config.anchors[anchor].map((v, i) => v - origin[i]))
  return actor.capabilities.skills.includes(skill) && distance <= actor.capabilities.reach
}

export async function resolveReward(uri: string, hub: AssetHub = assets): Promise<AssetEntry> {
  const entry = embeddedAsset(uri) ?? (await hub.fetch(uri))
  const widget = entry.widget
  if (
    entry.type !== 'object' ||
    !widget ||
    !plugins.widgets.get(widget.type) ||
    widget.config?.anchor !== 'loop' ||
    !entry.capabilities.actions.includes('glow')
  )
    throw Error('卡带奖励需要已启用、带吊环和发光能力的 S8 物件')
  widgetConfig({ id: 'window_hook', type: widget.type, config: widget.config })
  return entry
}

/** Exactly one active trip or companion request. A detached game cannot settle a newer visit. */
export class HomeVisit {
  private state: Visit = home()
  readonly routine?: CompanionRoutine
  constructor(routine?: CompanionRoutine) {
    this.routine = routine
  }
  get current(): Visit {
    if (this.state.place === 'home' && this.routine?.running)
      return { place: 'home', control: 'autonomous' }
    return this.state
  }
  enter(config: HomeConfig, cartridgeId: string) {
    if (this.state.place !== 'home') throw Error('请先回到房间')
    const cartridge = config.cartridges.find((c) => c.id === cartridgeId)
    if (!cartridge) throw Error('找不到这张卡带')
    if (!canUse(config, 'activate', 'home_console')) throw Error('化身够不到游戏机，或没有启动能力')
    if (!config.userAvatar.capabilities.skills.includes('catch')) throw Error('化身没有接星能力')
    this.routine?.depart()
    const trip: Trip = { place: 'ferry', control: 'user', cartridge }
    this.state = trip
    return trip
  }
  control(trip: Trip, config: HomeConfig, mode: Control) {
    if (this.state !== trip) return false
    if (
      mode !== 'user' &&
      (mode !== 'companion-guided' || !config.aiCompanion.capabilities.skills.includes('guide'))
    )
      throw Error('这次旅程不能使用该协作方式')
    trip.control = mode
    return true
  }
  leave(
    trip: Trip,
    result: { outcome: 'won' | 'exit'; score: number },
    config: HomeConfig,
    reward: AssetEntry,
    profile: Memories,
  ): Memories {
    if (this.state !== trip) return profile
    this.state = home()
    this.routine?.returned()
    if (result.outcome !== 'won') return profile
    if (
      !Number.isSafeInteger(result.score) ||
      result.score < FERRY_GOAL ||
      result.score > FERRY_ROUNDS.length ||
      trip.cartridge.reward !== reward.uri ||
      !config.cartridges.some((c) => c.id === trip.cartridge.id && c.reward === reward.uri)
    )
      throw Error('本局结果与奖励不符')
    if (!canUse(config, 'carry', 'ferry_pickup')) throw Error('化身够不到纪念物，或没有携带能力')
    const item = { asset: reward.uri, title: reward.title.zh, cartridge: trip.cartridge.id }
    return memories.parse({
      version: 1,
      earned: [item, ...profile.earned.filter((value) => value.asset !== reward.uri)].slice(0, 64),
      sharedMemory: '一起从「' + trip.cartridge.title + '」带回了' + item.title + '。',
    })
  }
  propose() {
    if (this.state.place !== 'home') throw Error('请先回到房间')
    this.routine?.pause()
    this.state = { place: 'proposal', control: 'autonomous' }
    return this.state
  }
  reset(visit: Visit) {
    if (this.state !== visit) return
    this.state = home()
    if (visit.place === 'ferry') this.routine?.returned()
  }
}

const group = 'home/window'
const lenses = { anime: 'clean', cinema: 'cinema', glamour: 'home-glamour' } as const
/** Scrubbing the clock immediately after hanging a lamp tests that same installation.
 * It must take only one Undo to remove the lamp and its rule together. */
export function changeHome(session: StudioSession, change: { style: HomeStyle } | { time: HomeTime }) {
  if (session.status !== 'idle') throw Error('请先完成本次预览')
  const { spec } = readHabitat(session.current)
  const config = homeConfig(spec)
  if (!config) throw Error('这个世界没有家庭游戏机')
  if ('style' in change) {
    if (config.style === change.style && spec.meta.camera === lenses[change.style]) return
    spec.meta.camera = lenses[change.style]
  } else if (config.time === change.time) return
  const console = spec.widgets!.find((w) => w.id === 'home_console')!
  console.config = homeSchema.parse({ ...config, ...change })
  const clockGroup = spec.widgets?.some((w) => w.id === 'window_hook') ? group : 'home/time'
  if ('time' in change) markRoomAction(spec)
  const approval = previewHabitat(session, session.begin(), spec)
  if ('time' in change) adoptRoom(session, approval, clockGroup, undefined, 'environment')
  else session.adopt(approval)
}

export const nightLaw = {
  id: 'window-night',
  title: '天黑后点亮窗边的纪念物',
  metric: 'home_console_night',
  op: '==',
  threshold: 1,
  when: 'home_console_night == 1',
  target: 'lampGlow',
  value: '1',
} as const
const command = z.strictObject({
  asset: assetUri,
  anchor: z.literal('window_hook'),
  action: z.literal('hang'),
  when: z.literal(nightLaw.when),
  target: z.literal('lampGlow'),
})
export function requestText(item: { title: string }) {
  const name = item.title === '拾星灯' ? '星星' : item.title
  return '把刚才捡到的' + name + '挂到窗边，以后天黑就亮'
}
function offlineProposal(prompt: string, entry: AssetEntry) {
  const match =
    /^(?:请|帮我)?把(?:刚才(?:捡到|获得|赢得|带回)的)?(.+?)挂(?:到|在)窗边[，,]?(?:以后)?(?:天黑|晚上)(?:就|自动)?(?:亮|点亮|亮灯)[。！!]?$/u.exec(
      prompt.replace(/\s/g, ''),
    )
  if (!match || ![entry.title.zh, '纪念物', ...entry.tags].includes(match[1]))
    throw Error('本地离线提案器只识别把已获得的纪念物挂到窗边、天黑点亮。可选择示例原句。')
  return {
    asset: entry.uri,
    anchor: 'window_hook',
    action: 'hang',
    when: nightLaw.when,
    target: 'lampGlow',
  }
}

export type ModelSettings = Record<string, string>
export type ProposalReceipt = {
  source: '本地离线提案器' | 'OpenAI 兼容模型'
  model?: string
  requested?: string
  usage?: { input: number; output: number }
}

export async function previewWindow(
  session: StudioSession,
  source: WorldIR,
  profile: Memories,
  prompt: string,
  settings?: ModelSettings,
  hub: AssetHub = assets,
) {
  if (session.status !== 'idle') throw Error('请先完成当前操作')
  const { spec } = readHabitat(session.current)
  const config = homeConfig(spec)
  const item = profile.earned[0]
  if (
    !config ||
    !item ||
    !config.cartridges.some((c) => c.id === item.cartridge && c.reward === item.asset)
  )
    throw Error('请先从这台游戏机带回纪念物')
  if (
    !config.aiCompanion.capabilities.skills.includes('propose') ||
    !canUse(config, 'hang', 'window_hook')
  )
    throw Error('缺少共建能力，或化身够不到窗边挂钩')
  if (
    spec.widgets?.some((w) => w.id === 'window_hook') ||
    spec.envBindings.some((b) => b.id === nightLaw.id)
  )
    throw Error('窗边挂钩已被占用')
  if (!prompt.trim() || prompt.length > 500) throw Error('请在 500 字以内说明想法')
  // A model can only suggest the one supported edit. In particular, a
  // provider echoing its example must not turn an explicit refusal into a draft.
  if (
    settings &&
    /不要|不挂|不亮|别挂|别亮|禁止|取消|移除|拆掉|取下|关灯|熄灯|\b(?:never|do not|don't|remove|cancel)\b/iu.test(
      prompt.replace(/\s+/g, ' '),
    )
  )
    throw Error('这句话包含取消或反向操作，未生成挂灯提案')
  const turn = session.begin()
  try {
    const reward = await resolveReward(item.asset, hub)
    turn.signal.throwIfAborted()
    const receipt: ProposalReceipt = settings
      ? { source: 'OpenAI 兼容模型', requested: settings.model?.trim() }
      : { source: '本地离线提案器', usage: { input: 0, output: 0 } }
    const raw = settings
      ? await planWithModel('openai-compat', prompt, turn.signal, {
          settings,
          output: {
            instruction:
              'Only return a JSON object. Interpret the user request for hanging the earned ' +
              JSON.stringify({ title: reward.title.zh, uri: reward.uri }) +
              ' at the window and turning it on after dark. For that intent, return exactly ' +
              JSON.stringify({
                action: 'hang',
                asset: reward.uri,
                anchor: 'window_hook',
                when: nightLaw.when,
                target: 'lampGlow',
              }) +
              '. For every other intent return {}. Never add fields.',
            maxTokens: 512,
          },
          usage: (value) => {
            receipt.usage = value
          },
          servedModel: (name) => {
            receipt.model = name
          },
        })
      : offlineProposal(prompt, reward)
    const draft = command.safeParse(raw)
    if (!draft.success || draft.data.asset !== reward.uri)
      throw Error('没有得到符合已获物件、窗边挂点和夜间条件的提案')
    const ir = liveWorldIR(source, spec, spec.meta.skin)
    ir.objects.push({ kind: 'asset', id: draft.data.anchor, asset: draft.data.asset, position: [0, 0] })
    ir.laws.push({ ...nightLaw })
    const reviewed = await recompileWorld(parseWorldIR(ir), spec, undefined, hub)
    if (!session.awaiting(turn)) throw Error('本次提案已过期')
    const approval = previewHabitat(session, turn, reviewed.spec)
    return { approval, receipt, entry: reward, accept: () => adoptRoom(session, approval, group) }
  } catch (error) {
    session.cancel(turn)
    throw error
  }
}

/** Both the editable blueprint and the HTML player start with this public
 * projection. A model follow-up, clipboard copy or JSON download uses it too. */
export function publicHomeCharacter<T extends { actor?: string; appearance?: unknown }>(character: T) {
  const publicRole = { ...character, actor: 'anime-code' }
  delete publicRole.appearance
  return publicRole
}

/** Editing the public cartridge must not replace a private companion. Only
 * preserve the local look for the same pair and an unchanged stock projection. */
export function retainHomeLook(previous: HabitatSpec, next: HabitatSpec): HabitatSpec {
  const from = homeConfig(previous)
  const to = homeConfig(next)
  if (
    !from ||
    !to ||
    previous.meta.id !== next.meta.id ||
    from.userAvatar.id !== to.userAvatar.id ||
    from.aiCompanion.id !== to.aiCompanion.id ||
    next.character.actor !== 'anime-code' ||
    next.character.appearance
  )
    return next
  const character = { ...next.character, actor: previous.character.actor ?? 'lin' }
  if (previous.character.appearance)
    character.appearance = structuredClone(previous.character.appearance)
  return { ...next, character }
}

/** Rebuild the public archive without a personal appearance, actor selection or operation history.
 * Private inventory and provider settings stay outside the public room. */
export function shareHome(session: StudioSession, skin: string, source?: WorldIR) {
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  const { spec } = readHabitat(session.current)
  delete spec.capabilityState
  spec.character = publicHomeCharacter(spec.character)
  const ir = source && liveWorldIR(source, spec, skin)
  return saveHabitat(openHabitat(spec).session, skin, { worldIR: ir, stripBusiness: true })
}

function publishRoom(session: StudioSession, registry: AffordanceRegistry) {
  editHabitat(session, (spec) =>
    projectRoom({ ...readHabitat(session.current), spec }, registry, undefined, 'restore'),
  )
  return roomRegistry(readHabitat(session.current)).snapshot()
}

export function runHomeAction(session: StudioSession, request: ActionRequest): ActionResult {
  if (session.status !== 'idle') return { status: 'precondition_failed', reason: '请先结束当前预览' }
  const view = readHabitat(session.current)
  const registry = roomRegistry(view)
  const before = registry.snapshot()
  const result = executeAction(registry, request)
  if (result.status !== 'ok' || (!result.changed.length && !result.inverse.stance)) return result
  projectRoom(view, registry)
  const traces = adoptRoom(session, previewHabitat(session, session.begin(), view.spec))
  const settled = roomRegistry(readHabitat(session.current))
  const { entities, actor } = settled.snapshot()
  if (traces.some((r) => r.status === 'ok')) {
    // Programmatic inverse patches must restore downstream rule effects as well.
    const { at, origin } = before.actor
    result.inverse = {
      revision: settled.revision,
      changes: before.entities.flatMap(({ id, state, position, relations }, i) =>
        JSON.stringify(before.entities[i]) === JSON.stringify(entities[i])
          ? []
          : [{ id, state, position, relations }],
      ),
      ...(at !== actor.at && { stance: { at, origin } }),
    }
  }
  return {
    ...result,
    entity: entities.find((e) => e.id === result.entity.id)!,
    changed: entities.filter((e) => result.inverse.changes.some((changed) => e.id === changed.id)),
  }
}

export function bindLampRemote(session: StudioSession, id: string) {
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  const registry = roomRegistry(readHabitat(session.current))
  registry.attachAffordance(id, 'lamp_remote')
  return publishRoom(session, registry).entities.find((e) => e.id === id)!
}

/** Programmatic undo/redo for a published effect. The drawer uses the same Workspace history
 * as the rest of the room so one undo also works across binding and declaration edits. */
export function applyHomePatch(session: StudioSession, patch: InversePatch) {
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  const registry = roomRegistry(readHabitat(session.current))
  const inverse = registry.applyPatch(patch)
  if (inverse.changes.length || inverse.stance) publishRoom(session, registry)
  return inverse
}

/** Temporarily place the single installed window_keepsake at a validated hiding spot
 * without creating a second lantern or disturbing the window night-light rule. */
export function hideKeepsake(session: StudioSession, spotId: KeepsakeSpotId) {
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  editHabitat(session, (spec) => {
    const widget = spec.widgets?.find((w) => w.id === 'home_console' && w.type === 'home-console')
    const config = homeConfig(spec)
    if (!widget || !config || !spec.widgets?.some((w) => w.id === 'window_hook' && w.asset))
      throw Error('请先将纪念物挂在窗边')
    const entities = config.entities ?? initialHomeEntities()
    widget.config = homeSchema.parse({
      ...config,
      entities: { ...entities, revision: entities.revision + 1, keepsakeSpot: spotId, at: 'seated' },
    })
  })
}

/** Return the single window_keepsake to its original window_hook. When found or
 * cancelled, keep the night-light rule intact and remember the previous spot. */
export function revealKeepsake(session: StudioSession, rememberSpot: boolean) {
  if (session.status !== 'idle') throw Error('请先结束当前预览')
  editHabitat(session, (spec) => {
    const widget = spec.widgets?.find((w) => w.id === 'home_console' && w.type === 'home-console')
    const config = homeConfig(spec)
    if (!widget || !config?.entities?.keepsakeSpot) return
    const { keepsakeSpot, ...rest } = config.entities
    widget.config = homeSchema.parse({
      ...config,
      entities: {
        ...rest,
        revision: rest.revision + 1,
        ...(rememberSpot && { lastKeepsakeSpot: keepsakeSpot }),
      },
    })
  })
}
