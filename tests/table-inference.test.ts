import test from 'node:test'
import assert from 'node:assert/strict'
import { inferTable, readTableHeaders } from '../src/composer/table-inference'
import { parseLedgerTable, parseTaskTable } from '../src/composer/habitat-table'

test('infers an unfamiliar multilingual TSV with status, priority and ignored columns', () => {
  const result = inferTable(
    '\ufeff设备\t库存\t分组\t状态\t优先级\t备注\n"镜头,广角"\t2.5\t器材\t进行中\t高\t自用\n支架\t3\t器材\t已完成\t低\t备用',
  )
  assert.deepEqual(result.headers, ['设备', '库存', '分组', '状态', '优先级', '备注'])
  assert.deepEqual(result.mapping.ignoredColumns, [5])
  assert.equal(result.ledger[0].name, '镜头,广角')
  assert.equal(result.ledger[1].included, false)
  assert.equal(result.preview.total, 5.5)
  assert.equal(result.preview.includedTotal, 2.5)
  assert.equal(result.budget, 3)
  assert.equal(result.preview.unit, '单位')
  assert.deepEqual(result.preview.objects[0].priorities, ['高'])
})

test('maps task status and priority, with manual overrides and thresholds', () => {
  const source =
    'Ticket,Phase,Rank,Area,Code\n"Design, check",open,high,North,101\nReview,completed,low,South,102'
  const result = inferTable(source, {
    titleColumn: 0,
    statusColumn: 1,
    priorityColumn: 2,
    groupColumn: 3,
    measureColumn: null,
    threshold: 7,
    unit: '任务',
  })
  assert.deepEqual(
    result.tasks.map(({ name, done, urgency, tags }) => ({ name, done, urgency, tags })),
    [
      { name: 'Design, check', done: false, urgency: 3, tags: ['North'] },
      { name: 'Review', done: true, urgency: 1, tags: ['South'] },
    ],
  )
  assert.equal(result.preview.includedTotal, 1)
  assert.equal(result.budget, 7)
  assert.deepEqual(result.mapping.ignoredColumns, [4])
})

test('compresses deterministically and conserves both total and included total', () => {
  const rows = Array.from(
    { length: 25 },
    (_, i) => `记录${i},${i + 1},组${i},${i % 2 ? '完成' : '待办'}`,
  )
  const input = ['名称,点数,分组,状态', ...rows].join('\n')
  const result = inferTable(input)
  assert.deepEqual(result, inferTable(input))
  assert.ok(result.ledger.length <= 16)
  assert.equal(result.preview.total, 325)
  assert.equal(result.preview.includedTotal, 169)
  assert.equal(
    result.ledger.reduce((n, r) => n + r.amount, 0),
    325,
  )
  assert.equal(
    result.ledger.filter((r) => r.included).reduce((n, r) => n + r.amount, 0),
    169,
  )
  assert.equal(result.preview.objects.flatMap((o) => o.sourceLines).length, 25)
})

test('rejects malformed, ambiguous, unmeaningful and oversize inputs without weakening strict imports', () => {
  assert.throws(() => inferTable('名称,金额\n"bad,2'), /引号/)
  assert.throws(() => inferTable('名称,金额\na,2,extra'), /列数/)
  assert.throws(() => inferTable('名称,金额\na,-2'), /非负/)
  assert.equal(inferTable('名称,金额\na,0').budget, 1)
  assert.throws(() => inferTable('名称,状态\na,maybe'), /无法解释状态/)
  assert.throws(() => inferTable('名称,金额\na,1', { threshold: 0 }), /阈值/)
  assert.throws(() => inferTable('名称,金额\na,1', { unit: 'a'.repeat(13) }), /单位/)
  assert.throws(() => inferTable('名称,金额\na,1', { titleColumn: 1, measureColumn: 1 }), /多个作用/)
  assert.throws(() => inferTable(['名称,金额', ...Array(1001).fill('a,1')].join('\n')), /1000/)
  assert.throws(() => parseLedgerTable('名称,金额,陌生\na,1,x'), /未知表头/)
  assert.throws(() => parseTaskTable('名称,陌生\na,x'), /未知表头/)
})

test('does not infer an identifier as a numeric measure', () => {
  assert.throws(() => inferTable('Asset,ID\nCamera,123\nStand,456'), /无法识别/)
})

test('retains explicit currency symbols and refuses incompatible symbols', () => {
  assert.equal(inferTable('名称,金额\n笔,¥2').preview.unit, '¥')
  assert.throws(() => inferTable('名称,金额\n笔,¥2\n纸,$3'), /不同货币符号/)
})

test('infers reversed unfamiliar columns by distributions, excluding identifier and priority from measures', () => {
  const s =
    '序号,层级,阶段,泳道,主题,规模\n101,P0,blocked,红,画稿,5\n102,P1,open,蓝,审查,7\n103,P2,done,红,发布,9'
  const v = inferTable(s)
  assert.deepEqual(
    [
      v.mapping.titleColumn,
      v.mapping.measureColumn,
      v.mapping.groupColumn,
      v.mapping.statusColumn,
      v.mapping.priorityColumn,
    ],
    [4, 5, 3, 2, 1],
  )
  assert.equal(v.preview.includedTotal, 12)
  assert.deepEqual(
    v.tasks.map((t) => [t.name, t.urgency]),
    [['画稿', 3]],
  )
  assert.equal(v.preview.objectCount, 4)
})

test('count ledger agrees with preview when there is no measure, including compressed rows', () => {
  const s = [
    '项目,状态,优先级',
    ...Array.from(
      { length: 25 },
      (_, i) => `任务${i},${i % 2 ? '完成' : '待办'},${i % 3 ? '低' : '高'}`,
    ),
  ].join('\n')
  const v = inferTable(s)
  assert.ok(v.ledger.length + v.tasks.length <= 16)
  assert.equal(
    v.ledger.reduce((sum, r) => sum + r.amount, 0),
    25,
  )
  assert.equal(
    v.ledger.filter((r) => r.included).reduce((sum, r) => sum + r.amount, 0),
    v.preview.includedTotal,
  )
  assert.deepEqual(
    v.preview.objects
      .filter((o) => o.kind === 'ledger')
      .flatMap((o) => o.sourceLines)
      .sort((a, b) => a - b),
    Array.from({ length: 25 }, (_, i) => i + 2),
  )
  assert.equal(
    v.preview.objects.filter((o) => o.kind === 'task').flatMap((o) => o.sourceLines).length,
    25,
  )
})

test('uses units from labels, supports zero totals, and rounds automatic threshold exactly', () => {
  for (const [header, unit] of [
    ['故事点', '故事点'],
    ['工时', '小时'],
    ['时长(min)', 'min'],
    ['库存(件)', '件'],
  ]) {
    const v = inferTable(`名称,${header}\na,0.05`)
    assert.equal(v.preview.unit, unit)
    assert.equal(v.preview.threshold, 1)
  }
  assert.equal(inferTable('名称,金额\na,1.05').budget, 1.26)
  assert.equal(inferTable('名称,金额\na,0').preview.total, 0)
})

test('enforces UTF-8 byte limit and control characters and exposes headers after inference errors', () => {
  assert.throws(() => inferTable(`名称,金额\na,1\n${'中'.repeat(66667)}`), /200000 字节/)
  assert.throws(() => inferTable('名称,金额\na,1\u0001'), /控制字符/)
  const invalid = '标题,阶段\na,未知'
  assert.throws(() => inferTable(invalid))
  assert.deepEqual(readTableHeaders(invalid), ['标题', '阶段'])
})

test('explicit selections take priority over recognized header names', () => {
  const v = inferTable('名称,状态,金额\n作品,标题,5\n工作,另一个标题,8', {
    titleColumn: 1,
    statusColumn: null,
  })
  assert.equal(v.mapping.titleColumn, 1)
  assert.equal(v.mapping.statusColumn, null)
  assert.deepEqual(
    v.ledger.map((r) => r.name),
    ['标题', '另一个标题'],
  )
})

test('honors separate blocked and completion columns and records truthful mixed group summaries', () => {
  const rows = Array.from(
    { length: 20 },
    (_, i) => `事项${i},${i + 1},${i === 0 ? '完成' : '待办'},${i < 2 ? '是' : '否'},组${i}`,
  )
  const v = inferTable(['名称,故事点,状态,是否阻塞,类别', ...rows].join('\n'))
  assert.equal(v.mapping.blockedColumn, 3)
  assert.ok(v.ledger.length + v.tasks.length <= 16)
  assert.equal(v.preview.includedTotal, 209)
  assert.equal(v.tasks.length, 1)
  assert.equal(v.tasks[0].urgency, 3)
  assert.deepEqual(v.preview.objects.find((o) => o.kind === 'task')?.sourceNames, ['事项1'])
  const mixed = v.preview.objects.find((o) => o.kind === 'ledger' && o.group === '混合')!
  assert.equal(mixed.rowCount, mixed.sourceLines.length)
  assert.equal(mixed.rowCount, mixed.sourceNames.length)
  assert.ok(mixed.groups.length > 1)
})

test('reads Markdown and small numeric measures, never misuses a code column', () => {
  const input =
    '| ProductCode | 曲名 | 小节 |\n| :--- | --- | ---: |\n| 301 | 晨 | 2 |\n| 587 | 暮 | 3 |'
  const v = inferTable(input)
  assert.equal(v.preview.total, 5)
  assert.equal(v.mapping.measureColumn, 2)
  assert.deepEqual(
    v.preview.objects.map((o) => o.sourceLines),
    [[3], [4]],
  )
  assert.throws(() => inferTable('项目,金额\n伞,4', { threshold: NaN }))
  assert.equal(inferTable('项目,金额\n伞,9999999').budget, 9999999)
})
