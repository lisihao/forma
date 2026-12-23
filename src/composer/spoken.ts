/** Chinese conjunctions are separators only when segmented as a standalone word.
 * Quoted names are kept whole, including punctuation and conjunctions. */
export function oralList(source: string, objectNames = false): string[] {
  const parts: string[] = []
  const quotedParts: boolean[] = [],
    conjunctions: number[] = []
  let buffer = '',
    quoted = false,
    quotedToken = false,
    closedQuote = false
  const flush = () => {
    const v = buffer.trim()
    if (!v) throw Error('列表存在空名称，请澄清')
    parts.push(v)
    quotedParts.push(quotedToken)
    buffer = ''
    quotedToken = false
    closedQuote = false
  }
  const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
  const separators = new Set(
    [...segmenter.segment(source)].filter((s) => s.segment === '和').map((s) => s.index),
  )
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '「') {
      if (quoted || buffer.trim()) throw Error('名称引号格式不明确，请澄清')
      quoted = true
      quotedToken = true
    } else if (c === '」') {
      if (!quoted) throw Error('名称引号格式不明确，请澄清')
      quoted = false
      closedQuote = true
    } else if (!quoted && (c === '、' || c === '，' || c === ',' || separators.has(i))) {
      flush()
      if (separators.has(i)) conjunctions.push(parts.length - 1)
    } else {
      if (closedQuote && !/\s/.test(c)) throw Error('名称引号格式不明确，请澄清')
      buffer += c
    }
  }
  if (quoted) throw Error('名称引号没有闭合，请澄清')
  flush()
  if (
    objectNames &&
    conjunctions.some((i) =>
      [i, i + 1].some((j) => Array.from(parts[j]).length === 1 && !quotedParts[j]),
    )
  )
    throw Error('物件名称与“和”的边界不明确，请用顿号或名称引号澄清')
  return parts
}
export function chineseNumber(raw: string): number {
  const numbers: Record<string, number> = {
    零: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  }
  if (/^\d+$/.test(raw)) return Number(raw)
  if (Object.hasOwn(numbers, raw)) return numbers[raw]
  if (/^[一二两三四五六七八九]?十[一二三四五六七八九]?$/.test(raw)) {
    const [tens, ones] = raw.split('十')
    return (tens ? numbers[tens] : 1) * 10 + (ones ? numbers[ones] : 0)
  }
  throw Error('数量无法核对，请澄清')
}
/** A classifier or a number after a list is evidence about its length.
 * It is never a weight, price, or an extra object. */
export function countedList(source: string, kind: 'lanes' | 'items') {
  const suffix =
    kind === 'lanes'
      ? /([0-9]+|[零一二两三四五六七八九十]+)\s*(?:个)?(?:区域|分区|区|栏|组)$/
      : /([0-9]+|[零一二两三四五六七八九十]+)\s*(?:个(?:物件|物品|项目|选项|种类)?|件(?:物品|物件)?|只|种|袋|台|瓶|盒|本|张|份|枚|支|项|盆)$/
  const annotation = source.trim().match(suffix)
  const list = oralList(
    source
      .trim()
      .replace(suffix, '')
      .replace(/(?:共|一共|总共)$/, ''),
    kind === 'items',
  )
  if (annotation && chineseNumber(annotation[1]) !== list.length)
    throw Error('列出的名称与数量不一致，请核对')
  if (list.some((s) => /起初|初始|开始|单价|最多|至少|每件|数量|设为|不得|放到|各为/.test(s)))
    throw Error('请将名称与条件分开写')
  return list
}

/** Never replace a digit inside a proper name, a date, or a formula. Only
 * read bounded numerals in the quantity slot of a clause. */
export function quantityText(source: string) {
  return source
    .split(/([。;,、:!?])/u)
    .map((clause) => {
      if (/公式|算式|表达式/.test(clause)) return clause
      const n = '[零一二两三四五六七八九十]+'
      const raw = clause.replace(
        new RegExp(
          '(' +
            n +
            ')(?=\\s*(?:毫米|厘米|分钟|小时|毫升|千克|公斤|千米|本|张|套|套装|件|支|分|枚|元|盆|条|盒|把|份|袋|个|台|升|桶|包|票|颗|粒|只|瓶|米|克|块|束|辆|人|组|根|盏|度|次)(?:\\s*$|的|时|则|就|标红|高亮|以下|以上|提醒|报警|警告))',
          'gu',
        ),
        (v, _, index) =>
          index > 0 && !/第$|星期$|周$/.test(clause.slice(0, index)) ? String(chineseNumber(v)) : v,
      )
      return raw.replace(
        new RegExp(
          '((?:为|有|共|设为|改成|增加|减少|超过|高于|低于|至少|少于|大于|小于|加上|减去)\\s*)(' +
            n +
            ')\\s*$',
          'u',
        ),
        (_, prefix, digits) => prefix + chineseNumber(digits),
      )
    })
    .join('')
}
export function goalProgress(s: string) {
  if (
    !/(?:目标|计划)/.test(s) ||
    !/(?:还(?:有|差|剩|需)|剩余|相差|差距|缺口|未完成|距(?:离)?目标)/.test(s)
  )
    return
  const target = [
    ...s.matchAll(
      /(?:目标|计划)(?:为|是|总数|共|定为|要|读|值)?\s*(\d+(?:\.\d+)?)\s*([\p{L}]{0,6})(?=[,。;?!、]|$)/gu,
    ),
  ]
  const current = [
    ...s.matchAll(
      /(已(?:经)?(?:读(?:完)?|完成|获得|收集|积累|存入|储存|完成了|做了|存|有|走|跑|学|看完|看)|当前|实际)(?:为|是|了|共)?\s*(\d+(?:\.\d+)?)\s*([\p{L}]{0,6})(?=[,。;?!、]|$)/gu,
    ),
  ]
  if (target.length !== 1 || current.length !== 1) {
    const action = /读(?:书|了|完)|阅读|已读/.test(s) ? '已读数量' : '已完成数量'
    throw Error('请分别写出目标总数和' + action + '，并注明相同单位')
  }
  const [a] = target,
    [b] = current
  if (a[2] !== b[3]) throw Error('目标和进度请使用相同单位')
  return [
    { name: '目标', amount: Number(a[1]), unit: a[2] },
    { name: b[1], amount: Number(b[2]), unit: b[3] },
  ]
}
export function selectionList(s: string) {
  if (
    !/(?:选(?:中|择|了)|已选|勾选).{0,9}(?:几(?:件|个|项|种|本|台|张|枚)|多少(?:件|个|项|种|本|台|张|枚)|数量|件数|项数|个数|计数)/.test(
      s,
    )
  )
    return
  const clauses = s.split(/[。;,:?!]/u).map((t) => t.trim())
  if (
    clauses.some(
      (c) =>
        /(?:初始|默认|起初|开始|一开始)/.test(c) &&
        !/(?:全|都|均)?(?:未|不)选(?:中)?$|无选中|为空|全未选|选中(?:0|零)(?:件|项|个)?$/.test(c),
    )
  )
    throw Error('请使用初始不选的清单，或明确修改起始状态')
  const lists = clauses.flatMap((t) => {
    const declaration = t.match(
      /^(?:放入|放上|摆上|放|摆|包含|物件有|物品有|选项有|有|展示|列出)(.+)$/u,
    )
    return declaration ? [countedList(declaration[1], 'items')] : []
  })
  if (
    lists.length !== 1 ||
    lists[0].some((x) => /\d+|价格|元$/.test(x)) ||
    /价格|单价|总额|总价|合计|预算|平均|公式/.test(s)
  )
    throw Error('请列出物件名称，选中计件与计价分别说明')
  return lists[0]
}
