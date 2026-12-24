import { Check } from 'lucide'
import { maxWorldItems, type WorldPlan } from '../composer/world-plan'
import { button, close, el, entry, sheet } from './controls'

const surfaces = {
  sofa: '布艺沙发',
  table: '矮桌',
  shelf: '置物架',
  bench: '长凳',
  console: '唱机和音箱',
  plinth: '展台',
  lamp: '摄影灯',
}
const zones = {
  auto: '自动排列',
  left: '左侧',
  right: '右侧',
  center: '居中',
  front: '前方',
  back: '后方',
}
const policies = { deny: '超额时拒绝加入购物篮', warn: '超额时提醒', none: '不设拦截或提醒' }
type Target = { item: number } | { guide: true } | { room: true } | { add: keyof typeof surfaces }

function values(label: string, value: number | string, set: (v: string) => void) {
  const wrap = el('label', label, 'roomField')
  const input = el('input')
  input.type = typeof value === 'number' ? 'number' : 'text'
  if (typeof value === 'number') {
    input.min = '0'
    input.step = 'any'
    input.required = true
  } else input.maxLength = 48
  input.value = String(value)
  input.oninput = () => set(input.value)
  wrap.append(input)
  return wrap
}
function choice<K extends string>(
  label: string,
  all: Record<K, string>,
  value: K,
  set: (v: K) => void,
) {
  const wrap = el('label', label, 'roomField')
  const select = el('select')
  for (const key of Object.keys(all) as K[]) {
    const option = el('option', all[key])
    option.value = key
    select.append(option)
  }
  select.value = value
  select.onchange = () => set(select.value as K)
  wrap.append(select)
  return wrap
}

/** Review one binding in context. The original receipt stays intact. */
export function reviewWorldPlan(plan: WorldPlan, save: (next: WorldPlan) => void, target?: Target) {
  if (!target) {
    sheet(
      '核对空间',
      el('p', '点物件可改名称、价格、模型和位置，或从草案移除。所有修改都在本机重新试算。', 'note'),
      ...plan.items.map((item, i) =>
        entry(
          item.name,
          [
            surfaces[item.asset],
            zones[item.zone],
            item.priceYuan ? '¥' + item.priceYuan : '仅展示',
          ].join(' · '),
          () => reviewWorldPlan(plan, save, { item: i }),
        ),
      ),
      ...(plan.items.length < maxWorldItems
        ? [
            entry('补充物件', '从已有模型中选择，重新计算布局', () => {
              sheet(
                '选择外观资源',
                ...(Object.keys(surfaces) as (keyof typeof surfaces)[]).map((asset) =>
                  button(
                    surfaces[asset],
                    () => reviewWorldPlan(plan, save, { add: asset }),
                    undefined,
                    'action-row',
                  ),
                ),
              )
            }),
          ]
        : []),
      entry(plan.guideName || plan.guideRole || '未设置人物', '姓名与身份', () =>
        reviewWorldPlan(plan, save, { guide: true }),
      ),
      entry(
        '房间与规则',
        [
          policies[plan.policy],
          plan.intervalSec ? '每 ' + plan.intervalSec + ' 秒巡检' : '不巡检',
        ].join(' · '),
        () => reviewWorldPlan(plan, save, { room: true }),
      ),
    )
    return
  }
  const draft = structuredClone(plan)
  const form = el('form', undefined, 'roomReview')
  if ('item' in target || 'add' in target) {
    if ('add' in target) {
      if (draft.items.length >= maxWorldItems) throw Error('物件数量已达到上限')
      draft.items.push({ name: surfaces[target.add], asset: target.add, priceYuan: 0, zone: 'auto' })
    }
    const index = 'item' in target ? target.item : draft.items.length - 1
    const item = draft.items[index]
    if (!item) throw Error('当前草案里没有这个物件')
    form.append(
      values('物件名称', item.name, (v) => (item.name = v)),
      values('价格（元，0 表示仅展示）', item.priceYuan, (v) => (item.priceYuan = Number(v))),
      choice('外观资源', surfaces, item.asset, (v) => (item.asset = v)),
      choice('建议方位', zones, item.zone, (v) => (item.zone = v)),
    )
    if ('item' in target && plan.items.length > 1)
      form.append(
        button('从草案移除', () => {
          save({ ...plan, items: plan.items.filter((_, i) => i !== index) })
          close()
        }),
      )
  } else if ('guide' in target) {
    form.append(
      values('人物姓名', draft.guideName, (v) => (draft.guideName = v)),
      values('身份', draft.guideRole, (v) => (draft.guideRole = v)),
      el('p', '姓名和身份都留空时，预览中不出现人物。', 'note'),
    )
  } else {
    form.append(
      values('房间宽度（米）', draft.widthM, (v) => (draft.widthM = Number(v))),
      values('房间深度（米）', draft.depthM, (v) => (draft.depthM = Number(v))),
      values('预算（元）', draft.budgetYuan, (v) => (draft.budgetYuan = Number(v))),
      choice('预算规则', policies, draft.policy, (v) => (draft.policy = v)),
      choice(
        '点击物件',
        { toggle: '切换选中状态', none: '仅查看' },
        draft.click,
        (v) => (draft.click = v),
      ),
      values(
        '通道巡检间隔（秒，0 表示关闭）',
        draft.intervalSec,
        (v) => (draft.intervalSec = Number(v)),
      ),
    )
  }
  const submit = button(
    '重新预览',
    () => {
      if (!form.reportValidity()) return
      save(draft)
      close()
    },
    Check,
    'primary',
  )
  form.onsubmit = (e) => {
    e.preventDefault()
    submit.click()
  }
  form.append(submit)
  sheet('add' in target ? '补充物件' : '调整草案', form)
}
