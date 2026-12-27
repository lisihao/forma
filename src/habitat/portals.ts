import { ArrowRight, CloudRain, Sun } from 'lucide'
import { FutureBranchController } from '../composer/habitat-session'
import { measureOf, readHabitat, type HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { btn, byId, el, icon } from '../studio/controls'
import { amountText } from './layout'

function contents(view: HabitatView) {
  return [
    ...view.ledger.map((row) => ({
      key: 'entry/' + row.id,
      label: row.name,
      state: row.included ? '计入' : '移出',
      value: String(row.included),
      cost: amountText(view, row.amount),
    })),
    ...view.tasks.map((t) => ({
      key: 'task/' + t.id,
      label: t.name,
      state: view.projects ? (t.done ? '已完成' : '待办') : t.done ? '归架' : '在桌上',
      value: JSON.stringify([t.done, t.x, t.z]),
      cost: '',
    })),
  ]
}

/** There are always two windows. C is the edited destination, never a third
 * copy of the room. A branch undo restores the original plaque as well. */
export class PortalPair {
  readonly fork: FutureBranchController
  readonly views: [HabitatView, HabitatView]
  private readonly initial: string[]
  private readonly hybrids = new Map<number, Map<string, string>>()
  index: number
  key: string
  constructor(origin: StudioSession) {
    this.fork = new FutureBranchController(origin)
    const { branches } = this.fork
    this.views = [readHabitat(branches[0].session.current), readHabitat(branches[1].session.current)]
    this.initial = this.views.map((v) => JSON.stringify(v.spec))
    const present = readHabitat(origin.current)
    this.index = Number(this.initial[1] === JSON.stringify(present.spec))
    const target =
      present.projects?.flatMap((p) => p.atRisk)[0] ?? present.projects?.find((p) => p.next)?.next
    this.key = target
      ? 'task/' + target.id
      : present.focus
        ? 'entry/' + present.focus.id
        : (contents(present)[0]?.key ?? '')
  }
  get session() {
    return this.fork.branches[this.index].session
  }
  transfer(from: number, key: string) {
    if (!this.fork.transfer(from, key)) return false
    this.index = 1 - from
    this.key = key
    const next = readHabitat(this.session.current)
    const copy = contents(next).find((item) => item.key === key)!
    const history = this.hybrids.get(this.index) ?? new Map()
    history.set(key, copy.value)
    this.hybrids.set(this.index, history)
    return true
  }
  render() {
    const names = ['A', 'B']
    const data = this.views.map((_, i) => {
      const v = readHabitat(this.fork.branches[i].session.shown)
      this.views[i] = v
      const list = contents(v)
      const changed = this.initial[i] !== JSON.stringify(v.spec)
      const edited = changed && list.find((r) => this.hybrids.get(i)?.get(r.key) === r.value)
      if (edited) names[i] = this.hybrids.keys().next().value === i ? 'C' : 'D'
      const title = edited ? '合成未来' : changed ? '已调整' : this.fork.branches[i].title
      const plaque = btn('choice-' + i)
      const { facts: f, environment: sky } = v,
        labels = measureOf(v.spec)
      const badge = el('strong', names[i])
      const weather =
        (sky.weather ? '晴' : '雨') + (sky.fruitCount ? '，柿子 ' + sky.fruitCount + ' 颗' : '')
      const detail = f.over
        ? labels.over + ' ' + amountText(v, f.over)
        : labels.surplus + ' ' + amountText(v, f.surplus)
      const metrics = v.projects
        ? '任务 ' + f.completed + ' / ' + f.totalTasks + '　风险 ' + f.project_risks + ' 个项目'
        : labels.amount + ' ' + amountText(v, f.spent) + '　' + detail
      const heading = el('span', title, 'portal-title')
      const climate = el('span', weather, 'climate')
      if (v.projects)
        climate.textContent = '完成 ' + f.project_finished + ' / ' + f.project_count + ' 个项目'
      else climate.prepend(icon(sky.weather ? Sun : CloudRain, 16))
      plaque.replaceChildren(badge, heading, climate, el('span', metrics, 'portal-metrics'))
      plaque.title = [title, metrics, weather, labels.tasks + ' ' + f.pending].join('，')
      plaque.setAttribute('aria-pressed', String(i === this.index))
      const adopt = document.querySelector<HTMLButtonElement>('[data-adopt="' + i + '"]')!
      adopt.id = i === this.index ? 'live' : 'live-other'
      adopt.setAttribute('aria-label', '就活在这个未来，' + badge.textContent + ' ' + title)
      return list
    })
    const [a, b] = this.views
    const delta = Math.abs(Math.round(a.facts.spent * 100) - Math.round(b.facts.spent * 100)) / 100
    const pending = Math.abs(a.facts.pending - b.facts.pending)
    const labels = measureOf(a.spec)
    const caption = byId('portal-delta')
    caption.textContent = a.projects
      ? '完成相差 ' +
        pending +
        ' 项，风险相差 ' +
        Math.abs(a.facts.project_risks - b.facts.project_risks) +
        ' 个项目'
      : labels.amount +
        '相差 ' +
        amountText(a, delta) +
        (pending ? '，' + labels.tasks + '相差 ' + pending + ' 项' : '')
    const input = byId<HTMLSelectElement>('transfer-key')
    input.replaceChildren(
      ...data[0].map(({ key, label, cost }) => new Option(label + (cost ? '  ' + cost : ''), key)),
    )
    input.value = this.key
    input.disabled = !input.length
    const items = data.map((list) => list.find((item) => item.key === this.key))
    const same = items[0]?.value === items[1]?.value
    for (const i of [0, 1]) {
      const move = btn('transfer-' + i)
      const from = names[i],
        to = names[1 - i]
      move.replaceChildren(el('span', from), icon(ArrowRight, 16), el('span', to))
      move.disabled = same || items.some((r) => !r)
      move.title = move.disabled
        ? '两侧状态一致'
        : '把「' + items[i]!.label + '」的' + items[i]!.state + '状态从 ' + from + ' 迁入 ' + to
      move.setAttribute('aria-label', '跨门迁入，从 ' + from + ' 到 ' + to)
    }
    const hint = byId('transfer-hint')
    hint.textContent = !input.length
      ? '此空间还没有物件'
      : same
        ? a.projects
          ? '此任务两侧状态一致'
          : '两侧已同步。可点木牌或书册再试'
        : items.map((item, i) => names[i] + ' ' + item?.state).join('，')
  }
}
