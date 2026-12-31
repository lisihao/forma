import {
  queryWorld,
  type AffordanceRegistry,
  type QueryFilter,
  type WorldSnapshot,
} from '../world-query'
import { computeDefinition } from '../world-capabilities/registry'

const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
const ascii = /[a-z0-9_]/
function occurrence(text: string, word: string, from = 0) {
  // Packages can supply empty discovery strings. They must never stall scanning.
  if (!word) return -1
  for (let n = text.indexOf(word, from); n !== -1; n = text.indexOf(word, n + word.length)) {
    if (ascii.test(word[0]) && ascii.test(text[n - 1] ?? '')) continue
    if (ascii.test(word.at(-1)!) && ascii.test(text[n + word.length] ?? '')) continue
    return n
  }
  return -1
}

type Mention = { word: string; at: number; ids: string[] }
/** Resolve one parameterized action and optional minimum using the same
 * mention dictionary and verb index as room intents. The selected object
 * supplies an implicit subject only when no explicit owner was named. */
export function componentRequest(
  request: string,
  registry: AffordanceRegistry,
  selected: string,
  offers: {
    owner: string
    target: string
    action: string
    constraint: { aliases: string[]; minimum: number }
  }[],
) {
  const text = normalize(request)
  const world = registry.snapshot()
  const ids = mentions(world, text).flatMap((hit) => hit.ids)
  const owners = offers.filter((o) => ids.includes(o.owner) || ids.includes(o.target))
  const explicit = owners.filter((o) => ids.includes(o.owner))
  const candidates = explicit.length
    ? explicit
    : owners.length === 1
      ? owners
      : offers.filter((o) => o.owner === selected)
  const valid = candidates.filter((o) => {
    const d = registry.get(o.action)
    return (
      d && [d.id, d.title, ...(d.verbs ?? [])].some((word) => occurrence(text, normalize(word)) !== -1)
    )
  })
  if (valid.length !== 1)
    throw Error(valid.length ? '请指定一个物件和一个动作。' : '未匹配到这个物件的已登记动作。')
  const offer = valid[0]
  const percentages = [...text.matchAll(/([+-]?\d+(?:\.\d+)?)\s*%/g)]
  const minimum = percentages.length ? Number(percentages[0][1]) : offer.constraint.minimum
  const hasConstraint = offer.constraint.aliases.some((word) => text.includes(normalize(word)))
  // A preservation clause can be negative. Do not drop a negative command
  // directed at the action itself.
  const clauses = text.split(/[,。;!?]/)
  const negated = clauses.some(
    (part) =>
      negative.test(part) &&
      !(
        hasConstraint &&
        /不要(挡住|遮挡|损失|影响|挡着|挡)/.test(part) &&
        offer.constraint.aliases.some((word) => part.includes(normalize(word)))
      ),
  )
  if (
    negated ||
    /最多|至多|不超过|(?<!不)少于/.test(text) ||
    (percentages.length && !hasConstraint) ||
    percentages.length > 1 ||
    minimum < 0 ||
    minimum > 100 ||
    !Number.isInteger(minimum)
  )
    throw Error('请说明要执行的操作，只设置一个 0 到 100% 的保留下限。')
  const focus: Focus = {
    ids: [offer.target],
    verbs: [offer.action],
    scopes: [offer.owner, offer.target],
    attach: false,
    query: false,
    taskIntent: true,
  }
  return { focus, minimum, offer }
}
/** Longest non-overlapping names win. Preserve all IDs sharing a name or tag. */
function mentions(world: WorldSnapshot, text: string) {
  const dictionary = new Map<string, string[]>()
  for (const e of world.entities) {
    const names = [
      e.id,
      e.kind,
      ...Object.values(e.labels),
      ...e.aliases.zh,
      ...e.aliases.en,
      ...e.tags,
    ]
    for (const word of new Set(names.map(normalize))) {
      const ids = dictionary.get(word) ?? []
      ids.push(e.id)
      dictionary.set(word, ids)
    }
  }
  const hits: Mention[] = []
  let cursor = 0
  while (cursor < text.length) {
    let first: Mention | undefined
    for (const [word, ids] of dictionary) {
      const at = occurrence(text, word, cursor)
      if (at === -1) continue
      if (!first || at < first.at || (at === first.at && word.length > first.word.length))
        first = { word, at, ids }
    }
    if (!first) break
    hits.push(first)
    cursor = first.at + first.word.length
  }
  return hits
}

const unique = (a: string[]) => [...new Set(a)]
const negative =
  /不要|请别|别再|别(?:把|给|用|动|让|开|关|搬|移|拿|放|走|做|翻)|不(?:要|许|想|能|用|必|可|需|准|再|开|关|移动)|取消|禁止|\b(?:not|never|don['’]t|cancel|avoid)\b/u
const binding =
  /当作?|设成|变成|作为|充当|用作|做成|设置为|赋予|添加能力|加上|绑定|挂载|挂上|装上|配上|让.+能|(?:加|装|配).+(?:能力|功能|用途)|\b(?:attach|bind|assign|as|equip|make|into)\b/u
const powerOn = /打开|开启|开灯|点亮|亮灯|亮起来|启动|播放|\b(?:switch on|turn on|on$|start|play)\b/u
const powerOff =
  /关闭|关掉|关上|关灯|熄灭|熄灯|熄掉|停下|停止|暂停|\b(?:switch off|turn off|off$|stop|pause)\b/u
const near = /附近|旁边|旁的|边上的|身边|\b(?:near|beside|next to)\b/u
const on = /上(?:面|边|方)?的?|放在|位于|\b(?:on|atop|from)\b/u
const pronoun = /它|这个|刚才|那件|\b(?:it|this|that)\b/u

/** Extract an unbound noun for the local inventory. No raw instruction goes to a search provider. */
function noun(text: string, surfaces: Mention[]) {
  for (const m of surfaces) text = text.replace(m.word + '上', ' ').replace(m.word, ' ')
  return text
    .replace(
      /请|能否|可以|能不能|帮我|麻烦|给我|我?想要?|我需要|来一|一下|从|本地(?:缓存|库)?|公共库|个人库|缓存里?|资产库|库里|找找|找|查看|看看|搜索|查查|查|定位|有没有|有无|增加|添加|新增|加上?|安装|装入|装配|摆放|放置|放到|放在|摆上|放|摆|拿来|取来|移到|搬到|新建|造一?|创建|做一|一个|一件|一台|一只|一把|一盏|一张|一枚|一幅|桌面上?|桌上|在|上面|的|把|个|吗|吧|呢|呀|[“”"'!?。！？，、]/gu,
      ' ',
    )
    .replace(
      /\b(?:please|find|look for|where is|show me|add|fetch|install|put|place|assemble|bring|create|a|an|the|on|at|to|my|new|one)\b/gu,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

const physicalCheck =
  /(?:状态|位置|在哪|哪儿|信息|样子|外观|开着|合着|关着|亮着|熄着|空杯|装满|满着|放着|摆着|有什么|能做什么|能干什么)/u
const processingVerb = /(?:算一下|算出|计算|统计|汇总|分析|估算|规划|排程|对比)/u
const instrumentalPrefix = /(?:用|拿|借助|通过|靠|让|使用)[^，。,!?？]{0,12}$/u
const toolPredicate =
  /^\s*(?:帮我|帮|给我|去|来|把)?\s*(?:查|看|找|算|计算|统计|分析|汇总|总结|记录|规划|估算|对比|排查|排程|处理|筛|筛选|列|列出|核对|检查|告诉|判断)/u
const standaloneInstrument =
  /(?:用|拿|借助|通过|靠|让|使用)[^，。,!?？]{1,12}(?:帮我|帮|给我|去|来|把)?(?:查|看|找|算|计算|统计|分析|汇总|总结|记录|规划|估算|对比|排查|排程|处理|筛|筛选|列|列出|核对|检查|告诉|判断)/u
const englishInstrument =
  /\b(?:use|using|with)\b.{1,32}\b(?:to\s+)?(?:check|look|find|list|show|calculate|compute|count|analyze|compare|summarize|filter|track|plan)\b/u

/** Distinguish structural tool/processing requests (which enter capability dev when missing)
 *  from pure physical inspections such as "看看桌上的杯子", "查看书本", or "看看这本书开着吗". */
export function isTaskIntent(text: string, objects?: readonly { word: string; at: number }[]): boolean {
  if (physicalCheck.test(text) && !processingVerb.test(text)) return false
  if (processingVerb.test(text) || englishInstrument.test(text)) return true
  if (objects?.length) {
    return objects.some(
      (hit) =>
        instrumentalPrefix.test(text.slice(0, hit.at)) &&
        toolPredicate.test(text.slice(hit.at + hit.word.length)),
    )
  }
  return standaloneInstrument.test(text)
}

export type Focus = {
  ids: string[]
  verbs: string[]
  scopes: string[]
  qualifier?: QueryFilter
  destination?: string
  term?: string
  attach: boolean
  desired?: boolean
  query: boolean
  taskIntent: boolean
  missingDestination?: boolean
}

/** Shared retrieval hints only. The provider still proposes its own structured steps. */
export function analyze(request: string, registry: AffordanceRegistry): Focus[] {
  const world = registry.snapshot()
  const byId = (id: string) => world.entities.find((e) => e.id === id)!
  const definitions = registry.list()
  const normalized = normalize(request).replace(/能不能|可不可以/gu, '')
  if (negative.test(normalized)) throw Error('指令中包含否定或取消，请只描述希望执行的操作')
  const parts = normalized
    .split(
      /[,;。!！?？]|然后|接着|随后|之后|后(?!面|边|方|天|退|来)|再(?!次)|并且|并(?=用|把|将|让|翻|关|打)|\b(?:and then|and|then|after that)\b/u,
    )
    .map((s) => s.trim())
    .filter(Boolean)
  if (parts.length > 12) throw Error('一次最多规划 12 个步骤')
  let last: string[] = []
  return parts.map((text) => {
    const explicit = text.match(/asset:\/\/[a-z][a-z0-9-]*\/[a-z0-9_-]+@[1-9]\d*/u)?.[0]
    const hits = explicit ? [] : mentions(world, text)
    // A location tag can describe a cluster (e.g. a shelf, a hook and a plant).
    // With a separate object noun it qualifies that noun instead of competing with it.
    const region = hits.find((h) => h.ids.length > 1 && h.ids.some((id) => byId(id).kind === 'surface'))
    const zone = region && hits.length > 1 ? region : undefined
    const surfaces = hits.flatMap((h) => {
      const ids = h.ids.filter((id) => byId(id).kind === 'surface')
      return ids.length && (h === zone || ids.length === h.ids.length) ? [{ ...h, ids }] : []
    })
    const objects = hits.filter((h) => !surfaces.some((s) => s.at === h.at))
    // Keep the package vocabulary separate from the synchronous registry's
    // shorter verb limit. A longer declared phrase owns any shorter hit it
    // contains, including common native actions such as "打开".
    const matches: { id: string; at: number; end: number }[] = []
    const vocabulary = new Map<string, string[]>()
    for (const d of definitions) {
      const compute = computeDefinition(d)
      const words = [
        ...new Set(
          [d.id, d.title, ...(d.verbs ?? []), ...(compute ? [compute.title.en, ...compute.verbs] : [])]
            .map(normalize)
            .filter(Boolean),
        ),
      ]
      vocabulary.set(d.id, words)
      for (const word of words) {
        for (let at = occurrence(text, word); at !== -1; at = occurrence(text, word, at + word.length))
          matches.push({ id: d.id, at, end: at + word.length })
      }
    }
    const verbs = unique(
      matches
        .filter(
          (match) =>
            !matches.some(
              (other) =>
                other.id !== match.id &&
                other.at <= match.at &&
                other.end >= match.end &&
                other.end - other.at > match.end - match.at,
            ),
        )
        .map((match) => match.id),
    )
    const desired = powerOff.test(text) ? false : powerOn.test(text) ? true : undefined
    const describes = verbs.includes('inspect') && /放在|放着|摆在|摆放|搁在/u.test(text)
    if ((describes || /播放|摆设/u.test(text)) && verbs.includes('move_to_surface'))
      verbs.splice(verbs.indexOf('move_to_surface'), 1)
    const ability = definitions.find((d) =>
      (vocabulary.get(d.id) ?? []).some((word) =>
        ['可以', '能够', '能', '可', 'can '].some((prefix) => text.includes(prefix + word)),
      ),
    )
    const moving =
      verbs.includes('move_to_surface') && !(ability && verbs.includes('inspect') && !surfaces.length)
    const dest = moving ? surfaces.at(-1) : undefined
    const attach = binding.test(text)
    let ids = unique(objects.flatMap((h) => h.ids))
    if (ability && !ids.length) {
      ids = queryWorld(world, { capability: ability.id, limit: 32 }).map((e) => e.id)
      if (!moving && verbs.includes('inspect')) verbs.splice(verbs.indexOf(ability.id), 1)
    }
    if (region && !zone) {
      const neighbors = world.entities.filter((e) =>
        e.relations.some((r) => r.kind === 'on' && region.ids.includes(r.targetId)),
      )
      ids = unique([...ids, ...neighbors.map((e) => e.id)])
    }
    const scopes = unique([...surfaces, ...objects].flatMap((h) => h.ids))
    const nearby = near.exec(text)
    const anchor = nearby
      ? /^[a-z]/.test(nearby[0])
        ? hits.find((h) => h.at > nearby.index)
        : hits.filter((h) => h.at < nearby.index).at(-1)
      : surfaces[0]
    let qualifier: QueryFilter | undefined
    if (anchor?.ids.length === 1 && (!moving || surfaces.length > 1)) {
      const id = anchor.ids[0]
      if (nearby) {
        const radius = Number(text.match(/(\d+(?:\.\d+)?)\s*(?:米|m\b)/u)?.[1] ?? 0.75)
        qualifier = { near: { id, radius } }
      } else if (
        (zone || on.test(text)) &&
        (ids.length || /什么|物件|东西|物品|what|objects/u.test(text))
      ) {
        qualifier = { relation: { kind: 'on', targetId: id } }
      }
      if (qualifier) {
        ids = ids.filter((candidate) => candidate !== id)
        if (!ids.length) ids = queryWorld(world, { ...qualifier, limit: 32 }).map((e) => e.id)
      }
    }
    const usePrevious =
      !ids.length &&
      !qualifier &&
      last.length &&
      !explicit &&
      (pronoun.test(text) ||
        (!surfaces.length && verbs.some((id) => !['inspect', 'move_to_surface'].includes(id))))
    if (usePrevious) ids = last
    // An instrument and its controlled endpoint are distinct references.
    for (const d of definitions) {
      if (!d.controls || !ids.includes(d.controls)) continue
      const instruments = ids.filter((id) => id !== d.controls)
      if (!instruments.length && last.length && pronoun.test(text)) instruments.push(...last)
      if (
        instruments.length &&
        (attach || desired !== undefined || verbs.includes(d.id) || /用|通过|借助|\bwith\b/u.test(text))
      ) {
        ids = instruments
        verbs.unshift(d.id)
      }
    }
    if (!ids.length && !moving && !qualifier) ids = unique(surfaces.flatMap((h) => h.ids))
    if (!ids.length && !qualifier && !moving && verbs.length) {
      const actionable = verbs.filter((v) => !['inspect', 'approach'].includes(v))
      ids = world.entities
        .filter((e) => actionable.some((v) => e.capabilities.includes(v)))
        .map((e) => e.id)
    }
    let term: string | undefined
    if (!ids.length && !qualifier) {
      term = explicit ?? noun(text, surfaces)
      if (term) {
        // A version suffix in an installed asset title must not cause a second assembly.
        ids = explicit
          ? world.entities.filter((e) => e.instanceOf === explicit).map((e) => e.id)
          : queryWorld(world, { text: term, limit: 32 }).map((e) => e.id)
        if (ids.length) {
          term = undefined
          if (ids.every((id) => byId(id).kind === 'asset')) verbs.push('inspect')
        }
      }
    }
    if (ids.length) last = ids
    if (desired !== undefined) {
      for (const id of ids) {
        for (const action of byId(id).capabilities) {
          const d = registry.get(action)
          if (d && !d.controls && ('on' in d.params.shape || 'playing' in d.params.shape))
            verbs.push(action)
        }
      }
    }
    const taskIntent = isTaskIntent(text, objects)
    const query =
      verbs.includes('inspect') ||
      !!qualifier ||
      /在哪|能做|有什么|状态|位置|信息|\b(?:what|which|check|describe)\b/u.test(text) ||
      hits.some((hit) => hit.word === text)
    return {
      ids,
      verbs: unique(verbs),
      scopes: unique([...scopes, ...ids]),
      qualifier,
      destination: dest?.ids.length === 1 ? dest.ids[0] : undefined,
      term,
      attach,
      desired,
      query,
      taskIntent,
      missingDestination: moving && !dest && !!ids.length,
    }
  })
}
