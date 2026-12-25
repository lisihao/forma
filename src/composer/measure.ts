import type { Blueprint } from './scene'

export const distanceFormula = (metric?: 'grid' | 'straight') =>
  metric === 'grid' ? 'abs(xA-xB)+abs(zA-zB)' : 'hypot(xA-xB,zA-zB)'

/** Client and verifier agree only on the binding. The displayed preview uses
 * the visible mesh, the committed value comes from Workspace measurements. */
export function measureLink(plan: Blueprint, text: string): Blueprint {
  const t = text.normalize('NFKC').trim(),
    p = structuredClone(plan)
  if (/^(?:移除|取消|去掉|删除)(?:距离|测距|连线|距离线|测距线)$/.test(t)) {
    if (!p.link) throw Error('还没有安装测距线')
    delete p.link
    return p
  }
  if (/不要|而非|不是|除去|不再|每米|面积|深度|周长|半径|路线|最短路|重叠|付款|费用/.test(t))
    throw Error('请只指定两个要测量的物件和中心间距条件')
  const parts = t
    .split(/[,。;！!]/)
    .map((c) => c.trim())
    .filter(Boolean)
  const first = parts.shift() ?? ''
  if (!/距离|间距|测距|连线|相距/.test(first)) throw Error('请指定要测量的间距')
  const names = plan.items.map((i) => i.name).sort((a, b) => b.length - a.length)
  const present: string[] = []
  for (let at = 0; at < first.length;) {
    const name = names.find((n) => first.startsWith(n, at))
    if (name) {
      present.push(name)
      at += name.length
    } else at++
  }
  if (present.length !== 2 || present[0] === present[1])
    throw Error('请同时指定两个不同的物件，例如“测量北岸和云港的中心距离”')
  const metric = /直角|网格|曼哈顿/.test(first) ? 'grid' : 'straight'
  const link: NonNullable<Blueprint['link']> = { from: present[0], to: present[1], metric }
  if (/\d+(?:\.\d+)?\s*(厘米|米|cm|m)/i.test(first)) throw Error('请用逗号隔开测距要求和阈值条件')
  for (const clause of parts) {
    const match = clause.match(
      /^(?:(?:中心)?(?:间距|距离))?(低于|小于|少于|不足|超过|大于|高于|不低于|不小于|不得小于|至少|不大于|不超过|最多)\s*(\d+(?:\.\d+)?)\s*(厘米|米|cm|m)(?:时|就|的)?(标红|变红|预警|拒绝移动|禁止移动|不允许移动)?$/i,
    )
    if (!match) throw Error('距离条件请标明动作和单位，例如“小于 2 米标红”')
    const [, rel, raw, unit, action] = match
    const value = Number(raw) * (/^(?:米|m)$/i.test(unit) ? 100 : 1)
    if (value <= 0 || value > 1e5) throw Error('请核对距离范围')
    const minimum = /^(不低于|不小于|不得小于|至少)$/.test(rel),
      maximum = /^(不大于|不超过|最多)$/.test(rel)
    const less = /低于|小于|少于|不足/.test(rel)
    if (!action && !minimum && !maximum) throw Error('需要指定达到阈值后标红还是拒绝移动')
    if (action && /标红|变红|预警/.test(action)) {
      if (link.alert || rel === '不得小于') throw Error('每条线只支持一条明确的标红条件')
      link.alert = { op: minimum ? '>=' : maximum ? '<=' : less ? '<' : '>', value }
    } else {
      if (link.block || (action && (minimum || maximum))) throw Error('每条线只支持一条明确的距离限制')
      link.block = { op: minimum ? '<' : maximum ? '>' : less ? '<' : '>', value }
    }
  }
  p.link = link
  return p
}
