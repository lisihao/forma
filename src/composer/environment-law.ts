import { z } from 'zod'
import { compileExpression } from '../engine/expression'
import {
  assertEnvironmentBindings,
  evaluateEnvironment,
  type EnvironmentBinding,
  type EnvironmentFacts,
} from '../spatial/environment'

const slotSchema = z
  .object({
    metric: z.enum(['surplus', 'spent', 'pending']),
    op: z.enum(['>', '>=', '<', '<=']),
    threshold: z.number().finite().min(0).max(1_000_000_000),
    weather: z.enum(['sunny', 'rain', 'keep']),
    fruitDelta: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
    fog: z.boolean(),
    blockNewTasks: z.boolean(),
  })
  .strict()
  .refine((x) => x.metric !== 'pending' || Number.isSafeInteger(x.threshold), '任务数量必须是整数')
type Slot = z.infer<typeof slotSchema>

// A deliberately closed grammar: every character must belong to the condition or an action.
export function parseEnvironmentPrompt(prompt: string): Slot {
  if (typeof prompt !== 'string' || prompt.length > 500) throw Error('环境规则文本无效')
  const text = prompt
    .trim()
    .replace(/\s+/g, '')
    .replace(/[。.!！]$/, '')
  const condition =
    /^(?:当)?(月结余|结余|月支出|支出|未完成任务|待办任务|待办)(超过|大于等于|不少于|至少|大于|高于|小于等于|不超过|至多|小于|低于)(\d+(?:\.\d+)?)(元|本|项|个)?(?:时|的时候)[，,：:]?/.exec(
      text,
    )
  if (!condition) throw Error('无法识别完整的环境条件')
  const metric = /结余/.test(condition[1]) ? 'surplus' : /支出/.test(condition[1]) ? 'spent' : 'pending'
  const unit = condition[4]
  if (unit && (metric === 'pending' ? unit === '元' : unit !== '元')) throw Error('条件单位不匹配')
  const op = (
    {
      超过: '>',
      大于: '>',
      高于: '>',
      大于等于: '>=',
      不少于: '>=',
      至少: '>=',
      小于: '<',
      低于: '<',
      小于等于: '<=',
      不超过: '<=',
      至多: '<=',
    } as const
  )[condition[2] as '超过']
  const result: Slot = {
    metric,
    op,
    threshold: Number(condition[3]),
    weather: 'keep',
    fruitDelta: 0,
    fog: false,
    blockNewTasks: false,
  }
  let rest = text.slice(condition[0].length)
  const actions: [RegExp, (m: RegExpExecArray) => void][] = [
    [
      /^(?:窗外|天空|天气)?(?:雨停天晴|放晴|天晴|晴天)/,
      () => {
        if (result.weather !== 'keep') throw Error('重复天气动作')
        result.weather = 'sunny'
      },
    ],
    [
      /^(?:窗外|天空|天气)?(?:下雨|变雨|下起雨)/,
      () => {
        if (result.weather !== 'keep') throw Error('重复天气动作')
        result.weather = 'rain'
      },
    ],
    [
      /^(?:院里|院子里|庭院里)?(?:柿子树|树)(?:多结|多长|增加)(一|二|两|三|1|2|3)(?:颗|个)(?:果子|果实|柿子)/,
      (m) => {
        if (result.fruitDelta) throw Error('重复果实动作')
        result.fruitDelta = ({ 一: 1, 二: 2, 两: 2, 三: 3, '1': 1, '2': 2, '3': 3 } as const)[
          m[1] as '一'
        ]
      },
    ],
    [
      /^(?:桌面|桌上)(?:起雾|升起雾气)/,
      () => {
        if (result.fog) throw Error('重复起雾动作')
        result.fog = true
      },
    ],
    [
      /^禁止新增(?:任务|待办)?/,
      () => {
        if (result.blockNewTasks) throw Error('重复禁止动作')
        result.blockNewTasks = true
      },
    ],
  ]
  let count = 0
  while (rest) {
    const found = actions.map(([re, apply]) => ({ match: re.exec(rest), apply })).find((x) => x.match)
    if (!found?.match) throw Error('无法识别完整的环境动作')
    found.apply(found.match)
    count++
    rest = rest.slice(found.match[0].length)
    if (rest) {
      const next = rest.replace(/^(?:[，,、；;]|并且|并|同时|和)+/, '')
      if (!next) throw Error('环境动作不完整')
      rest = next
    }
  }
  if (!count) throw Error('环境规则缺少动作')
  return slotSchema.parse(result)
}

// The model supplies the slot. Independently require explicit, unambiguous evidence
// for each field, and reject words outside the supported environment vocabulary.
function verifyModelEvidence(prompt: string, model: Slot) {
  if (typeof prompt !== 'string' || prompt.length > 500) throw Error('环境规则文本无效')
  const source = prompt.trim().replace(/\s+/g, '')
  const boundary = /的时候|时/.exec(source)
  if (!boundary) throw Error('需要明确的条件边界')
  let conditionText = source.slice(0, boundary.index)
  let text = source.slice(boundary.index! + boundary[0].length)
  const takeOne = (pattern: RegExp, label: string) => {
    const matches = [...conditionText.matchAll(pattern)]
    if (matches.length !== 1) throw Error(`需要明确且唯一的${label}`)
    const match = matches[0]
    conditionText =
      conditionText.slice(0, match.index) + conditionText.slice(match.index! + match[0].length)
    return match
  }
  const metricMatch = takeOne(/(?:每月|本月|月度|月)?(?:结余|支出)|未完成任务|待办任务|待办/g, '指标')
  const metric = /结余/.test(metricMatch[0])
    ? 'surplus'
    : /支出/.test(metricMatch[0])
      ? 'spent'
      : 'pending'
  const direction = takeOne(
    /(大于等于|小于等于|不少于|不超过|超过|至少|至多|大于|高于|小于|低于)(?:达到)?(\d+(?:\.\d+)?)(元|本|项|个)?/g,
    '比较方向和阈值',
  )
  const ops: Record<string, Slot['op']> = {
    大于等于: '>=',
    不少于: '>=',
    至少: '>=',
    小于等于: '<=',
    不超过: '<=',
    至多: '<=',
    超过: '>',
    大于: '>',
    高于: '>',
    小于: '<',
    低于: '<',
  }
  if (direction.index! < metricMatch.index!) throw Error('条件指标与阈值顺序不明确')
  const conditionRemainder = conditionText.replace(
    /我希望|我想|希望|当|如果|一旦|达到|了|的|请|，|,|：|:/g,
    '',
  )
  if (conditionRemainder) throw Error('原文条件包含未支持或无法核对的内容')
  const unit = direction[3]
  if (unit && (metric === 'pending' ? unit === '元' : unit !== '元')) throw Error('条件单位不匹配')
  if (
    model.metric !== metric ||
    model.op !== ops[direction[1]] ||
    model.threshold !== Number(direction[2])
  )
    throw Error('模型条件与原文不一致')

  const consume = (pattern: RegExp) => {
    const matches = [...text.matchAll(pattern)]
    text = text.replace(pattern, '')
    return matches
  }
  const sunny = consume(/雨停天晴|(?:变得|变成|转为|转成)?(?:晴朗|天晴|放晴|晴天)/g)
  const rainy = consume(/(?:变得|变成|转为|转成)?(?:下起雨|下雨|阴雨)/g)
  const fruit = consume(/(?:多结|多长|增加)(一|二|两|三|1|2|3)(?:颗|个)(?:果子|果实|柿子)/g)
  const fog = consume(/起雾|升起雾气|出现雾气/g)
  const block = consume(/禁止新增(?:任务|待办)?/g)
  if (
    sunny.length > 1 ||
    rainy.length > 1 ||
    (sunny.length && rainy.length) ||
    fruit.length > 1 ||
    fog.length > 1 ||
    block.length > 1
  )
    throw Error('环境动作存在歧义')
  const delta = fruit.length
    ? ({ 一: 1, 二: 2, 两: 2, 三: 3, '1': 1, '2': 2, '3': 3 } as Record<string, number>)[fruit[0][1]]
    : 0
  if (
    model.weather !== (sunny.length ? 'sunny' : rainy.length ? 'rain' : 'keep') ||
    model.fruitDelta !== delta ||
    model.fog !== !!fog.length ||
    model.blockNewTasks !== !!block.length
  )
    throw Error('模型动作与原文不一致')
  if (!sunny.length && !rainy.length && !fruit.length && !fog.length && !block.length)
    throw Error('环境规则缺少动作')
  // Only harmless grammatical words and the explicitly supported scene nouns remain.
  text = text.replace(
    /我希望|我想|希望|请|让|就|则|把|变得|起来|窗外|天空|天气|院里|院子里|庭院里|柿子树|树上|树|桌面|桌上|并且|同时|以及|还有|并|和|的|了|给|，|,|。|！|!|：|:|、|；|;/g,
    '',
  )
  if (text) throw Error('原文包含未支持或无法核对的内容')
}

export function draftEnvironmentRule(prompt: string, raw?: unknown) {
  let slot: Slot
  if (raw === undefined) {
    slot = parseEnvironmentPrompt(prompt)
  } else {
    slot = slotSchema.parse(raw)
    let offline: Slot | undefined
    try {
      offline = parseEnvironmentPrompt(prompt)
    } catch {
      /* More natural wording is checked independently below. */
    }
    if (offline) {
      for (const key of Object.keys(offline) as (keyof Slot)[])
        if (slot[key] !== offline[key]) throw Error(`模型结果与规则不一致: ${key}`)
    } else {
      verifyModelEvidence(prompt, slot)
    }
  }
  const when = `${slot.metric} ${slot.op} ${slot.threshold}`
  const bindings: EnvironmentBinding[] = []
  const add = (target: EnvironmentBinding['target'], value: string, title: string) =>
    bindings.push({
      id: `law-${target}`,
      title,
      when,
      target,
      value,
      ...(target === 'fruitCount' ? { operation: 'add' as const } : {}),
    })
  if (slot.weather !== 'keep') add('weather', slot.weather === 'sunny' ? '1' : '0', '天气')
  if (slot.fruitDelta) add('fruitCount', String(slot.fruitDelta), '果实')
  if (slot.fog) add('deskFog', '1', '桌面雾气')
  if (slot.blockNewTasks) add('blockNewTasks', '1', '禁止新增任务')
  assertEnvironmentBindings(bindings)
  const compare = (n: number) =>
    slot.op === '>'
      ? n > slot.threshold
      : slot.op === '>='
        ? n >= slot.threshold
        : slot.op === '<'
          ? n < slot.threshold
          : n <= slot.threshold
  const step = slot.metric === 'pending' ? 1 : Math.max(1, Math.abs(slot.threshold) * 0.1)
  const checks = [slot.threshold - step, slot.threshold, slot.threshold + step].map((n) => {
    const facts: EnvironmentFacts = {
      spent: 0,
      budget: 0,
      income: 0,
      surplus: 0,
      pending: 0,
      completed: 0,
      totalTasks: 0,
      over: 0,
      [slot.metric]: n,
    }
    const expected = compare(n)
    const observed = compileExpression(when).evaluate(facts) === 1
    if (observed !== expected) throw Error('规则条件与独立比较不一致')
    const frame = evaluateEnvironment(bindings, facts)
    // All generated effects must agree with the independent comparator, including unchanged branches.
    const effectsMatch = bindings.every((b) => frame[b.target] === (expected ? Number(b.value) : 0))
    if (!effectsMatch) throw Error('规则算例与预期不一致')
    return { facts, expected, observed }
  })
  const tool = { title: '环境规则', when, effects: bindings.map((b) => b.target) }
  return { slot, bindings, checks, tool }
}
