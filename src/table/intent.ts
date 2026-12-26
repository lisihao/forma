import { hasLocalBackend } from '../site-url'
import { z } from 'zod'
import { assetKeys, displayNames, editions, known } from '../catalogue/objects'
import { layout, placement, rules, settingSchema, type Setting, type Side } from '../catalogue/world'
import { ruleSchema, rulesOf, zonesEntry, type RuleSet, type Zone } from '../capabilities/zones'
import type { PlaceSpec, World } from '../places/blueprint'
import { bytes, type Usage } from '../engine/runtime'

export const samples = [
  '左盘改成寄存，按标价的 15% 收费，每件另加 8 元，最多 2 件',
  '右盘的两件铜器相距 32 厘米以内，都打八折',
  '换成装箱台，左盘限重 900 克，右盘限重 2500 克',
  '画室，亚麻布台阶上展示陶壶、罗盘和铜鲸',
  '黄昏的威尼斯码头，在石台上把海螺、木雕象和青花瓶摆成半圆',
  '海边木台，陈列藤篮、木雕象、青花瓶、黄铜瓶和铜鲸',
]
const places: Record<Setting['setting'], RegExp> = {
  coast: /海岸|海滩|海边|岸边|沙滩|海湾/,
  sunset: /落日|日落|威尼斯|夕阳|暮色|码头|黄昏/,
  studio: /画室|室内|画廊|工作室|窗边|艺术馆/,
}
const layouts: Record<Setting['layout'], RegExp> = {
  arc: /拱形|圆弧|半圆|弧|弯曲/,
  line: /一字|一排|直线|横排|排成|一列/,
  steps: /台阶|阶梯|阶式|分层|错落|层叠/,
  islands: /分散|单独|独立|岛|分开/,
}
const finishes: Record<Setting['material'], RegExp> = {
  wood: /木头台|木台|木桌|木板|木质/,
  stone: /石台|石板|石头台|石桌|石材|大理石/,
  linen: /亚麻|麻布|布台/,
}
function choose<T extends string>(s: string, set: Record<T, RegExp>) {
  const list = (Object.keys(set) as T[]).filter((key) => set[key].test(s))
  if (list.length > 1) throw Error('请为这次布置选一种场地、材质或布局')
  return list[0] as T | undefined
}
const names: Record<string, RegExp> = {
  vase: /青花(?:瓷)?(?:瓶)?|瓷花瓶|蓝白花瓶/,
  elephant: /木雕(?:大)?象|木头象|木象|大象/,
  shell: /海螺|螺壳|贝壳/,
  brass: /黄铜(?:花)?瓶|金属瓶|铜花瓶/,
  whale: /铜鲸|鲸鱼|鲸雕|鲸/,
  jug: /陶壶|花壶|水壶|瓷壶/,
  slender: /细颈瓶|细口瓶|长颈瓶/,
  ceramic: /陶瓶|陶罐/,
  bust: /半身像|石膏像|石像|胸像/,
  bowl: /木碗|木盘/,
  compass: /罗盘|指南针/,
  basket: /藤篮|竹篮|篮子/,
}
const title: Record<Setting['setting'], string> = {
  coast: '潮汐旧物店',
  studio: '窗边画室',
  sunset: '落日旧物店',
}
export function sceneHints(prompt: string) {
  const found = assetKeys
    .map((key) => ({ key, at: prompt.search(names[key]) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
  return {
    setting: choose(prompt, places),
    layout: choose(prompt, layouts),
    material: choose(prompt, finishes),
    items: found.map((x) => editions[x.key].name),
  }
}
export const kindOf = (w: World): Setting => {
  const desk = w.room?.stations[1]
  return {
    title: w.title,
    setting: w.sky === 'coast' ? 'coast' : w.sky === 'dusk' ? 'sunset' : 'studio',
    material: desk?.finish === 'stone' ? 'stone' : desk?.finish === 'matte' ? 'linen' : 'wood',
    layout:
      (w.room?.stations.length ?? 0) > 2
        ? new Set(w.room!.stations.slice(1).map((s) => s.at[2])).size > 1
          ? 'islands'
          : 'steps'
        : w.items.every((i) => i.fields?.homeZ === 0)
          ? 'line'
          : 'arc',
    items: w.items.map((i) => i.name),
  }
}
export type Receipt = {
  origin: 'Apple 本机模型' | '本地指令' | '开发者配置' | '模型与本地校验'
  type: 'world' | 'rule'
  ms: number
  usage?: Usage
  observed?: unknown
  changes: string[]
  bytes: number
  requestBytes: number
  failed?: string
}
export type Design =
  | { kind: 'world'; scene: PlaceSpec; heading: string; summary: string; recipe: Setting }
  | { kind: 'rule'; policy: RuleSet; heading: string; summary: string }
function sceneDraft(w: World, prompt: string, out?: unknown): { config: Setting; changes: string[] } {
  const previous = kindOf(w),
    h = sceneHints(prompt),
    changes: string[] = []
  const model = out ? settingSchema.parse(out) : undefined
  if (!h.setting && !h.layout && !h.material && !h.items.length)
    throw Error('暂未识别可用的场地、材质、排列方式或物件。可查看目录。')
  if (/恐龙|城堡|宠物|机器人|沙发|火星|汽车|椅子|大楼|三天|归还日|定时|付款|下单/.test(prompt))
    throw Error('当前目录缺少所需能力，场景保持原样。')
  const explicit = /[只仅]摆|[只仅]放|展出|展[示览]|陈列|摆上|放上|摆成/.test(prompt)
  if (explicit && h.items.length === 0 && /(?:一|两|三|四|五|六|[1-9])(?:个|件|只|座|把)/.test(prompt))
    throw Error('没有识别到目录中的物件名称')
  const keys = h.items.length ? h.items : previous.items
  const result = { ...previous, title: h.setting ? title[h.setting] : previous.title }
  if (model) {
    result.title = model.title
    const normalized = model.items.map((n) => editions[known(n)].name)
    if (normalized.join('|') !== keys.join('|')) changes.push('按原话和现有陈列保留物件及顺序')
    else result.items = normalized
  }
  result.items = keys
  if (/(?:再|另|加|添)(?:放|加|摆|入|上|添)/.test(prompt))
    result.items = Array.from(new Set([...previous.items, ...h.items]))
  function pick<K extends 'material' | 'layout' | 'setting'>(k: K): Setting[K] {
    const constraint = h[k] as Setting[K] | undefined
    const given = model?.[k]
    if (given && constraint && given !== constraint)
      changes.push(
        '按原话将' +
          (placement[k] as Record<string, string>)[given] +
          '改为' +
          (placement[k] as Record<string, string>)[constraint],
      )
    return constraint ?? given ?? previous[k]
  }
  result.material = pick('material')
  result.layout = pick('layout')
  result.setting = pick('setting')
  if (result.items.length > 6) throw Error('本次陈列最多六件物品')
  return { config: settingSchema.parse(result), changes }
}
function digits(prompt: string) {
  return prompt
    .normalize('NFKC')
    .replace(/[一二两三四五六七八九十]+(?=件|个|成|折|元|盘|克|厘米|公分|千克)/g, (word) => {
      const n = (s: string) => (s === '两' ? 2 : '零一二三四五六七八九'.indexOf(s))
      if (word.includes('十')) {
        const [a, b] = word.split('十')
        return String((a ? n(a) : 1) * 10 + (b ? n(b) : 0))
      }
      return String(n(word))
    })
}
const sideOf = (s: string): Side => (/左/.test(s) ? 'left' : 'right')
const numberFrom = (s: string, r: RegExp) => {
  const m = s.match(r)
  return m ? Number(m[1]) : undefined
}
const rawDraft = z.strictObject({
  side: z.enum(['left', 'right']),
  label: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .regex(/^[^\p{Cc}]+$/u),
  percent: z.number().min(0).max(100),
  limit: z.number().int().min(0).max(16),
  extra: z.number().min(0).max(1000000),
})
const failExtras =
  /自动归还|以后|到时|天后|小时|每天|每日|定时|生成二维码|付款|扣款|支付|转账|打款|下单|邮寄|退款|日期|客户|人均|分期|买一送|随机|猜拳|彩票|改变价格|币种|贷款|余额|免单|积分|计时|利润|发货/
function parseOne(text: string) {
  const pct = numberFrom(text, /(\d+(?:\.\d+)?)\s*%/),
    tenths = numberFrom(text, /(\d+(?:\.\d+)?)\s*成/)
  const percent =
    pct ??
    (tenths !== undefined
      ? tenths * 10
      : /原价|买下|购买|全额/.test(text)
        ? 100
        : /免费|不收费/.test(text)
          ? 0
          : undefined)
  const limit = numberFrom(
    text,
    /(?:上限|最多|限(?:制|收|放|借|购)?|不超过|只允许|只能)\s*(?:收|摆|放|借|选|买|装|容纳)?\s*(\d+)\s*(?:件|个)/,
  )
  const extra = numberFrom(text, /(?:另加|加收|另收|再加|外加|另付|加)\s*(\d+(?:\.\d+)?)\s*元/)
  const max = numberFrom(
    text,
    /(?:预算|金额上限|总额上限|总价上限|总价不超过|不超过)\s*(\d+(?:\.\d+)?)\s*元/,
  )
  const mass =
    numberFrom(text, /(?:限重|最多|上限|不超过|限|装)\s*(\d+(?:\.\d+)?)\s*(?:克|g)\b/i) ??
    numberFrom(text, /(\d+(?:\.\d+)?)\s*克/)
  const kg = numberFrom(text, /(\d+(?:\.\d+)?)\s*(?:千克|公斤|kg)/i)
  const target = text
    .match(/(?:改成|变成|改为|设为|叫作|叫做|用作|作为|叫|是)\s*[「“"『]?([\p{L}]{1,12})/u)?.[1]
    ?.replace(/(每件|押金|按标价|最多).*$/, '')
  const label = target || text.match(/寄存|认养|租借|试借|借展|购买|买下|随身|托运|预订|借用|捐赠/)?.[0]
  return {
    side: sideOf(text),
    percent,
    extra,
    limit,
    label,
    max,
    mass: kg !== undefined ? kg * 1000 : mass,
  }
}
const asAmount = (value: number) => Math.round(value * 100)
function arithmetic(percent: number, extra: number) {
  const rate = percent === 100 ? 'price' : percent === 0 ? '0' : 'price*' + percent + '/100'
  return rate + (extra ? '+' + asAmount(extra) : '')
}
export function describeZone(region: Zone, spec: RuleSet) {
  const suffix = region.limit
    ? '限 ' + region.limit + ' 件'
    : region.budget !== undefined
      ? '上限 ' + (spec.unit === 'cent' ? region.budget / 100 + ' 元' : region.budget + ' 克')
      : ''
  if (spec.unit === 'gram') return suffix || '按克称重'
  const a = region.value.match(/^price\*(\d+(?:\.\d+)?)\/100(?:\+(\d+))?$/)
  const rate = a
    ? a[1] + '%' + (a[2] ? ' + ¥' + Number(a[2]) / 100 : '')
    : region.value === 'price'
      ? '原价'
      : region.value === '0'
        ? '免费'
        : region.value.includes('near')
          ? '近邻优惠'
          : '按公式计算'
  return [rate, suffix].filter(Boolean).join('，')
}
const nameSide = (k: string) => (k === 'left' ? '左盘' : '右盘')
export function programFromText(input: string, base: RuleSet, model?: unknown) {
  const s = digits(input).replaceAll(/\s+/g, '')
  if (failExtras.test(s)) throw Error('缺少时间、用户或交易能力，现有规则保持不变')
  if (!/左|右|装箱|称重|行李|购物|买卖/.test(s)) throw Error('说明要给左盘还是右盘增加功能')
  const load = /装箱|打包台|行李|称重|[克]|[0-9]kg/i.test(s)
  const isShop = /购物|买卖|恢复原价|重置规则/.test(s)
  const p = structuredClone(
    load && base.unit !== 'gram' ? rules('gram') : isShop ? rules('cent') : base,
  )
  const chunks = s
    .split(/(?=左盘|右盘|左边|右边|左侧|右侧|左托盘|右托盘)/)
    .filter((t) => /^([左右])/.test(t))
  if (load && p.unit === 'gram' && /(%|收取|标价|押金|元|打\d+折)/.test(s))
    throw Error('称重规则不能包含金额')
  if (!chunks.length && !load && !isShop) throw Error('请说明具体要调整的托盘')
  if (!chunks.length && load && /\d/.test(s)) throw Error('请给带数字的上限指定左盘或右盘')
  const changes: string[] = [],
    detail: string[] = []
  const m = model ? rawDraft.parse(model) : undefined
  if (m && chunks.length !== 1) throw Error('组合规则应使用本地指令逐项核对')
  const sides = new Set<string>()
  for (const c of chunks) {
    const x = parseOne(c),
      zone = p.zones.find((r) => r.key === x.side)!
    if (!zone || sides.has(x.side)) throw Error('请把同一个盘的要求写在一起')
    sides.add(x.side)
    const radius = numberFrom(c, /(\d+(?:\.\d+)?)\s*(?:厘米|公分|cm)/i)
    const off = numberFrom(c, /(\d+(?:\.\d+)?)折/)
    const raw = c.match(/公式(?:为|=|:)?([A-Za-z0-9_.=><!+\-*/(), ]+)/)?.[1]?.replace(/,$/, '')
    const matched =
      raw ||
      /不限件|取消件数上限/.test(c) ||
      x.percent !== undefined ||
      x.extra !== undefined ||
      x.limit !== undefined ||
      x.max !== undefined ||
      x.mass !== undefined ||
      off !== undefined ||
      x.label
    if (!matched) throw Error('没有识别出有效的计量、比例或上限')
    if (
      (p.unit === 'gram' && [x.percent, x.extra, x.max, off].some((n) => n !== undefined)) ||
      (p.unit === 'cent' && x.mass !== undefined)
    )
      throw Error('金额与重量不能混用')
    if (x.percent !== undefined && (x.percent > 100 || x.percent < 0))
      throw Error('比例须在 0% 到 100% 之间')
    if ((x.limit !== undefined && (x.limit === 0 || x.limit > 16)) || (/[-−]\d/.test(c) && !raw))
      throw Error('请检查上限和比例')
    if (m) {
      if (
        m.side !== x.side ||
        m.percent !== (x.percent ?? 100) ||
        m.extra !== (x.extra ?? 0) ||
        m.limit !== (x.limit ?? 0)
      )
        throw Error('模型给出的区域或数字和原话不一致，未应用。可以用本地指令重试。')
      if (!c.includes(m.label)) throw Error('模型给出的动作名称无法在原话中核对')
      zone.label = m.label
    } else if (x.label) zone.label = x.label
    if (x.limit !== undefined) zone.limit = m?.limit ?? x.limit
    if (x.max !== undefined) zone.budget = asAmount(x.max)
    if (x.mass !== undefined) zone.budget = x.mass
    if (raw) zone.value = raw
    else if (off !== undefined) {
      if (off <= 0 || off > 10) throw Error('折扣需要在一折到十折以内')
      const near = radius !== undefined || /靠近|挨着|放一起|一起|相邻|相距|距离/.test(c)
      const same = /同类|同组|同材质/.test(c)
      const query = 'near' + (x.side === 'left' ? 'Left' : 'Right')
      const tag = /铜器|金属|铜制/.test(c)
        ? 'metal'
        : /木器|木质/.test(c)
          ? 'wood'
          : /陶瓷|瓷器/.test(c)
            ? 'ceramic'
            : undefined
      if (near || tag) {
        const within = (radius ?? 30) / 100
        p.facts = { ...p.facts, [query]: { kind: 'near', within, ...(tag ? { tag } : {}) } }
        zone.value = 'price*(100-' + Math.round(100 - off * 10) + '*(' + query + '>0))/100'
        const group =
          tag === 'metal'
            ? '金属物件'
            : tag === 'wood'
              ? '木器'
              : tag === 'ceramic'
                ? '陶瓷'
                : '同类物件'
        detail.push(
          nameSide(x.side) +
            '内的' +
            group +
            '相距不超过 ' +
            Math.round(within * 100) +
            ' 厘米，各打 ' +
            off +
            ' 折',
        )
      } else if (same || /满\d+件/.test(c)) {
        const cond = same ? 'matching>0' : 'size>=' + (numberFrom(c, /满(\d+)件/) ?? 2)
        zone.value = 'price*(100-' + Math.round(100 - off * 10) + '*(' + cond + '))/100'
        detail.push(nameSide(x.side) + (same ? '同类同盘' : '达到件数') + '打 ' + off + ' 折')
      } else zone.value = arithmetic(off * 10, 0)
    } else if (x.percent !== undefined || x.extra !== undefined) {
      zone.value = arithmetic(m?.percent ?? x.percent ?? 100, m?.extra ?? x.extra ?? 0)
    }
    if (/不限件|取消件数上限/.test(c)) delete zone.limit
    if (/押金/.test(c) && !zone.label.includes('押金'))
      zone.label = (zone.label === '买下' ? '借用' : zone.label) + '押金'
    changes.push(nameSide(x.side) + ' · ' + zone.label + '，' + describeZone(zone, p))
  }
  const policy = ruleSchema.parse(p)
  return {
    policy,
    summary:
      [...changes, ...detail].join('。') ||
      (policy.unit === 'gram' ? '按克合计，超过限重时退回。' : '恢复借展和购买。'),
  }
}
const receiptFields = z.object({
  usage: z
    .object({
      input: z.number().int().nonnegative(),
      output: z.number().int().nonnegative(),
      cached: z.number().int().nonnegative(),
    })
    .optional(),
  error: z.string().optional(),
  world: z.unknown().optional(),
  draft: z.unknown().optional(),
})
export async function requestModel(mode: 'rule' | 'world', prompt: string, signal: AbortSignal) {
  if (!hasLocalBackend()) throw Error('本机服务不可用')
  const r = await fetch('/api/forma/plan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode, prompt, items: displayNames }),
    signal,
  })
  const raw = receiptFields.parse(await r.json())
  if (!r.ok && !raw.error) throw Error('本地生成接口不可用')
  return raw
}
export function compileIntent(
  w: World,
  text: string,
  mode: 'world' | 'rule',
  response?: Awaited<ReturnType<typeof requestModel>>,
) {
  if (response?.error) throw Error(response.error)
  if (response && (mode === 'rule' ? !response.draft : !response.world))
    throw Error('本机模型未返回可核对的草案')
  const changes: string[] = []
  let plan: Design
  if (mode === 'world') {
    const scene = sceneDraft(w, text, response?.world)
    changes.push(...scene.changes)
    const config = scene.config
    plan = {
      kind: 'world',
      scene: layout(config, rulesOf(w)),
      heading: config.title,
      recipe: config,
      summary: [
        placement.setting[config.setting],
        placement.material[config.material],
        placement.layout[config.layout],
        config.items.join('、'),
      ].join('，'),
    }
  } else {
    const { policy, summary } = programFromText(text, rulesOf(w), response?.draft)
    plan = {
      kind: 'rule',
      policy,
      summary,
      heading: policy.unit === 'gram' ? '按重量装箱' : '更新托盘规则',
    }
  }
  return { plan, changes }
}
export function modeFor(text: string): 'rule' | 'world' {
  return /(左盘|右盘|左边|右边|左侧|右侧|托盘|限重|计价|装箱|行李|购物|打包台|称重|折扣|押金|公式|打[一二三四五六七八九0-9]+折)/.test(
    text,
  )
    ? 'rule'
    : 'world'
}
export function shouldInfer(text: string, mode: 'rule' | 'world') {
  return (
    mode === 'world' ||
    (!/折|公式|预算|装箱|称重|限重|厘米|同类|克/.test(text) &&
      /%|％/.test(text) &&
      !(/左/.test(text) && /右/.test(text)) &&
      /改成|改为|叫做|设为/.test(text))
  )
}
export function bytesFor(d: Design) {
  return bytes(d.kind === 'world' ? d.recipe : zonesEntry(d.policy))
}
