import { namedFormula, shareFormula } from './named-formula'
import { quantityText, goalProgress, selectionList } from './spoken'
import { blueprintSchema, parseBlueprint, slot, type Blueprint } from './scene'
import { compileExpression } from '../engine/expression'
import { measureLink } from './measure'
import { compileFormulaSlot, extractFormulaSlot } from './formula-slot'

export type SceneDraft = {
  plan: Blueprint
  corrections: string[]
  checks: number
  assumptions: string[]
}
export type SceneEdit = { plan: Blueprint; changes: string[]; reflow: boolean }
const num = '-?(?:\\d+(?:\\.\\d+)?|\\.\\d+)'
const limit =
  /(?:大于等于|小于等于|不少于|不大于|不小于|不多于|不低于|不高于|不超过|超过|高于|大于|多于|低于|少于|小于|不满|不足|至少|至多|最多|达到|>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)/g
const unsupported =
  /(下单|扣款|付款|支付|转账|联系客户|发邮件|发短信|自动采购|交易接口|银行账户|私钥|实时(?:股价|行情|天气|市值|库存)|爬取|联网|网站|网页|从网上|查询最新|截止今天|融券|把钱|https?:\/\/|删除文件|打开链接|授权登录|调用接口|<script|执行代码|运行代码|javascript:|模拟火灾|仿真|自动驾驶|实时监控|接入设备|药物剂量|医疗诊断)/i
export function cleanRequest(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > 500 ||
    !value.trim() ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
  )
    throw Error('请用 1 至 500 个字说明要做什么')
  const s = value.normalize('NFKC').replace(/\s+/g, ' ').trim()
  for (const clause of s.split(/[。;,！!、:]/)) {
    if (
      /(?:未|没|不|缺少|无)(?:有|填|给|提供|填写|注明|写明|标明|确定|知道)?(?:各自的|其|的)?(?:价格|单价|报价|售价|标价|价钱)|(?:价格|单价|报价|售价|标价|价钱)(?:暂时|目前|还|尚|仍|并)?(?:不明|未|没|缺|未知|不详|不清楚|不确定|待|空|无|需补|要补|[?？])/.test(
        clause,
      )
    ) {
      const who = clause
        .split(/(?:也要|暂时|没有|缺少|未填|不填|并未|价格|报价|单价|售价|价钱|标价|但|未知|先不)/)[0]
        .replace(/的$/, '')
        .trim()
      throw Error(
        '请补充' +
          (who && who.length <= 32 ? '“' + who + '”各自' : '未标价物件') +
          '的价格。缺失的价格不能按零计算。',
      )
    }
  }
  if (
    unsupported.test(s) ||
    /(?:连接|读取|检测|监测|接入|采集).{0,14}(?:传感器|麦克风|摄像头|摄像机)|(?:自动|直接|远程|实时).{0,5}(?:开[启关]|打开|关[闭掉]|启动|控制|操作|启用).{0,5}(?:真实|现实|设备|硬件|家电)/u.test(
      s,
    ) ||
    /(?:自动|代我|帮我|远程|直接|永久).*(?:登录|删除|发送|上传|授权)|(?:删除|清空).*(?:云盘|文件|资料库)/.test(
      s,
    )
  )
    throw Error('这里可以模拟本地数据，不能获取实时资料、控制设备或执行外部操作。请给出试算数据。')
  if (
    /(?:直接|现在|实时|检测|根据|帮我).*(?:闻[出到一下]|尝出|品尝|嗅到|气味|空气味道)|(?:传感器|摄像头|麦克风).*(?:获取|监测|读取|检测)/u.test(
      s,
    )
  )
    throw Error('无法直接闻到气味或读取现实传感器，不能据此作判断。请提供实际观测值。')
  if (
    /分摊|平摊|均摊|人均|每人(?:应付|需付|分担|承担|摊)/.test(s) &&
    !/(?:人数|参加者|成员)(?:为|是|有|共)?\s*\d+|(?:共|有|计)?\s*[1-9]\d*\s*人(?!数|民币)/.test(
      quantityText(s),
    )
  )
    throw Error('请补充参加人数。缺少分摊人数，不能给出每人的确定金额。')
  if (/(?:选购|点选合计|选中总价|选中合计)/.test(s)) {
    for (const clause of s.split(/[。;,！!:]/)) {
      const parts = clause.split('、').map((part) => part.trim())
      if (
        parts.length < 2 ||
        !parts.some((part) => /[\d零一二两三四五六七八九十]+\s*(?:元|块|CNY)/u.test(part))
      )
        continue
      const missing = parts.find((part) => !/[0-9零一二两三四五六七八九十]/u.test(part))
      if (missing) throw Error('请补充“' + missing.slice(0, 32) + '”的价格，未标价物件不能参与计价')
    }
  }
  goalProgress(quantityText(s))
  return s
}
function styleFor(t: string): Blueprint['style'] | undefined {
  if (/大楼|楼宇|楼房|楼高|建筑|塔楼|城市|街区|摩天|高楼|高塔/.test(t)) return 'tower'
  if (/花瓶|陶罐|瓶子|陶瓶|陶器|瓷瓶|容器|陶瓷|罐子|花器/.test(t)) return 'vessel'
  if (/树木|树林|林地|植树|小树|松树|森林|树丛|林场|树高/.test(t)) return 'grove'
  if (/雕塑|展品|展台|展馆|艺术品|装置艺术/.test(t)) return 'exhibit'
  if (/书堆|书本|图书|藏书|堆叠|书摞|叠书|书籍|一摞|码放/.test(t)) return 'stack'
}
export function layoutFor(s: string): Blueprint['layout'] | undefined {
  if (/半圆|弧形|弧线|圆弧|一弯|围成弧|弯曲/.test(s)) return 'arc'
  if (/网格|矩阵|方阵|棋盘|方格|两排/.test(s)) return 'grid'
  if (/一排|一行|直线|直排|横排|一字|并排/.test(s)) return 'row'
}
const keywords =
  /^(?:请|我想|给我|做一个|帮我|把|想要|单位|数据|上限|超过|至少|少于|不超过|最多|低于|不低于|大于|小于|达到|高于|每次|每样|每件可选|每种可选|每项可选|显示|数量为|记录|保留|最近|合计|禁止|标红|减去|加上|小于等于|大于等于|总额|新增|单项|小计|总计|总值|总量|限制|总数|改为|不能|步长|高出|大概|目标|阈值|任何|不要|记住|成本|分成|增加|上调|预算|每份|不足|不满|不许|不高于|不少于|总和|每种|一共|如果|仅|长按|双击|点击|选择|数字|合格|起始)/
function listed(t: string) {
  const tokens = t.split(/[。！!？?,、:;；\n]/).map((v) => v.trim())
  const list: { name: string; amount: number; unit: string }[] = []
  const prefixes = tokens.map(
    (c) =>
      c
        .replace(/^(?:并|且)?(?:标出|标记|高亮|提醒|突出显示|显示)?/, '')
        .match(/^([\p{Script=Han}]{2,6})(?=至少|不低于|不少于|不超过|超过|高于|低于|小于|少于)/u)?.[1],
  )
  for (const token of tokens) {
    const m = token.match(
      new RegExp(
        '^([\\p{L}][\\p{L}· _-]{0,22}?)\\s*(?:=|为|是|有|共|计)?\\s*(' +
          num +
          ')\\s*([\\p{L}%²³/]{0,9})$',
        'u',
      ),
    )
    if (
      !m ||
      keywords.test(m[1]) ||
      /(?:超过|达到|至少|少于|低于|上限|不能|大于|最近|各选|标红|总共|小于|记住|高于|最多|多于|不足|不满)/.test(
        m[1],
      )
    )
      continue
    // Recover an elided repeated measurement, e.g. 甲耗电 8、乙 6，耗电至少 7.
    // Never strip a name just because a model abbreviated it.
    let name = m[1].trim()
    const repeated = prefixes.find(
      (metric) => metric && name.length > metric.length && name.endsWith(metric),
    )
    if (repeated) name = name.slice(0, -repeated.length)
    list.push({ name, amount: Number(m[2]), unit: m[3] })
  }
  return list
}
function unitOf(rows: ReturnType<typeof listed>, t: string) {
  const explicit = t.match(/单位(?:用|为|是)?\s*([一-龥a-zA-Z%]{1,10})/)?.[1]
  const units = [...new Set(rows.map((r) => r.unit).filter(Boolean))]
  if (units.length > 1 || (explicit && units.length === 1 && explicit !== units[0]))
    throw Error('同一组数据请先换成相同单位')
  return explicit ?? units[0]
}
const numberOf = (s: string) =>
  /^\d+$/.test(s) ? Number(s) : '零一二三四五六七八九'.indexOf(s.replace('两', '二'))
function options(t: string): Partial<Blueprint> {
  if (
    /不要|并非|不是|不得不|不想|无需|不用|不必|不需要|排除|除了|除去|去掉|忽略|不包括|不计入|未超过|只有当|除非/.test(
      t,
    )
  )
    throw Error('请求含排除或否定条件，请直接写出要使用的物件、范围和动作')
  const opts: Partial<Blueprint> = {}
  const budget = t.match(/(?:预算|总额|总价|合计)(?:的)?(?:上限|限额)(?:为|是|设为)?\s*(\d+(?:\.\d+)?)/)
  const advisory = t.match(/预算(?:为|是|设为)?\s*(\d+(?:\.\d+)?)\s*(?:元|块|CNY)?(?=[,;。!?]|$)/u)
  if (
    advisory &&
    /是否超(?:出|过)?预算|超(?:出|过)?预算.{0,5}(?:提醒|警告|显示|提示|标红)|显示.{0,4}超支/.test(t)
  ) {
    if (budget || /不许|不可|不能|拒绝|不允许|禁止|不得/.test(t))
      throw Error('请明确是提示超支，还是禁止超支')
    opts.summaryLimit = Number(advisory[1])
  }
  if (budget) opts.guard = { basis: 'sum', op: '>', value: Number(budget[1]) }
  if (
    /预算/.test(t) &&
    !budget &&
    opts.summaryLimit === undefined &&
    !/预算(?:不能|不得|不)(?:超|高于)/.test(t)
  )
    throw Error('请说明预算上限和单位')
  const layout = layoutFor(t),
    style = styleFor(t)
  if (layout) opts.layout = layout
  if (style) opts.style = style
  if (/选择计价|可勾选|点选|只算选中|选中.{0,5}(?:合计|求和)|选购|清单模式/.test(t)) opts.mode = 'pick'
  else if (/计分|计数器|加减分|加一|减一|记分|打分|投票/.test(t)) opts.mode = 'tally'
  else if (/读数模式|测量模式/.test(t)) opts.mode = 'measure'
  if (/禁止重叠|不能重叠|不许重叠|避免重叠|不可重叠/.test(t)) opts.preventOverlap = true
  if (/允许重叠|可以重叠/.test(t)) opts.preventOverlap = false
  const count = t.match(
    /(?:记住|保留|记录|保存)(?:最近|最新|最后|上次)?\s*([0-9]+|[一二两三四五六七八九])\s*(?:个|种|次|组|份|套|条)?/,
  )
  if (count) opts.memory = numberOf(count[1])
  if (/取消记录|不再记录|不再保存/.test(t)) opts.memory = 0
  const step = t.match(/(?:步长(?:改成|是|为)?|每次(?:增加|加减|加|调整))\s*(\d+(?:\.\d+)?)/)
  if (step) opts.step = Number(step[1])
  for (const clause of t.split(/[。;；,、!！]/)) {
    if (
      /(?:最近|保存|保留|记住).{0,3}\d+\s*(个|种|条|次|组|套)/.test(clause) &&
      !/标红|警示/.test(clause)
    )
      continue
    const limits = [...clause.matchAll(limit)]
    if (limits.length > 1) throw Error('每个条件请单独说明阈值和动作')
    for (const m of limits) {
      const doesMark =
        /(?:标红|变红|红色|高亮|警示|警告|提醒|报警|标出(?:来)?|标记|突出显示|醒目标注|加亮)/.test(
          clause,
        )
      const blocked =
        /(?:拒绝|阻止|禁止|不能|不得|不许|不允许|不超过|不可|不少于|不大于|不小于|不多于|不高于|不低于|最多|至多|至少)/.test(
          clause,
        )
      if (!doesMark && !blocked) throw Error('请说明达到阈值后要标红还是拒绝更改')
      if (
        doesMark &&
        /(?:不要|不再|不用|不能|禁止|不许|未超过|不必|无需|不应|不予|排除|除了)/.test(clause)
      )
        throw Error('请改用明确的标红范围，例如“高于 50 的标红”')
      const less = /^(?:低于|小于|少于|不足|不满|<|至多|最多|不大于|不多于|不高于|不超过)/.test(m[0])
      const eq = /等于|达到|至少|至多|最多|不少于|不小于|不大于|不多于|不超过|不低于|不高于|<=|>=/.test(
        m[0],
      )
      const val = Number(m[1])
      if (doesMark) {
        if (opts.alert || /总和|总量|合计|平均|总额/.test(clause))
          throw Error('当前支持一条按单项数值标红的条件')
        opts.alert = { op: less ? (eq ? '<=' : '<') : eq ? '>=' : '>', value: val }
      }
      if (blocked && !doesMark) {
        if (opts.guard) throw Error('一个应用当前支持一条数值限制')
        const op = /(?:不能低于|不得低于|不低于|不少于|不小于|至少)/.test(clause)
          ? '<'
          : /(?:不超过|不高于|不大于|不多于|至多|最多)/.test(clause)
            ? '>'
            : less
              ? eq
                ? '<='
                : '<'
              : eq
                ? '>='
                : '>'
        opts.guard = {
          op,
          value: val,
          basis: /(?:合计|总和|总额|总数|总量|总价|累计|预算)/.test(clause) ? 'sum' : 'item',
        }
      }
    }
  }
  if (/标红|红色警报/.test(t) && !opts.alert && !/取消标红/.test(t))
    throw Error('标红需要明确的单项数值边界')
  return opts
}
const fold = (names: string[], fn: string) => names.reduce((a, b) => fn + '(' + a + ',' + b + ')')
function relation(t: string, items: Blueprint['items']) {
  let aliases = items.map((_, i) => slot(i))
  const filter = t.match(
    /(?:只计算|只统计|仅计算|仅统计|只算|仅算|只显示)(?!选中)([^，。;]{1,140}?)的(?:合计|总和|平均值|均值|总数|总量|总价)/,
  )
  if (filter) {
    let rest = filter[1].replace(/\s/g, '')
    aliases = []
    while (rest) {
      const options = items
        .map((item, i) => ({ key: slot(i), text: item.name.replace(/\s/g, '') }))
        .filter((i) => rest.startsWith(i.text))
      if (options.length !== 1 || aliases.includes(options[0].key))
        throw Error('请明确列出参与计算的物件，或用公式指定')
      aliases.push(options[0].key)
      rest = rest.slice(options[0].text.length).replace(/^(?:以及|、|和|及|,|与)/, '')
    }
    if (!aliases.length) throw Error('请指定参与计算的物件')
  } else if (/(?:只计算|只统计|仅计算|仅统计|只算|仅算|只显示)(?!选中)/.test(t))
    throw Error('请明确指定参与计算的物件和计算方式')
  const n = aliases.length,
    sum = aliases.join('+')
  const custom = t.match(
    /(?:算式|公式|表达式)(?:改成|改为|是|为)?\s*[:=]?\s*([a-h\d(+*/.\s,_-][a-zA-Z\d()+*/.\s,_-]*)/i,
  )
  if (custom) return { formula: custom[1].trim().replace(/,$/, ''), readout: '自定义读数' }
  if (/平均|均值/.test(t)) return { formula: '(' + sum + ')/' + n, readout: '平均值' }
  if (/极差|最大.{0,3}最小.{0,4}差/.test(t))
    return { formula: fold(aliases, 'max') + '-' + fold(aliases, 'min'), readout: '极差' }
  if (/最大值|最高值|最高分|最多的数/.test(t))
    return { formula: fold(aliases, 'max'), readout: '最大值' }
  if (/最小值|最低值|最低分/.test(t)) return { formula: fold(aliases, 'min'), readout: '最小值' }
  if (
    /合计|总和|总数|总量|总价|总额|求和|加总|合算|一共|总共|共计|总[\p{L}]{1,6}量|总[\p{L}]{1,3}数/u.test(
      t,
    )
  )
    return { formula: sum, readout: '合计' }
}
function startTitle(t: string) {
  const s = t
    .split(/[。:;,、]/)[0]
    .replace(
      /^(?:请|帮我|为我|给我|我想要|我想|想要|做|创建|生成|设计|做出|新建|搭建|建|写|一个|一套|一张|个|\s)+/,
      '',
    )
    .trim()
  return s.length > 1 && s.length < 27 && !/\d/.test(s) ? s : '物件对比'
}
const explicitData = (s: string) => s.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
function formulaProbe(formula: string, items: Blueprint['items']) {
  const names = items.map((_, i) => slot(i))
  const compiled = compileExpression(formula, Object.fromEntries(names.map((k) => [k, {}])))
  const initial = Object.fromEntries(items.map((i, j) => [slot(j), i.amount]))
  const first = compiled.evaluate(initial)
  let varied = false
  for (const name of names) {
    const n = compiled.evaluate({ ...initial, [name]: initial[name] + 1 })
    if (n !== first) varied = true
  }
  if (!compiled.names.length) throw Error('公式只用了固定数字，无法随物件变化')
  return { checks: names.length + 1, flat: !varied }
}

/** No successful inference is inferred from a fallback. The caller chooses
 * between a fresh draft, the constrained grammar, and human-authored JSON. */
export function draftScene(request: string, generated?: unknown): SceneDraft {
  const s = quantityText(cleanRequest(request)),
    progress = goalProgress(s),
    selected = selectionList(s),
    o = options(s),
    rows = progress ?? selected?.map((name) => ({ name, amount: 1, unit: '件' })) ?? listed(s),
    equation = namedFormula(s, rows),
    named = equation ?? shareFormula(s, rows),
    corrections: string[] = [],
    assumptions: string[] = []
  if (
    equation &&
    generated &&
    typeof generated === 'object' &&
    !Array.isArray(generated) &&
    'formula' in generated &&
    typeof generated.formula === 'string' &&
    /\p{Script=Han}/u.test(generated.formula)
  ) {
    const canonical = (formula: string) =>
      formula.replace(/\s+/g, '').replaceAll('×', '*').replaceAll('÷', '/')
    if (generated.formula.length > 256 || canonical(generated.formula) !== canonical(equation.original))
      throw Error('具名公式与原话不一致')
    generated = { ...generated, formula: equation.formula }
    corrections.push('按原文将具名公式绑定到物件 ' + equation.formula)
  }
  if (generated && typeof generated === 'object' && !Array.isArray(generated)) {
    const rec = generated as Record<string, unknown>
    const itemCount = Array.isArray(rec.items) ? rec.items.length : 0
    if (itemCount > 0 && !('formula' in rec) && ('formulaSlot' in rec || 'aggregation' in rec)) {
      const slotSpec = extractFormulaSlot(rec)
      if (slotSpec) {
        const compiled = compileFormulaSlot(slotSpec, itemCount)
        const {
          formulaSlot: _fs,
          aggregation: _ag,
          weights: _w,
          constant: _c,
          include: _inc,
          ...rest
        } = rec
        generated = {
          ...rest,
          formula: compiled.formula,
          readout:
            typeof rest.readout === 'string' && rest.readout.trim() ? rest.readout : compiled.readout,
        }
        corrections.push('由结构化公式槽位编译为 ' + compiled.formula)
      }
    }
  }
  const model =
    generated === undefined
      ? undefined
      : blueprintSchema
          .omit({
            mode: true,
            countSelected: true,
            summaryLimit: true,
            memory: true,
            step: true,
            alert: true,
            guard: true,
            preventOverlap: true,
          })
          .parse(generated)
  let items = model?.items
  if (selected) {
    o.mode = 'pick'
    o.countSelected = true
    assumptions.push('每件贡献 1，初始均未选中。')
    if (o.guard) o.guard.basis = 'sum'
  }
  if (named || selected || rows.length >= 2 || (!model && rows.length)) {
    const values = named?.items ?? rows.map(({ name, amount }) => ({ name, amount }))
    if (model && JSON.stringify(values) !== JSON.stringify(model.items)) {
      if (!named && model.items.some((i) => !rows.some((r) => r.name === i.name) && s.includes(i.name)))
        throw Error('原句中还有没匹配到的物件，请用顿号分开物件和数值')
      corrections.push('按原文重新绑定物件名称、顺序和数值')
    }
    items = values
  }
  if (!items?.length) throw Error('请分别给出物件和数值，例如“青松 18、栖霞 26、滨海 35”')
  if (
    model &&
    !named &&
    !selected &&
    o.mode === 'pick' &&
    /(?:选购|价格|总价|预算|计价)/.test(s) &&
    // Validate the actual bindings. A model may report zero selected units,
    // while the source supplies an unambiguous price for each of those items.
    items.some((item) => !rows.some((row) => row.name === item.name && row.amount === item.amount))
  )
    throw Error('请逐项核对商品价格，份数、预算和上限不能当成单价')
  if (model && !named && !selected && rows.length < 2) {
    const available = explicitData(s)
    for (const i of items) {
      const at = available.indexOf(i.amount)
      if (at >= 0) available.splice(at, 1)
      else if (i.amount !== 0 || !/(?:计数|计分|记分|从零|初始为零|均为零|都为零)/.test(s))
        throw Error('缺少「' + i.name + '」的原始数值，请补充后重试')
      if (!s.includes(i.name)) throw Error('未能从原话核对「' + i.name + '」，请分别列出物件名称')
    }
  }
  const n = items.length
  const expected =
    named ??
    (progress
      ? { formula: 'a-b', readout: '目标差额' }
      : selected
        ? { formula: items.map((_, i) => slot(i)).join('+'), readout: '已选数量' }
        : relation(s, items))
  let formula =
    model?.formula.replaceAll('×', '*').replaceAll('÷', '/') ?? items.map((_, j) => slot(j)).join('+')
  let readout = model?.readout ?? '合计'
  if (expected) {
    if (model && formula.replace(/\s/g, '') !== expected.formula.replace(/\s/g, ''))
      corrections.push('原式 ' + formula + ' → ' + expected.formula)
    formula = expected.formula
    readout = expected.readout
  } else if (model) assumptions.push('公式由模型提出，请核对业务含义')
  else assumptions.push('未指定计算，默认合计')
  const u = named?.unit ?? unitOf(rows, s) ?? (model?.unit && s.includes(model.unit) ? model.unit : '')
  if (model && u !== model.unit) corrections.push('单位按原文改为 ' + (u || '未指定'))
  if (model && o.style && o.style !== model.style) corrections.push('按要求调整造型')
  if (model && o.layout && o.layout !== model.layout) corrections.push('按要求调整布局')
  const plan = parseBlueprint({
    title: model?.title ?? startTitle(s),
    metric: selected ? '件数' : (model?.metric ?? (o.mode === 'tally' ? '分数' : '数量')),
    unit: u,
    style: model?.style ?? 'tower',
    layout: model?.layout ?? (n > 4 ? 'grid' : 'row'),
    items,
    readout,
    formula,
    ...o,
  })
  const probe = formulaProbe(formula, plan.items)
  if (probe.flat) assumptions.push('逐项加一时读数不变，请检查公式')
  return { plan, corrections, assumptions, checks: probe.checks }
}

/** Local incremental edits retain current values and placements. */
export function editScene(input: Blueprint, request: string): SceneEdit {
  const old = parseBlueprint(input),
    t = quantityText(cleanRequest(request))
  if (/测距|距离|间距|连线|相距/.test(t)) {
    const plan = parseBlueprint(measureLink(old, t))
    return { plan, changes: [plan.link ? '已绑定两个物件的中心坐标' : '移除测距工具'], reflow: false }
  }
  const o = options(t)
  const items = structuredClone(old.items)
  const changes: string[] = []
  const targets = new Set<string>()
  const edits =
    /(?:设为|设置为|改成|变成|改为|改到|调到|调成|调整到|调整为|增加到|升到|降到|增加|减少|加上|加|减去|减)\s*(-?(?:\d+(?:\.\d+)?|\.\d+))/g
  for (const clause of t.split(/[,。;、]/)) {
    if (/步长|每次|公式|算式/.test(clause)) continue
    for (const m of clause.matchAll(edits)) {
      const original = clause
        .slice(0, m.index)
        .replace(/的(?:数值|数量|读数)\s*$/, '')
        .trim()
      const target = items
        .filter((i) => original.endsWith(i.name))
        .sort((a, b) => b.name.length - a.name.length)[0]
      if (
        !target ||
        !/^(?:(?:请|帮我|把|将|再|然后|同时|并|和|让|给|并且)\s*)*$/.test(
          original.slice(0, -target.name.length),
        )
      )
        throw Error('请核对要改的物件名，一条指令只改一个数值')
      if (targets.has(target.name)) throw Error('同一物件收到了多次修改，请指定最终值')
      targets.add(target.name)
      const v = Number(m[1]),
        verb = m[0].replace(/\s+/g, '').slice(0, -m[1].length)
      target.amount = /(?:增加|加上|加)$/.test(verb)
        ? target.amount + v
        : /(?:减少|减去|减)$/.test(verb)
          ? target.amount - v
          : v
      changes.push(target.name + ' → ' + target.amount + old.unit)
    }
  }
  const next: Blueprint = { ...old, items, ...o }
  // Replace the old policy in the proposal only. Rebuilding the app will
  // replay existing picks before it can be presented for approval.
  if (o.guard?.basis === 'sum' && o.guard.op === '>') delete next.summaryLimit
  if (o.summaryLimit !== undefined && next.guard?.basis === 'sum' && next.guard.op === '>')
    delete next.guard
  if (/取消标红|取消预警/.test(t)) delete next.alert
  if (/取消上限|取消限制/.test(t)) delete next.guard
  const calc = relation(t, items)
  if (calc) Object.assign(next, calc)
  const labels: Partial<Record<keyof Blueprint, string>> = {
    style: '外形',
    layout: '布局',
    readout: '读数名称',
    formula: '实时公式',
    mode: '操作方式',
    memory: '保留记录',
    step: '步长',
    alert: '提示条件',
    guard: '拒绝条件',
    summaryLimit: '读数提醒',
    preventOverlap: '间距限制',
  }
  for (const [k, label] of Object.entries(labels)) {
    const key = k as keyof Blueprint
    if (JSON.stringify(next[key]) !== JSON.stringify(old[key])) changes.push(label)
  }
  if (!changes.length) throw Error('没有匹配到可用修改。请指定物件的新数值、布局、造型、条件或公式。')
  return { plan: parseBlueprint(next), changes, reflow: o.layout !== undefined }
}
