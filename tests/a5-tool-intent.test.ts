import test from 'node:test'
import assert from 'node:assert/strict'
import { readToolIntent, reviewToolIntent } from '../src/spatial/tool-intent'

const main = '每次移动家具后，如果通道通畅，把最近三个不同布局保存在墙上，点击可恢复'
const discount = '购物篮变化时，在墙上显示总价打八五折后的金额（元）'
const propose = '移动后如果挡路，在地上建议额外让出10厘米的最近位置'
test('independent composable grammar parses actual three scenarios', () => {
  assert.deepEqual(readToolIntent(main), {
    title: '最近布局',
    event: 'move',
    when: 'clear == 1',
    action: 'remember',
    value: '0',
    unit: '',
    limit: 3,
    anchor: 'wall',
  })
  assert.deepEqual(readToolIntent(discount), {
    title: '实时计算',
    event: 'basket',
    when: '1',
    action: 'show',
    value: 'total * 0.85',
    unit: '元',
    limit: 1,
    anchor: 'wall',
  })
  assert.deepEqual(readToolIntent(propose), {
    title: '安全位置',
    event: 'move',
    when: 'clear == 0',
    action: 'propose',
    value: '10',
    unit: 'cm',
    limit: 1,
    anchor: 'floor',
  })
})
test('recognizes different Chinese numbers, events, formulas and anchors', () => {
  assert.equal(readToolIntent('每次旋转家具后把最近两种不同布局记录在物体上点击恢复').limit, 2)
  assert.equal(readToolIntent('购物车更新时在墙上显示总价打九五折的价格').value, 'total * 0.95')
  assert.equal(readToolIntent('购物篮变化时在墙上显示总价打七折后的金额').value, 'total * 0.7')
  assert.equal(readToolIntent('购物篮变化时在墙上显示总价打八点五折后的金额').value, 'total * 0.85')
  assert.equal(readToolIntent('任意变化时在墙上显示占地面积平方米').value, 'width * depth / 10000')
  assert.equal(readToolIntent('购物篮变化时在墙上显示预算减去价格').value, 'budget - price')
  assert.equal(readToolIntent('购物篮变化时在墙上显示清单总价').value, 'total')
  assert.equal(readToolIntent('移动部件后在地上建议最近安全位置').event, 'drop')
  assert.equal(
    readToolIntent('移动家具后如果通道余量小于10厘米在地上建议最近安全位置').when,
    'margin < 10',
  )
  assert.equal(
    readToolIntent('购物篮变化时如果商品价格高于单件预算在墙上显示总价').when,
    'price > budget',
  )
})
test('unknown conditions, compound actions and unsupported measurement are rejected', () => {
  for (const p of [
    '移动家具后如果距离桌子十厘米把最近三个布局保存在墙上',
    '移动后在墙上记住最近三个布局并显示总价',
    '移动后在墙上显示家具重量',
    '移动后在墙上显示总价并下单',
    '移动后在墙上保存最近七个布局',
    '移动后在墙上显示预算差额',
    '移动后在地上建议',
    '移动后如果通道余量小于一百二厘米在地上建议最近位置',
  ])
    assert.throws(() => readToolIntent(p))
})
test('review finds model errors and tests equivalent formulas', () => {
  const m = readToolIntent(main)
  assert.equal(reviewToolIntent(main, { ...m, title: '布局记忆工具' }).kind, 'checked')
  assert.equal(reviewToolIntent(main, { ...m, when: 'clear == 1 && items >= 3' }).kind, 'conflict')
  assert.equal(reviewToolIntent(main, { ...m, when: 'clear == 0' }).kind, 'conflict')
  assert.equal(reviewToolIntent(main, { ...m, limit: 2 }).kind, 'conflict')
  const d = readToolIntent(discount)
  assert.equal(reviewToolIntent(discount, { ...d, value: 'total * 85 / 100' }).kind, 'checked')
  assert.equal(reviewToolIntent(discount, { ...d, value: 'total * 0.8' }).kind, 'conflict')
  assert.equal(reviewToolIntent(discount, { ...d, when: 'clear == 0' }).kind, 'conflict')
  assert.equal(reviewToolIntent(discount, { ...d, when: 'count != 10000' }).kind, 'conflict')
  assert.equal(reviewToolIntent(discount, { ...d, event: 'move' }).kind, 'conflict')
  assert.equal(reviewToolIntent(discount, { ...d, anchor: 'floor' }).kind, 'conflict')
  assert.equal(reviewToolIntent('移动后如果重量超过十斤在墙上显示总价', d).kind, 'conflict')
  assert.equal(reviewToolIntent('移动后在墙上显示家具重量', d).kind, 'unverified')
  assert.equal(reviewToolIntent('移动后在墙上显示总价并购买', d).kind, 'conflict')
})
