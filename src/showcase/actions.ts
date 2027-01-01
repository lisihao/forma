import { habitatProject, readHabitat } from '../composer/habitat'
import type { Host } from '../habitat/design-dialog'
import { plugins } from '../plugins/runtime'
import { ensureCatalog } from '../plugins/activation'
import recipes from '../../tools/aesthetic/installed'
import motions from '../../tools/motion/installed'
import { wear } from '../../plugins/actor-gnm-real/garment'
import { finishPlan } from '../../plugins/actor-gnm-real/finish'
import { showcaseSchema, type Circle, type Furnishing } from './contracts'
import { motionContext } from '../motion/scope'
import type { Decision } from '../studio-apps/bridge'

export async function commitLookOrSkill(
  host: Host,
  prepare: () => Promise<void>,
  change:
    | { look: unknown }
    | { dress: unknown }
    | { learned: Circle | undefined }
    | { furnishings: Furnishing[] },
  signal: AbortSignal,
) {
  const owner = host.current(),
    rev = owner.revision
  await prepare()
  const previous = host.source()
  if (!previous) throw Error('请先打开可编辑的世界。')
  const ir = structuredClone(previous),
    spec = structuredClone(readHabitat(owner.current).spec)
  if ('dress' in change) {
    if (spec.character.actor !== 'gnm-real') throw Error('请切回写实伴侣。')
    ir.world.character.appearance = spec.character.appearance = wear(
      spec.character.appearance,
      change.dress,
    )
  } else if ('look' in change) {
    if (spec.character.actor !== 'gnm-real') throw Error('请切回写实伴侣。')
    const plan = await finishPlan(spec.character.appearance, change.look)
    if (plan.unchanged) return
    ir.world.character.appearance = spec.character.appearance = plan.appearance
  } else {
    const item = spec.widgets?.find((w) => w.type === 'showcase')
    const obj = ir.objects.find((o) => o.id === item?.id)
    if (!item || obj?.kind !== 'widget') throw Error('找不到当前体验台。')
    const recipe = showcaseSchema.parse(item.config)
    if ('furnishings' in change) {
      if (change.furnishings.length) recipe.furnishings = change.furnishings
      else delete recipe.furnishings
    } else if (change.learned) recipe.learned = change.learned
    else delete recipe.learned
    obj.config = item.config = recipe
  }
  signal.throwIfAborted()
  if (owner !== host.current() || rev !== owner.revision || owner.status !== 'idle')
    throw Error('房间已变更，请再试一次。')
  const approval = owner.preview(owner.begin(), habitatProject(spec))
  host.adopt(owner, approval, { spec, ir }, previous)
}
// Discover declarative packs without fetching their lazy assets.
export const communityPorts = [
  'affordances:motion',
  ...recipes.map((p) => 'affordances:finish-' + p.id),
  ...motions.map((p) => 'affordances:motion-' + p.id),
]
const prefixes = ['circle-', 'dress-', 'finish-', 'motion-']
const order = (id: string) => prefixes.findIndex((prefix) => id.startsWith(prefix))
export const catalogue = () =>
  plugins
    .aiManifest({ widgets: ['showcase'] })
    .filter((g) => order(g.id) >= 0)
    .sort((a, b) => order(a.id) - order(b.id))
export const vfxPort = () => ensureCatalog(['affordances:vfx-nixie'])
export async function selectAction(text: string, look: string, turns: Decision[], signal: AbortSignal) {
  // An exact match needs only its own plugin. Development still gives
  // the full manifest to the local planner, even for an exact title.
  if (!import.meta.env?.DEV || document.getElementById('portable')) {
    const dress = catalogue().find((g) => text.includes(g.title))
    if (dress?.tools[0]) return dress.tools[0].id
  }
  await vfxPort()
  const tools = plugins
    .aiManifest({ widgets: ['showcase'] })
    .flatMap((g) => g.tools)
    .filter(
      (t) =>
        t.id === look ||
        t.id.startsWith('showcase.') ||
        t.id.startsWith('navigation.') ||
        order(t.id) >= 0 ||
        t.id === 'vfx-nixie.draw' ||
        t.id === 'vfx-nixie.cast',
    )
  if (import.meta.env?.DEV && !document.getElementById('portable')) {
    const { canConfigure, settings } = await import('../compute/client')
    if (canConfigure() && (await settings(undefined, signal)).routes.planning === 'apple') {
      const { selectLocal } = await import('../studio-apps/bridge')
      const selected = await selectLocal(
        '从这份已安装工具清单中，选出唯一最符合当前用户意图的工具。只返回它的完整编号。\n' +
          tools.map((t) => t.id + ' — ' + t.description).join('\n'),
        text,
        [{ key: 'tool', guide: '最符合需求的工具名', choices: tools.map((t) => t.id) }],
        turns,
        signal,
      )
      if (turns[0]?.provider !== 'apple') throw Error('本体验只启用本机模型。')
      return selected.tool
    }
  }
  const pack = catalogue().find((g) => text.includes(g.title))
  const commands: [RegExp, string][] = [
    [/忘掉|忘记|移除|卸载|删除/, 'showcase.forget'],
    [/教给|学会|记住|保存/, 'showcase.teach'],
    [/再来|再放|重放|再施|刚才|教你|星潮/, 'showcase.recall'],
    [/晚宴|造型|黑丝|唇妆|玫瑰/, look],
    [/画圈|画个圈|画一个|手绘/, 'vfx-nixie.draw'],
    [/魔法|施法|召唤|法阵/, 'vfx-nixie.cast'],
    [/特写|近一点|拉近/, 'showcase.portrait'],
    [/全景|退后|拉远|回到海边/, 'showcase.wide'],
  ]
  const destination = tools.find(
    (t) =>
      t.id.startsWith('navigation.') &&
      t.slots.some((seat) => {
        const item = motionContext()?.seats.find((s) => s.ref.objectId === seat)
        return item && text.includes(item.title)
      }),
  )
  const id = destination?.id ?? pack?.tools[0]?.id ?? commands.find(([p]) => p.test(text))?.[1]
  if (!tools.some((t) => t.id === id) || !id)
    throw Error('试试「晚宴玫瑰」「画圈施法」或「黄昏特写」。')
  return id
}
