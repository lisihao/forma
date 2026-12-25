import { assertPlainData } from '../modeling/plain-data'
import { readRecords } from './habitat-table'
import type { HabitatSpec } from './habitat'

/** Column selections use zero-based indices. null explicitly disables an optional column. */
export type TableInferenceOptions = {
  titleColumn?: number
  measureColumn?: number | null
  groupColumn?: number | null
  statusColumn?: number | null
  priorityColumn?: number | null
  blockedColumn?: number | null
  threshold?: number
  unit?: string
}
type Mapping = {
  titleColumn: number
  measureColumn: number | null
  groupColumn: number | null
  statusColumn: number | null
  priorityColumn: number | null
  blockedColumn: number | null
  ignoredColumns: number[]
}
type ObjectPreview = {
  id: string
  kind: 'ledger' | 'task'
  sourceLines: number[]
  sourceNames: string[]
  groups: string[]
  rowCount: number
  blockedCount: number
  amount: number
  included: boolean
  group: string
  statuses: string[]
  priorities: string[]
}
export type TableInference = {
  headers: string[]
  ledger: HabitatSpec['ledger']
  tasks: HabitatSpec['tasks']
  budget: number
  mapping: Mapping
  preview: {
    rowCount: number
    objectCount: number
    total: number
    includedTotal: number
    threshold: number
    thresholdBasis: string
    unit: string
    aggregation: string
    statusMeaning: string
    objects: ObjectPreview[]
  }
}
const patterns = {
  title: /^(name|title|item|task|description|名称|标题|项目|条目|任务|物品|商品|事项|摘要)$/i,
  measure:
    /^(amount|cost|expense|price|value|points?|score|stock|quantity|qty|duration|hours?|金额|费用|支出|价格|价值|点数|积分|分数|库存|数量|时长|工时)$/i,
  group: /^(category|group|type|类别|分类|分组|类型)$/i,
  status: /^(status|state|done|completed|状态|完成|是否完成)$/i,
  blocked: /^(blocked|is.?blocked|阻塞|是否阻塞)$/i,
  priority: /^(priority|urgency|优先级|紧急度)$/i,
  id: /(^id$|(^|[_\s-])(?:id|code|uuid)$|编号|标识|序号|编码|条码)/i,
}
const clean = (value: string, max: number, label: string): string => {
  const result = value.trim()
  if (!result || result.length > max || /[\x00-\x1f\x7f]/.test(result))
    throw new Error(`${label}须为 1..${max} 个字符且不能包含控制字符`)
  return result
}
const numberValue = (value: string, line: number): number => {
  const s = value.trim().replace(/^[¥￥$]\s*/, '')
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) throw new Error(`第 ${line} 行：度量必须是非负数且最多两位小数`)
  const n = Number(s)
  if (!Number.isFinite(n) || n > 9999999) throw new Error(`第 ${line} 行：度量超出范围`)
  return Math.round(n * 100)
}
function status(value: string, line: number): boolean {
  const s = value.trim().toLowerCase()
  if (
    [
      'done',
      'completed',
      'complete',
      'closed',
      'resolved',
      'true',
      'yes',
      '1',
      '已完成',
      '完成',
      '已关闭',
      '是',
      '✓',
      '✔',
    ].includes(s)
  )
    return true
  if (
    [
      'open',
      'pending',
      'todo',
      'to do',
      'in progress',
      'active',
      'blocked',
      'false',
      'no',
      '0',
      '未完成',
      '待办',
      '进行中',
      '阻塞',
      '待处理',
      '否',
      '×',
    ].includes(s)
  )
    return false
  throw new Error(`第 ${line} 行：无法解释状态“${value}”，请调整列选择或源数据`)
}
function priority(value: string, line: number): 1 | 2 | 3 {
  const s = value.trim().toLowerCase()
  if (['1', 'p2', 'low', '低', '低优先级'].includes(s)) return 1
  if (['2', 'p1', 'medium', 'normal', '中', '中优先级'].includes(s)) return 2
  if (['3', 'p0', 'high', 'urgent', '高', '紧急', '高优先级'].includes(s)) return 3
  throw new Error(`第 ${line} 行：无法解释优先级“${value}”，请调整列选择或源数据`)
}

function checkedRecords(source: string) {
  if (typeof source !== 'string' || new TextEncoder().encode(source).length > 200_000)
    throw new Error('表格须为不超过 200000 字节的文本')
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(source)) throw new Error('表格包含非法控制字符')
  // Markdown table text copied from a note is common alongside spreadsheet
  // TSV. Only opt in when the alignment row unambiguously identifies it.
  const lines = source
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r\n?|\n/)
  const split = (s: string) =>
    s
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((v) => v.trim())
  if (
    lines.length > 1 &&
    lines[0].includes('|') &&
    !/[\t,]/.test(lines[0]) &&
    lines[1].includes('|') &&
    split(lines[1]).every((v) => /^:?-{3,}:?$/.test(v))
  ) {
    if (split(lines[0]).length !== split(lines[1]).length) throw Error('第 2 行：列数不匹配')
    return lines.map((line, i) => ({ cells: split(line), line: i + 1 })).filter((r) => r.line !== 2)
  }
  return readRecords(source)
}

/** Retrieve headers even if data values cannot be inferred. */
export function readTableHeaders(source: string): string[] {
  return validatedHeaders(checkedRecords(source))
}
function validatedHeaders(records: ReturnType<typeof readRecords>) {
  if (!records.length) throw new Error('表格需要表头')
  const headers = records[0].cells.map((v) => clean(v, 80, '表头'))
  if (
    headers.length < 2 ||
    headers.length > 50 ||
    new Set(headers.map((h) => h.toLowerCase())).size !== headers.length
  )
    throw new Error('表头须有 2..50 个不重复列')
  return headers
}

/** Infer a reviewable mapping without mutating a workspace or guessing a currency. */
export function inferTable(source: string, options: TableInferenceOptions = {}): TableInference {
  const records = checkedRecords(source)
  if (records.length < 2) throw new Error('表格需要表头和至少一行数据')
  if (records.length > 1001) throw new Error('表格最多 1000 行数据')
  const headers = validatedHeaders(records)
  assertPlainData(options)
  if (
    !options ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    Object.keys(options).some(
      (k) =>
        ![
          'titleColumn',
          'measureColumn',
          'statusColumn',
          'groupColumn',
          'priorityColumn',
          'blockedColumn',
          'threshold',
          'unit',
        ].includes(k),
    ) ||
    (options.threshold !== undefined && !Number.isFinite(options.threshold)) ||
    (options.unit !== undefined && typeof options.unit !== 'string')
  )
    throw Error('列映射、阈值或单位设置无效')
  const rows = records.slice(1)
  for (const row of rows)
    if (row.cells.length !== headers.length) throw new Error(`第 ${row.line} 行：列数不匹配`)
  const select = (
    given: number | null | undefined,
    inferred: number | null,
    label: string,
  ): number | null => {
    const value = given === undefined ? inferred : given
    if (value !== null && (!Number.isInteger(value) || value < 0 || value >= headers.length))
      throw new Error(`${label}列无效`)
    return value
  }
  const explicit = [
    options.titleColumn,
    options.measureColumn,
    options.groupColumn,
    options.statusColumn,
    options.priorityColumn,
    options.blockedColumn,
  ].filter((x): x is number => x !== undefined && x !== null)
  for (const i of explicit)
    if (!Number.isInteger(i) || i < 0 || i >= headers.length) throw new Error('列选择无效')
  if (new Set(explicit).size !== explicit.length) throw new Error('同一列不能承担多个作用')
  const reserved = new Set(explicit)
  const findAuto = (pattern: RegExp) => {
    const i = headers.findIndex((h, index) => !explicit.includes(index) && pattern.test(h))
    return i < 0 ? null : i
  }
  // Known labels have precedence over value-distribution guesses.
  for (const [value, pattern] of [
    [options.titleColumn, patterns.title],
    [options.measureColumn, patterns.measure],
    [options.groupColumn, patterns.group],
    [options.blockedColumn, patterns.blocked],
  ] as const) {
    const i = value === undefined ? findAuto(pattern) : null
    if (i !== null) reserved.add(i)
  }
  const dataCandidate = (fn: (v: string, line: number) => unknown) => {
    const i = headers.findIndex(
      (h, col) =>
        !reserved.has(col) &&
        !patterns.id.test(h) &&
        rows.every((r) => {
          const v = r.cells[col].trim()
          if (!v || /^\d+$/.test(v)) return false
          try {
            fn(v, r.line)
            return true
          } catch {
            return false
          }
        }),
    )
    return i < 0 ? null : i
  }
  const blockedColumn = select(options.blockedColumn, findAuto(patterns.blocked), '阻塞')
  if (blockedColumn !== null) reserved.add(blockedColumn)
  const statusColumn = select(
    options.statusColumn,
    findAuto(patterns.status) ?? dataCandidate(status),
    '状态',
  )
  if (statusColumn !== null) reserved.add(statusColumn)
  const priorityColumn = select(
    options.priorityColumn,
    findAuto(patterns.priority) ?? dataCandidate(priority),
    '优先级',
  )
  if (priorityColumn !== null) reserved.add(priorityColumn)
  const namedMeasure = headers.findIndex(
    (h, i) =>
      !explicit.includes(i) &&
      (patterns.measure.test(h) ||
        /^(故事点|story points?|工时|时长|库存|duration|hours?|stock)(?:\s*[（(].+[）)])?$/i.test(h)),
  )
  // Score measurements with real units or fractional counts ahead of
  // ambiguous 0/1/2 columns. A lone small numeric column is still usable.
  const numeric = headers
    .map((h, i) => ({ h, i }))
    .filter(
      ({ h, i }) =>
        !reserved.has(i) &&
        !patterns.id.test(h) &&
        !/[a-z](?:I[Dd]|Code)$/.test(h) &&
        rows.every((r) => /^\s*[¥￥$]?\s*\d+(?:\.\d{1,2})?\s*$/.test(r.cells[i])),
    )
  const strong = numeric.find(
    ({ h, i }) => /[（(]/.test(h) || !rows.every((r) => /^[0-3]$/.test(r.cells[i].trim())),
  )
  const autoMeasure = namedMeasure >= 0 ? namedMeasure : ((strong ?? numeric[0])?.i ?? -1)
  const measureColumn = select(options.measureColumn, autoMeasure < 0 ? null : autoMeasure, '度量')
  if (measureColumn !== null) reserved.add(measureColumn)
  const titleCandidates = headers
    .map((_, i) => ({ i, unique: new Set(rows.map((r) => r.cells[i].trim())).size }))
    .filter(
      ({ i }) =>
        !reserved.has(i) &&
        !patterns.id.test(headers[i]) &&
        rows.every((r) => r.cells[i].trim() && !/^\d+(?:\.\d+)?$/.test(r.cells[i].trim())),
    )
    .sort((a, b) => b.unique - a.unique || a.i - b.i)
  const titleColumn = select(
    options.titleColumn,
    findAuto(patterns.title) ?? titleCandidates[0]?.i ?? null,
    '名称',
  )
  if (titleColumn === null) throw new Error('无法确定名称列，请手动选择')
  reserved.add(titleColumn)
  const groupCandidate = headers.findIndex((h, i) => {
    if (reserved.has(i) || patterns.id.test(h)) return false
    const values = rows.map((r) => r.cells[i].trim())
    const count = new Set(values).size
    return values.every((v) => v && !/^\d+(?:\.\d+)?$/.test(v)) && count < values.length
  })
  const groupColumn = select(
    options.groupColumn,
    findAuto(patterns.group) ?? (groupCandidate < 0 ? null : groupCandidate),
    '分组',
  )
  const used = [
    titleColumn,
    measureColumn,
    groupColumn,
    statusColumn,
    priorityColumn,
    blockedColumn,
  ].filter((x): x is number => x !== null)
  if (new Set(used).size !== used.length) throw new Error('同一列不能承担多个作用')
  if (
    measureColumn === null &&
    statusColumn === null &&
    priorityColumn === null &&
    blockedColumn === null
  )
    throw new Error('无法识别度量、状态或优先级，请手动选择')
  const symbols = new Set(
    measureColumn === null
      ? []
      : rows
          .map((r) => r.cells[measureColumn].trim().match(/^[¥￥$]/)?.[0])
          .filter((s): s is string => !!s)
          .map((s) => (s === '￥' ? '¥' : s)),
  )
  if (symbols.size > 1) throw new Error('度量列含有不同货币符号，无法相加')
  const inferredUnit = () => {
    if (measureColumn === null) return '项'
    const header = headers[measureColumn]
    const parenthetical = header.match(/[（(]([^()（）]+)[）)]/)
    if (parenthetical) return clean(parenthetical[1], 12, '单位')
    if (/故事点|story points?/i.test(header)) return '故事点'
    if (/工时|hours?/i.test(header)) return '小时'
    if (/点数|积分|points?/i.test(header)) return '点'
    return [...symbols][0] ?? '单位'
  }
  const unit = options.unit === undefined ? inferredUnit() : clean(options.unit, 12, '单位')
  const blockedValue = (value: string, line: number): boolean => {
    const s = value.trim().toLowerCase()
    if (['true', 'yes', '1', '是', '阻塞', 'blocked', '✓', '✔'].includes(s)) return true
    if (['false', 'no', '0', '否', '未阻塞', 'open', '×'].includes(s)) return false
    throw new Error(`第 ${line} 行：无法解释阻塞状态“${value}”`)
  }
  const prepared = rows.map(({ cells, line }) => ({
    line,
    name: clean(cells[titleColumn], 32, `第 ${line} 行名称`),
    group: groupColumn === null ? '其他' : clean(cells[groupColumn], 18, `第 ${line} 行分组`),
    amount: measureColumn === null ? 100 : numberValue(cells[measureColumn], line),
    done: statusColumn === null ? false : status(cells[statusColumn], line),
    blocked:
      (blockedColumn !== null && blockedValue(cells[blockedColumn], line)) ||
      (statusColumn !== null && /^(blocked|阻塞)$/i.test(cells[statusColumn].trim())),
    urgency: priorityColumn === null ? (2 as const) : priority(cells[priorityColumn], line),
    status: statusColumn === null ? '' : cells[statusColumn].trim(),
    priority: priorityColumn === null ? '' : cells[priorityColumn].trim(),
  }))
  const total = prepared.reduce((sum, row) => sum + row.amount, 0)
  const includedTotal = prepared.reduce((sum, row) => sum + (row.done ? 0 : row.amount), 0)
  if (!Number.isSafeInteger(total) || total > 999999900) throw new Error('度量总量不能超过 9999999')
  const automatic = Math.min(999999900, Math.max(100, Math.ceil((includedTotal * 6) / 5)))
  const threshold =
    options.threshold === undefined ? automatic : numberValue(String(options.threshold), 1)
  if (threshold <= 0 || threshold > 999999900) throw new Error('阈值须大于零且不超过 9999999')
  type Row = (typeof prepared)[number]
  const taskRows =
    measureColumn === null
      ? prepared
      : prepared.filter((r) => !r.done && ((r.urgency === 3 && priorityColumn !== null) || r.blocked))
  const byRow = (values: Row[]) => values.map((r) => [r])
  const partition = (values: Row[], withGroup: boolean): Row[][] => {
    const groups = new Map<string, Row[]>()
    for (const row of values) {
      const key = `${row.done}\0${withGroup ? row.group : ''}`
      const bucket = groups.get(key) ?? []
      bucket.push(row)
      groups.set(key, bucket)
    }
    return [...groups.values()]
  }
  let ledgerBuckets = byRow(prepared),
    taskBuckets = byRow(taskRows)
  if (ledgerBuckets.length + taskBuckets.length > 16 || taskBuckets.length > 12) {
    ledgerBuckets = partition(prepared, true)
    taskBuckets = partition(taskRows, true)
    // Prefer the finest grouping which leaves room for the status groups.
    if (ledgerBuckets.length + partition(taskRows, false).length > 16)
      ledgerBuckets = partition(prepared, false)
    if (taskBuckets.length > Math.min(12, 16 - ledgerBuckets.length))
      taskBuckets = partition(taskRows, false)
  }
  const ledger: HabitatSpec['ledger'] = []
  const tasks: HabitatSpec['tasks'] = []
  const objects: ObjectPreview[] = []
  const describe = (bucket: Row[]) => {
    const first = bucket[0]
    const group = bucket.every((r) => r.group === first.group) ? first.group : '混合'
    const name = bucket.length === 1 ? first.name : `${group}合计 ${bucket.length} 项`
    return { first, group, name, amount: bucket.reduce((sum, row) => sum + row.amount, 0) / 100 }
  }
  function addBucket(bucket: Row[], i: number, kind: ObjectPreview['kind']) {
    const { first, group, name, amount } = describe(bucket)
    const id = (kind === 'ledger' ? 'item' : 'task') + (i + 1)
    const blockedCount = bucket.filter((r) => r.blocked).length
    if (kind === 'ledger') ledger.push({ id, name, amount, category: group, included: !first.done })
    else
      tasks.push({
        id,
        name,
        done: first.done,
        urgency: blockedCount ? 3 : (Math.max(...bucket.map((r) => r.urgency)) as 1 | 2 | 3),
        tags: group === '其他' || group === '混合' ? [] : [clean(group, 16, '任务分组')],
      })
    objects.push({
      id,
      kind,
      amount,
      group,
      blockedCount,
      included: !first.done,
      rowCount: bucket.length,
      sourceLines: bucket.map((r) => r.line),
      sourceNames: bucket.map((r) => r.name),
      groups: [...new Set(bucket.map((r) => r.group))],
      statuses: [...new Set(bucket.map((r) => r.status).filter(Boolean))],
      priorities: [...new Set(bucket.map((r) => r.priority).filter(Boolean))],
    })
  }
  ledgerBuckets.forEach((bucket, i) => addBucket(bucket, i, 'ledger'))
  taskBuckets.forEach((bucket, i) => addBucket(bucket, i, 'task'))
  return {
    headers,
    ledger,
    tasks,
    budget: threshold / 100,
    mapping: {
      titleColumn,
      measureColumn,
      groupColumn,
      statusColumn,
      priorityColumn,
      blockedColumn,
      ignoredColumns: headers.map((_, i) => i).filter((i) => !used.includes(i)),
    },
    preview: {
      rowCount: rows.length,
      objectCount: ledgerBuckets.length + taskBuckets.length,
      total: total / 100,
      includedTotal: includedTotal / 100,
      threshold: threshold / 100,
      thresholdBasis:
        options.threshold === undefined
          ? '已计入总量的 120%，向上取到百分之一，最低 1' +
            (automatic === 999999900 ? '，上限 9999999' : '')
          : '手动设置',
      unit,
      aggregation:
        ledgerBuckets.length === prepared.length && taskBuckets.length === taskRows.length
          ? '未压缩；账目与书册可能引用同一行'
          : `按分组和完成状态聚合；必要时按完成状态合并。账目 ${ledgerBuckets.length} 件，书册 ${taskBuckets.length} 件；两者可能引用同一行`,
      statusMeaning:
        statusColumn === null
          ? '未选择完成状态，全部计入；阻塞标记会生成紧急书册'
          : '完成状态不计入阈值总量；待办、进行中和阻塞计入；未知状态会报错',
      objects,
    },
  }
}
