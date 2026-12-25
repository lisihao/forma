import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseLedgerTable, parseTaskTable, writeLedgerTable } from '../src/composer/habitat-table'

test('imports reordered Chinese CSV and spreadsheet TSV with cents', () => {
  assert.deepEqual(parseLedgerTable('\ufeff类别,计入,金额,名称\r\n娱乐,否,￥6800.09,"相机,复古"\r\n'), [
    { id: 'row1', name: '相机,复古', amount: 6800.09, included: false, category: '娱乐' },
  ])
  assert.deepEqual(parseLedgerTable('名称\t金额\t类别\t计入\n午餐\t12.01\t餐饮\t是'), [
    { id: 'row1', name: '午餐', amount: 12.01, included: true, category: '餐饮' },
  ])
  assert.deepEqual(parseLedgerTable('item,1.50\n书,2.01,阅读'), [
    { id: 'row1', name: 'item', amount: 1.5, category: '其他', included: true },
    { id: 'row2', name: '书', amount: 2.01, category: '阅读', included: true },
  ])
})

test('round trips ids, quoted strings, included and exact cents', () => {
  const rows = [
    { id: 'camera_1', name: '相机 "旧款", A', amount: 9999998.99, category: '娱乐', included: false },
    { id: 'row2', name: '书', amount: 0.01, category: '阅读', included: true },
  ]
  assert.deepEqual(parseLedgerTable(writeLedgerTable(rows)), rows)
})

test('rejects malformed and ambiguous rows with line numbers', () => {
  for (const source of [
    '',
    '名称,金额,未知\na,1,x',
    '名称,金额,金额\na,1,2',
    '名称,金额\na,1,extra',
    'a,-1',
    'a,1.001',
    'a,10000000',
    'a,1,',
    'a,1,分类,maybe',
    'a,1\n"unclosed,2',
    'a,1\n"x"junk,2',
    'a,1\n',
    '名称,金额\n',
    'id,name,amount\na,x,1\na,y,2',
    'id,name,amount\nBad,x,1',
    Array.from({ length: 17 }, (_, i) => `item${i},1`).join('\n'),
    `${'a'.repeat(33)},1`,
    `a,1,${'c'.repeat(19)}`,
  ]) {
    if (source === 'a,1\n') {
      assert.equal(parseLedgerTable(source).length, 1)
      continue
    }
    assert.throws(() => parseLedgerTable(source), /第 \d+ 行/, source)
  }
  assert.throws(() => parseLedgerTable('a,1\nb,-1'), /第 2 行/)
  assert.throws(() => parseLedgerTable('name,amount,constructor\na,1,2'), /未知表头/)
})

test('refuses to export data that cannot be reimported without loss', () => {
  const row = { id: 'a', name: 'a', amount: 1, category: 'c', included: true }
  for (const bad of [
    { ...row, amount: 1.001 },
    { ...row, amount: -1 },
    { ...row, name: ' a' },
    { ...row, id: 'A' },
  ]) {
    assert.throws(() => writeLedgerTable([bad]), /第 \d+ 行/)
  }
  assert.throws(() => writeLedgerTable([row, row]), /重复/)
})

test('imports tasks from reordered Chinese CSV and English spreadsheet TSV', () => {
  assert.deepEqual(
    parseTaskTable('\ufeff完成,标签,名称,紧急度,编号\r\n是,出版|设计,"绘制,封面",3,cover\r\n'),
    [{ id: 'cover', name: '绘制,封面', urgency: 3, tags: ['出版', '设计'], done: true }],
  )
  assert.deepEqual(parseTaskTable('name\turgency\ttags\tdone\n校对书稿\t2\t出版\tfalse'), [
    { id: 'task1', name: '校对书稿', urgency: 2, tags: ['出版'], done: false },
  ])
  assert.deepEqual(parseTaskTable('校对书稿\n绘制封面,3,出版|设计,已完成\n寄送样片,,,否'), [
    { id: 'task1', name: '校对书稿', urgency: 2, tags: [], done: false },
    { id: 'task2', name: '绘制封面', urgency: 3, tags: ['出版', '设计'], done: true },
    { id: 'task3', name: '寄送样片', urgency: 2, tags: [], done: false },
  ])
})

test('rejects malformed task tables with their offending line', () => {
  for (const source of [
    '',
    '名称,紧急度,未知\na,2,x',
    '名称,名称\na,b',
    '紧急度,完成\n2,否',
    '名称\n',
    'a,4',
    'a,1.5',
    'a,2,one||two',
    'a,2,one|two|three|four|five|six|seven',
    'a,2,one,perhaps',
    'a,2\n"unclosed,3',
    'id,name\na,x\na,y',
    'id,name\nBad,x',
    Array.from({ length: 13 }, (_, i) => `任务${i}`).join('\n'),
    `${'a'.repeat(33)},1`,
    `a,1,${'x'.repeat(17)}`,
    `a,1,${'😀'.repeat(9)}`,
    `a\u0000b,1`,
  ])
    assert.throws(() => parseTaskTable(source), /第 \d+ 行/, source)
  assert.throws(() => parseTaskTable('a,1\nb,4'), /第 2 行/)
})
