import type { HabitatSpec } from './habitat'

export type LedgerRow = {
  id: string
  name: string
  amount: number
  included: boolean
  category: string
}
type Column = 'id' | 'name' | 'amount' | 'category' | 'included'
const aliases: Record<string, Column> = {
  id: 'id',
  编号: 'id',
  标识: 'id',
  name: 'name',
  item: 'name',
  description: 'name',
  名称: 'name',
  项目: 'name',
  条目: 'name',
  摘要: 'name',
  amount: 'amount',
  expense: 'amount',
  cost: 'amount',
  金额: 'amount',
  支出: 'amount',
  费用: 'amount',
  category: 'category',
  type: 'category',
  类别: 'category',
  分类: 'category',
  included: 'included',
  include: 'included',
  计入: 'included',
  是否计入: 'included',
}
const fail = (line: number, message: string): never => {
  throw new Error(`第 ${line} 行：${message}`)
}

export function readRecords(source: string): { cells: string[]; line: number }[] {
  const input = source.replace(/^\uFEFF/, '')
  // Choose the first record's unquoted separator. Mixed separators in a record are ambiguous.
  let quoted = false,
    commas = 0,
    tabs = 0
  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (c === '"') {
      if (quoted && input[i + 1] === '"') i++
      else quoted = !quoted
    } else if (!quoted && (c === '\n' || c === '\r')) break
    else if (!quoted && c === ',') commas++
    else if (!quoted && c === '\t') tabs++
  }
  if (commas && tabs) fail(1, '分隔符不明确')
  const delimiter = tabs ? '\t' : ','
  const records: { cells: string[]; line: number }[] = []
  let cells: string[] = [],
    field = '',
    line = 1,
    start = 1,
    state: 'start' | 'plain' | 'quoted' | 'closed' = 'start'
  const finishField = () => {
    cells.push(field)
    field = ''
    state = 'start'
  }
  const finishRecord = () => {
    finishField()
    records.push({ cells, line: start })
    cells = []
  }
  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (state === 'quoted') {
      if (c === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i++
        } else state = 'closed'
      } else if (c === '\r' || c === '\n') {
        if (c === '\r' && input[i + 1] === '\n') i++
        field += '\n'
        line++
      } else field += c
    } else if (c === delimiter) finishField()
    else if (c === '\r' || c === '\n') {
      if (c === '\r' && input[i + 1] === '\n') i++
      finishRecord()
      line++
      start = line
    } else if (c === '"') {
      if (state !== 'start') fail(line, '引号位置无效')
      state = 'quoted'
    } else {
      if (state === 'closed') fail(line, '引号后存在多余字符')
      if ((delimiter === ',' && c === '\t') || (delimiter === '\t' && c === ',' && state === 'start')) {
        // A comma is a valid unquoted TSV cell character; tabs in CSV are not.
        if (delimiter === ',') fail(line, '分隔符不一致')
      }
      field += c
      state = 'plain'
    }
  }
  if (state === 'quoted') fail(start, '引号未闭合')
  if (cells.length || field || state !== 'start') finishRecord()
  return records
}

function textValue(value: string, max: number, label: string, line: number): string {
  const result = value.trim()
  if (!result || Array.from(result).length > max || /[\r\n\t]/.test(result))
    fail(line, `${label}须为 1..${max} 个字符且不能包含换行或制表符`)
  return result
}
function amountValue(value: string, line: number): number {
  const s = value.trim().replace(/^[¥￥]\s*/, '')
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) fail(line, '金额必须是非负数且最多两位小数')
  const amount = Number(s)
  if (!Number.isFinite(amount) || amount > 9999999) fail(line, '金额不能超过 9999999')
  return amount
}
function includedValue(value: string, line: number): boolean {
  const s = value.trim().toLowerCase()
  if (['true', '1', 'yes', 'y', '是', '计入', '✓', '✔'].includes(s)) return true
  if (['false', '0', 'no', 'n', '否', '不计入', '×'].includes(s)) return false
  return fail(line, '计入列须为是/否或 true/false')
}

export function parseLedgerTable(source: string): LedgerRow[] {
  const records = readRecords(source)
  if (!records.length) fail(1, '表格不能为空')
  const first = records[0].cells.map((x) => x.trim().toLowerCase())
  const isHeader =
    first.some((x) => Object.hasOwn(aliases, x)) && !/^[¥￥]?\s*\d+(?:\.\d{1,2})?$/.test(first[1] ?? '')
  let columns: Column[]
  if (isHeader) {
    columns = first.map((x) =>
      Object.hasOwn(aliases, x) ? aliases[x] : fail(records[0].line, `未知表头“${x}”`),
    )
    if (new Set(columns).size !== columns.length) fail(records[0].line, '表头列重复')
    if (!columns.includes('name') || !columns.includes('amount'))
      fail(records[0].line, '表头必须包含名称和金额')
    records.shift()
    if (!records.length) fail(2, '表格没有数据行')
  } else {
    columns = ['name', 'amount', 'category', 'included']
  }
  if (records.length > 16) fail(records[16].line, '最多导入 16 行')
  const ids = new Set<string>()
  return records.map(({ cells, line }, index) => {
    if (isHeader ? cells.length !== columns.length : cells.length < 2 || cells.length > 4)
      fail(line, '列数不匹配')
    const data: Partial<Record<Column, string>> = {}
    cells.forEach((cell, i) => {
      data[columns[i]] = cell
    })
    const id = data.id === undefined ? `row${index + 1}` : data.id.trim()
    if (!/^[a-z][a-z0-9_]{0,23}$/.test(id) || ids.has(id)) fail(line, '编号无效或重复')
    ids.add(id)
    return {
      id,
      name: textValue(data.name ?? '', 32, '名称', line),
      amount: amountValue(data.amount ?? '', line),
      category: data.category === undefined ? '其他' : textValue(data.category, 18, '类别', line),
      included: data.included === undefined ? true : includedValue(data.included, line),
    }
  })
}

type TaskColumn = 'id' | 'name' | 'urgency' | 'tags' | 'done'
const taskAliases: Record<string, TaskColumn> = {
  id: 'id',
  编号: 'id',
  标识: 'id',
  name: 'name',
  task: 'name',
  名称: 'name',
  待办: 'name',
  任务: 'name',
  urgency: 'urgency',
  priority: 'urgency',
  紧急度: 'urgency',
  优先级: 'urgency',
  tags: 'tags',
  tag: 'tags',
  标签: 'tags',
  done: 'done',
  completed: 'done',
  完成: 'done',
  是否完成: 'done',
}

/** Parse a task list without touching the active workspace. The caller checks
 * the combined desk capacity when applying it to a particular application. */
export function parseTaskTable(source: string): HabitatSpec['tasks'] {
  const records = readRecords(source)
  if (!records.length) fail(1, '表格不能为空')
  const first = records[0].cells.map((x) => x.trim().toLowerCase())
  const isHeader =
    first.some((x) => Object.hasOwn(taskAliases, x)) && !(first.length > 1 && /^[123]$/.test(first[1]))
  let columns: TaskColumn[]
  if (isHeader) {
    columns = first.map((x) =>
      Object.hasOwn(taskAliases, x) ? taskAliases[x] : fail(records[0].line, `未知表头“${x}”`),
    )
    if (new Set(columns).size !== columns.length) fail(records[0].line, '表头列重复')
    if (!columns.includes('name')) fail(records[0].line, '表头必须包含名称')
    records.shift()
    if (!records.length) fail(2, '表格没有数据行')
  } else columns = ['name', 'urgency', 'tags', 'done']
  if (records.length > 12) fail(records[12].line, '最多导入 12 行待办')
  const ids = new Set<string>()
  return records.map(({ cells, line }, index) => {
    if (isHeader ? cells.length !== columns.length : cells.length < 1 || cells.length > 4)
      fail(line, '列数不匹配')
    const data: Partial<Record<TaskColumn, string>> = {}
    cells.forEach((cell, i) => {
      data[columns[i]] = cell
    })
    const id = data.id === undefined ? `task${index + 1}` : data.id.trim()
    if (!/^[a-z][a-z0-9_]{0,23}$/.test(id) || ids.has(id)) fail(line, '编号无效或重复')
    ids.add(id)
    const name = textValue(data.name ?? '', 32, '名称', line)
    // The declaration schema uses UTF-16 string length and rejects all controls.
    if (name.length > 32 || /[\x00-\x1f\x7f]/.test(name)) fail(line, '名称无效')
    const urgencyValue = (data.urgency ?? '').trim()
    if (urgencyValue && !/^[123]$/.test(urgencyValue)) fail(line, '紧急度须为 1、2 或 3')
    const urgency = Number(urgencyValue || '2') as 1 | 2 | 3
    const tags = (data.tags ?? '').trim()
      ? data.tags!.split('|').map((tag) => textValue(tag, 16, '标签', line))
      : []
    if (tags.length > 6 || tags.some((tag) => tag.length > 16 || /[\x00-\x1f\x7f]/.test(tag)))
      fail(line, '标签最多 6 个，每个不超过 16 个字符且不能包含控制字符')
    const doneValue = (data.done ?? '').trim().toLowerCase()
    let done = false
    if (doneValue) {
      if (['true', '1', 'yes', 'y', '是', '完成', '已完成', '✓', '✔'].includes(doneValue)) done = true
      else if (!['false', '0', 'no', 'n', '否', '未完成', '×'].includes(doneValue))
        fail(line, '完成列须为是/否或 true/false')
    }
    return { id, name, urgency, tags, done }
  })
}

export function writeLedgerTable(rows: readonly LedgerRow[]): string {
  if (!rows.length || rows.length > 16) fail(1, '表格须包含 1..16 行')
  const escape = (value: string) =>
    /[",\r\n\t]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
  const lines = rows.map((row, i) => {
    const line = i + 2
    if (
      typeof row.amount !== 'number' ||
      !Number.isFinite(row.amount) ||
      row.amount < 0 ||
      row.amount > 9999999 ||
      Math.abs(row.amount * 100 - Math.round(row.amount * 100)) > 1e-7
    )
      fail(line, '金额必须是非负数且最多两位小数')
    if (typeof row.included !== 'boolean') fail(line, '计入列无效')
    if (typeof row.id !== 'string' || typeof row.name !== 'string' || typeof row.category !== 'string')
      fail(line, '文本列无效')
    if (
      row.name !== row.name.trim() ||
      row.category !== row.category.trim() ||
      row.id !== row.id.trim()
    )
      fail(line, '文本首尾不能有空白')
    return [row.id, row.name, row.amount.toFixed(2), row.category, String(row.included)]
      .map(escape)
      .join(',')
  })
  const result = ['id,name,amount,category,included', ...lines].join('\r\n')
  parseLedgerTable(result)
  return result
}
