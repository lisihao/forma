import { ArrowLeft, ArrowRight, Check, ChevronRight, CircleAlert, ListChecks } from 'lucide'
import { changeTask, editHabitat } from '../composer/habitat-session'
import { readHabitat, type HabitatView } from '../composer/habitat'
import { riskLabel, type ProjectRow } from '../composer/project-board'
import type { StudioSession } from '../composer/studio'
import type { Snapshot } from '../ecs/transfer'
import { button, byId, el, feedback, icon, report } from '../studio/controls'
import type { HabitatStage } from './stage'
import { riskCue } from './presence'

export function projectPanel(
  current: () => StudioSession,
  stage: () => HabitatStage | undefined,
  refresh: () => void,
  play: (animation: Snapshot) => void,
) {
  const panel = byId('project-panel')
  let selected: string | undefined
  let owner: StudioSession | undefined
  let listOpen = false

  function attend(view: HabitatView, id: string) {
    selected = id
    listOpen = false
    stage()?.focusProject(id)
    render(view, true)
  }
  function focus(id?: string) {
    if (selected !== id && !stage()?.interactionBusy()) stage()?.cue(null)
    selected = id
    listOpen = false
    stage()?.focusProject(id)
    refresh()
  }
  function signal(view: HabitatView) {
    const risks = view.projects?.filter((p) => p.atRisk.length)
    if (!risks?.length) return feedback('当前没有风险项目。', false, 1800)
    const project = risks[(risks.findIndex((p) => p.id === selected) + 1) % risks.length]
    attend(view, project.id)
    stage()?.cue(riskCue('risk', project))
  }
  function follow(view: HabitatView, id: string) {
    const source = view.spec.board?.source
    if (source)
      stage()?.cue(
        { id: 'transfer:' + id, targetId: source, intent: 'look', mood: 'happy', durationMs: 12000 },
        riskCue(
          'next',
          view.projects?.find((p) => p.atRisk.length),
        ),
      )
  }
  function complete(id: string, done: boolean) {
    if (stage()?.interactionBusy()) {
      refresh()
      return feedback('茶壶归位后可继续推进。', false, 1500)
    }
    const animation = changeTask(current(), id, done)
    refresh()
    if (animation) {
      play(animation)
      if (done) follow(readHabitat(current().current), id)
    }
  }
  function detail(p: ProjectRow, projects: ProjectRow[]) {
    const index = projects.indexOf(p)
    const head = el('div', undefined, 'project-head')
    const back = button('全部项目', () => focus(), ArrowLeft)
    back.id = 'project-back'
    const next = button('', () => focus(projects[(index + 1) % projects.length].id), ArrowRight)
    next.setAttribute('aria-label', '下一个项目')
    head.append(back, next)
    const title = el('h2', p.title)
    title.append(el('span', Math.round(p.progress * 100) + '%'))
    panel.append(head, title)
    for (const task of p.items) {
      const row = el('div', undefined, 'project-task')
      const label = el('label')
      const done = el('input')
      done.type = 'checkbox'
      done.checked = task.done
      done.dataset.task = task.id
      done.onchange = () => {
        try {
          complete(task.id, done.checked)
        } catch (e) {
          refresh()
          report(e)
        }
      }
      label.append(done, el('span', task.name))
      row.append(label)
      if (task.done) row.append(el('span', '已完成'))
      else {
        const risk = el('select')
        risk.dataset.risk = task.id
        risk.setAttribute('aria-label', task.name + '的风险')
        risk.add(new Option('正常', ''))
        for (const [value, name] of Object.entries(riskLabel)) risk.add(new Option(name, value))
        risk.value = task.risk ?? ''
        risk.classList.toggle('hot', !!task.risk)
        risk.onchange = () => {
          try {
            if (!stage()?.interactionBusy()) stage()?.cue(null)
            editHabitat(current(), (draft) => {
              const t = draft.tasks.find((t) => t.id === task.id)!
              if (risk.value === 'late' || risk.value === 'blocked') t.risk = risk.value
              else delete t.risk
            })
            refresh()
          } catch (e) {
            refresh()
            report(e)
          }
        }
        row.append(risk)
      }
      panel.append(row)
    }
    const advance = button(
      p.next ? '推进一项' : p.items.length ? '项目已完成' : '暂无任务',
      () => p.next && complete(p.next.id, true),
      Check,
      'primary',
    )
    advance.id = 'project-advance'
    advance.disabled = !p.next
    advance.append(el('span', p.completed + ' / ' + p.items.length))
    panel.append(advance)
  }
  function render(view: HabitatView, visible: boolean) {
    const { projects, facts } = view
    panel.hidden = !visible || !projects
    if (owner !== current() || !projects) {
      owner = current()
      selected = undefined
      listOpen = false
    }
    if (panel.hidden || !projects) return
    panel.inert = current().status !== 'idle'
    panel.replaceChildren()
    const active = projects.find((p) => p.id === selected)
    panel.dataset.selected = active?.id ?? ''
    if (active) return detail(active, projects)
    const head = el('div', undefined, 'project-head')
    const heading = el('strong', '项目进度')
    heading.prepend(icon(ListChecks))
    const toggle = button(
      '项目进度',
      () => {
        listOpen = !listOpen
        render(view, visible)
      },
      ListChecks,
    )
    toggle.setAttribute('aria-expanded', String(listOpen))
    const alert = button(
      facts.project_risks ? facts.project_risks + ' 个风险项目' : '无风险',
      () => signal(view),
      facts.project_risks ? CircleAlert : Check,
      facts.project_risks ? 'hot' : '',
    )
    alert.id = 'risk-focus'
    head.append(heading, toggle, alert)
    panel.append(head)
    const list = el('div', undefined, 'project-list')
    list.dataset.open = String(listOpen)
    for (const p of projects) {
      const item = button('', () => focus(p.id))
      item.dataset.project = p.id
      const state = p.atRisk[0]?.risk
      const name = el('span', p.title)
      const bar = el('progress')
      bar.max = 1
      bar.value = p.progress
      bar.setAttribute('aria-label', p.title + '进度')
      name.append(bar)
      item.append(
        name,
        el('span', state ? riskLabel[state] : p.progress === 1 ? '已完成' : '', state ? 'hot' : ''),
        el('span', p.completed + ' / ' + p.items.length),
        icon(ChevronRight, 15),
      )
      list.append(item)
    }
    panel.append(list)
  }
  return { render, focus, attend, signal, follow, selected: () => selected }
}
