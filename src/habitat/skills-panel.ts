import { Play, Trash2 } from 'lucide'
import { homeConfig } from '../../plugins/world-co-built-home/config'
import { readHabitat } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { changeHome } from './home-runtime'
import { button, el } from '../studio/controls'
import { capabilitiesFor, removeCapability } from '../world-capabilities/runtime'
import type { BoundStep } from '../world-planner/executor'
import type { AffordanceRegistry } from '../world-query'
import {
  actorNames,
  deleteSkill,
  invokeSkill,
  saveSkill,
  skillActivity,
  stateNames,
  timeNames,
  toggleSkill,
  type CompiledSkill,
  type RuleTrigger,
  type SkillTrigger,
} from '../world-skills'

type Label = (id: string) => string
function condition(name: string, key: string, value: string | number | boolean) {
  const words = stateNames.get(key)
  return name + (words && typeof value === 'boolean' ? words[Number(value)] : ' ' + key + ' = ' + value)
}
export function triggerText(t: SkillTrigger, label: Label, timeGuard?: CompiledSkill['timeGuard']) {
  const embedded = 'timeGuard' in t ? t.timeGuard : undefined
  const time =
    timeGuard ??
    (embedded === 'day' || embedded === 'dusk' || embedded === 'night' ? embedded : undefined)
  const guard = time ? timeNames[time] + '，' : ''
  if (t.type === 'skill_invoke') return guard + '手动运行'
  if (t.type === 'time_changed')
    return guard + (t.from ? '从' + timeNames[t.from] : '') + '进入' + timeNames[t.to] + '时'
  const who = t.actor ? '由' + actorNames[t.actor] + '触发，' : ''
  if (t.to === '*') return guard + who + label(t.target) + '变化时'
  return guard + who + condition(label(t.target), t.field, t.to) + '时'
}
export function actionText(
  name: string,
  action: string,
  params: Record<string, unknown> | undefined,
  registry: AffordanceRegistry,
  label: Label,
) {
  const def = registry.get(action)
  if (!def) return action + '（能力未启用）'
  if (typeof params?.surfaceId === 'string') return '把' + name + '移到' + label(params.surfaceId)
  if (typeof params?.on === 'boolean')
    return (
      (def.controls ? '用' + name : '') +
      (params.on ? '打开' : '关掉') +
      (def.controls ? label(def.controls) : name)
    )
  if (typeof params?.playing === 'boolean') return (params.playing ? '启动' : '停止') + name
  if (action === 'approach') return '走近' + name
  return def.title.includes(name) ? def.title : name + '　' + def.title
}

function description(skill: CompiledSkill, registry: AffordanceRegistry, label: Label) {
  return skill.steps
    .map((step) => {
      const id = typeof step.target === 'string' ? step.target : step.target.id
      const name = id ? label(id) : '匹配的物件'
      return step.op === 'query'
        ? '查看' + name
        : actionText(name, step.action, step.params, registry, label)
    })
    .join('，然后')
}

type Context = { current(): StudioSession; refresh(): void }
export function skillsPanel(ctx: Context, show: () => void) {
  const panel = el('section')
  panel.id = 'skills-panel'
  panel.setAttribute('aria-label', '已保存的技能与事件规则')
  const trace = el('div')
  trace.id = 'skill-trace'
  trace.setAttribute('role', 'status')
  const list = el('div', undefined, 'skill-list')
  panel.append(trace, list)

  function draw(registry: AffordanceRegistry, label: Label, authorized?: (id: string) => boolean) {
    const session = ctx.current()
    const view = readHabitat(session.current)
    const config = homeConfig(view.spec)
    const items = (config?.skills ?? view.spec.automation?.skills)?.items ?? []
    const bindings = view.spec.automation ? capabilitiesFor(view) : []
    const { traces } = skillActivity(session)
    const focus = document.activeElement
    const selected = focus?.closest<HTMLElement>('[data-skill-id]')?.dataset.skillId
    const active = focus?.getAttribute('data-skill-action')
    trace.replaceChildren()
    const heading = el('div', undefined, 'intent-row')
    heading.append(el('h3', traces.length ? '上次运行' : '本地运行'), el('span', '0 token'))
    trace.append(heading)
    if (!traces.length)
      trace.append(
        el(
          'p',
          authorized
            ? '停用时撤销现场授权。重新启用后，请在对话中授权试算。卸载只移除当前物件的程序和规则。'
            : '每次运行都重新查找房间里的物件。',
        ),
      )
    for (const r of traces) {
      const line = el('p')
      const names = [
        ...new Set(r.steps.map((s) => (s.on ? label(s.on) + '上的' : '') + label(s.target))),
      ]
      const title = triggerText(r.trigger, label, r.timeGuard)
      const detail = names.length ? '，找到' + names.join('、') : ''
      if (r.status !== 'ok') {
        line.className = 'skill-refused'
        line.textContent = title + detail + '，未执行。' + r.reason
      } else {
        line.textContent =
          title +
          detail +
          '。' +
          (r.changed.length ? '已更新' + r.changed.map(label).join('、') + '。' : '已完成。')
      }
      trace.append(line)
    }
    list.replaceChildren()
    if (!items.length)
      list.append(el('p', '还没有保存的动作。采纳房间指令后，可以存为技能或事件规则。'))
    for (const skill of items) {
      const row = el('article', undefined, 'skill-row')
      row.dataset.skillId = skill.id
      const when = triggerText(skill.trigger, label, skill.timeGuard)
      const bound = bindings.find((b) => b.item.binding.id === skill.id)
      const title = bound
        ? bound.targetLabel + ' · ' + bound.item.definition.title.zh
        : description(skill, registry, label)
      const status = el('div', undefined, 'intent-row')
      status.append(
        el('span', when),
        el(
          'span',
          !skill.enabled ? '已停用' : bound && !authorized?.(skill.id) ? '等待授权' : '已启用',
        ),
      )
      row.append(status, el('h3', title))
      if (bound) {
        const { item } = bound
        const step = skill.steps[0]
        if (step.op === 'act' && typeof step.params?.minimum === 'number')
          row.append(el('p', '最低保留 ' + step.params.minimum + '%'))
        const info = el('details')
        info.append(
          el('summary', '本地计算 · ' + item.definition.version),
          el('p', bound.reason ?? item.definition.summary),
          el(
            'p',
            'Wasm ' +
              item.verification?.measuredLimits.wasmBytes +
              ' B · ' +
              item.verification?.cases.length +
              ' 个公开算例',
          ),
          el('p', item.binding.targetId + ' · ' + item.definition.digest.slice(0, 12)),
        )
        row.append(info)
      }
      if (skill.executor) row.append(el('p', '由伴侣执行，找不到原物件或够不到时停下。'))
      for (const guard of skill.guards) {
        const field = Object.entries(guard.state ?? {})
        const text =
          guard.id && field.length === 1 && Object.keys(guard).length === 2
            ? condition(label(guard.id), ...field[0])
            : JSON.stringify(guard)
        row.append(el('p', '条件　' + text))
      }
      const actions = el('div', undefined, 'skill-actions')
      const add = (
        op: 'run' | 'time' | 'toggle' | 'delete',
        text: string,
        cb: () => void,
        symbol?: typeof Play,
      ) => {
        const control = button(
          text,
          () => {
            if (session !== ctx.current() || session.status !== 'idle') return
            cb()
            ctx.refresh()
          },
          symbol,
        )
        control.dataset.skillAction = op
        control.setAttribute('aria-label', text + '「' + title + '」')
        actions.append(control)
        return control
      }
      const trigger = skill.trigger
      if (trigger.type === 'skill_invoke')
        add('run', '运行', () => invokeSkill(session, skill.id), Play).disabled = !skill.enabled
      if (trigger.type === 'time_changed') {
        const jump = add('time', '切到' + timeNames[trigger.to], () =>
          changeHome(session, { time: trigger.to }),
        )
        jump.disabled =
          !skill.enabled ||
          config?.time === trigger.to ||
          (trigger.from !== undefined && trigger.from !== config?.time)
      }
      add('toggle', skill.enabled ? '停用' : '启用', () => toggleSkill(session, skill.id))
      if (bound)
        add(
          'delete',
          '卸载',
          () => removeCapability(session, bound.item.definition.id, skill.id),
          Trash2,
        )
      else add('delete', '删除', () => deleteSkill(session, skill.id), Trash2)
      row.append(actions)
      list.append(row)
      if (selected === skill.id && active)
        actions
          .querySelector<HTMLButtonElement>('[data-skill-action="' + active + '"]')
          ?.focus({ preventScroll: true })
    }
    if (selected && active === 'delete')
      document.getElementById('intent-undo')?.focus({ preventScroll: true })
  }

  function editor(steps: BoundStep[], registry: AffordanceRegistry) {
    const area = el('div', undefined, 'skill-editor')
    const events = new Map<string, RuleTrigger>()
    const trigger = el('select')
    trigger.id = 'rule-trigger'
    const guard = el('select')
    guard.id = 'skill-guard'
    const timeGuard = el('select')
    timeGuard.id = 'skill-time-guard'
    timeGuard.add(new Option('不限制', ''))
    for (const time of ['day', 'dusk', 'night'] as const)
      timeGuard.add(new Option(timeNames[time], time))
    guard.add(new Option('不限制', ''))
    for (const to of ['night', 'day', 'dusk'] as const) {
      events.set(to, { type: 'time_changed', to })
      trigger.add(new Option('进入' + timeNames[to] + '时', to))
    }
    for (const e of registry.snapshot().entities) {
      for (const [field, value] of Object.entries(e.state)) {
        if (typeof value !== 'boolean' || !stateNames.has(field)) continue
        for (const to of [true, false]) {
          const key = e.id + '.' + field + '.' + to
          const text = condition(e.labels.zh, field, to)
          events.set(key, { type: 'entity_state_changed', target: e.id, field, to })
          trigger.add(new Option(text + '时', key))
          guard.add(new Option(text, key))
        }
      }
    }
    const save = (event?: RuleTrigger) => {
      const check = events.get(guard.value)
      const guards =
        check?.type === 'entity_state_changed'
          ? [{ id: check.target, state: { [check.field]: check.to } }]
          : []
      const time = timeGuard.value
      saveSkill(
        ctx.current(),
        { steps },
        {
          trigger: event,
          guards,
          ...(time === 'day' || time === 'dusk' || time === 'night' ? { timeGuard: time } : {}),
        },
      )
      show()
    }
    const manual = button('存为技能', () => save())
    manual.id = 'skill-save'
    const rule = button('存为事件规则', () => save(events.get(trigger.value)))
    rule.id = 'rule-save'
    const requirement = el('label', '执行条件')
    const event = el('label', '规则触发时机')
    const timing = el('label', '执行时间')
    requirement.append(guard)
    event.append(trigger)
    timing.append(timeGuard)
    area.append(requirement, timing, event, manual, rule)
    return area
  }
  return { panel, draw, editor }
}
