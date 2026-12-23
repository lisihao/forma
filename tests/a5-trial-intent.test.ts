import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readTrialIntent } from '../src/spatial/trial-intent'
import { readToolIntent } from '../src/spatial/tool-intent'

test('website trial is a composable selection, budget and passage-width request', () => {
  const lead = '帮我把这个网站上所有适合我客厅的沙发放进来，让我试试不同的摆放方式。'
  assert.deepEqual(readTrialIntent(lead + '超过两万元的放到旁边，挡住通道的标红。'), {
    budgetFen: 2000000,
  })
  assert.deepEqual(readTrialIntent('请把所有放得下的家具都放进来，走道至少1.2米，预算一万。'), {
    clearance: 1.2,
    budgetFen: 1000000,
  })
  assert.deepEqual(readTrialIntent('全部商品试摆，预算6999.95元，通道留九十厘米'), {
    clearance: 0.9,
    budgetFen: 699995,
  })
  assert.deepEqual(readTrialIntent('把所有沙发都放进来'), {})
  assert.deepEqual(readTrialIntent('全部商品试摆，超过3.5千的单独放'), { budgetFen: 350000 })
  assert.deepEqual(readTrialIntent('全部沙发试摆，预算12,000元'), { budgetFen: 1200000 })
  assert.throws(() => readTrialIntent('全部沙发试摆，预算1,2万元'), /数字/)
  assert.equal(readTrialIntent('全部商品试摆，预算1万，自动帮我付款'), undefined)
  assert.equal(readTrialIntent('全部商品试摆，通道窄一点'), undefined)
  assert.throws(() => readTrialIntent('全部商品试摆，预算1万，预算二万'), /预算/)
  assert.throws(() => readTrialIntent('全部商品试摆，通道留0厘米'), /宽度/)
})
test('the object placement of the area readout is distinct from the word for floor area', () => {
  const out = readToolIntent('每次移动部件后，如果通道通畅，在物件旁显示占地面积')
  assert.equal(out.anchor, 'object')
  assert.equal(out.event, 'drop')
  assert.equal(out.value, 'width * depth / 10000')
})
