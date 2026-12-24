import { Check, TriangleAlert, Calculator, SlidersHorizontal, Sigma, Ellipsis, MoveRight } from 'lucide'
import { z } from 'zod'
import {
  comparisonRequest,
  createModelEstimate,
  discoverModel,
  modelRequest,
  objectiveRequest,
  readModelFrame,
  type SpatialModel,
} from '../composer/spatial-model'
import { goalOptions } from '../composer/goal-choice'
import type { ApplicationView, StudioSession, Turn } from '../composer/studio'
import type { ProjectAction } from '../composer/application'
import {
  button,
  byId,
  close,
  el,
  entry,
  facts,
  feedback,
  icon,
  model,
  report,
  sheet,
  source,
  type Receipt,
} from './controls'
import { number, displayUnit } from './viewport'

type Panel = {
  studio: StudioSession
  paint: () => void
  online: () => boolean
  edit: (action: ProjectAction) => void
  present: (receipt: Receipt, start: number, fit: boolean) => void
  record: (receipt: Receipt, start: number) => void
  failed: (turn: Turn, receipt: Receipt, error: unknown, start: number, retry: boolean) => void
}
const measureText = (n: number, unit: string, compact = false) =>
  number(compact ? Math.round(n * 10) / 10 : n) + (unit === '1' ? '' : ' ' + displayUnit(unit))
const signed = (op: string) => ({ '<=': '≤', '>=': '≥', '==': '=' })[op] ?? op
const fullLabel = (m: SpatialModel, label: string) =>
  m.comparison
    ? (m.goal.direction === 'min' ? '降低' : '提高') + label
    : '求' + (m.goal.direction === 'min' ? '最低' : '最高') + label
const frameOf = (app: ApplicationView) => {
  const p = app.project
  if (p.kind !== 'script' || !p.model) throw Error('当前应用没有声明模型')
  return { m: p.model, frame: readModelFrame(p.model, app) }
}
const compare = (n: number, k: number, unit: string) =>
  measureText(n, unit, true) + ' → ' + measureText(k, unit, true)
export function modelFacts(app: ApplicationView) {
  const { m, frame: f } = frameOf(app)
  const rows: HTMLElement[] = [el('h3', m.title), el('p', m.assumption, 'note')]
  if (m.program && f.current) {
    const c = f.current
    rows.push(
      facts([
        [fullLabel(m, f.goal), f.formula!],
        ...(m.comparison
          ? [[m.goal.label + ' · 原目标', m.program.objective] as [string, string]]
          : []),
        ['当前值', measureText(c.score, m.goal.unit)],
        ...m.limits.flatMap((l, i): [string, string][] => [
          [l.label, m.program!.constraints[i]],
          [
            c.checks[i] ? '满足' : '未满足',
            measureText(c.terms[i].left, l.unit) +
              ' ' +
              signed(l.op) +
              ' ' +
              measureText(c.terms[i].right, l.unit),
          ],
        ]),
        ['核对样例', m.examples.length + ' 组通过'],
      ]),
    )
  } else rows.push(el('p', '已绑定物件，等待核对公式。'))
  rows.push(
    facts([
      ...Object.entries(f.controls).map(([k, c]): [string, string] => [
        k + ' · ' + c.label,
        measureText(c.value, c.unit) + '，步长 ' + number(c.step),
      ]),
      ...Object.entries(f.inputs).map(([k, c]): [string, string] => [
        k + ' · ' + m.inputs[k].label,
        measureText(c.value, c.unit),
      ]),
    ]),
  )
  if (m.calibration) rows.push(source('标定数据 · 用于推导', m.calibration))
  rows.push(source('独立核对数据 · 不参与推导', m.examples))
  return rows
}

/** Edits to the model, its inputs and the objects share the same session history. */
export function modelControls(ui: Panel) {
  const s = ui.studio
  const estimate = createModelEstimate()
  function mustBeCurrent(app: ApplicationView, revision: number) {
    if (s.current !== app || s.status !== 'idle' || s.revision !== revision)
      throw Error('场景已改变，请重新打开')
  }
  function editInputs() {
    const app = s.current,
      revision = s.revision
    const { m, frame } = frameOf(app)
    const rows: HTMLElement[] = []
    for (const [k, v] of Object.entries(m.inputs)) {
      if (v.source !== 'state' || !v.step) continue
      const field = app.definition.states![v.state]
      const input = el('input')
      const unit = frame.inputs[k].unit
      input.type = 'number'
      input.setAttribute('aria-label', v.label)
      input.min = String(field.min)
      input.max = String(field.max)
      input.step = String(v.step)
      input.required = true
      input.value = String(frame.inputs[k].value)
      input.dataset.input = k
      const row = el('form', undefined, 'model-input')
      const apply = el('button', '设定', 'primary')
      apply.type = 'submit'
      row.onsubmit = (e) => {
        e.preventDefault()
        try {
          mustBeCurrent(app, revision)
          ui.edit({ op: 'setState', name: v.state, value: input.valueAsNumber })
          close()
        } catch (e) {
          report(e)
        }
      }
      row.append(el('strong', v.label), input, el('span', unit === '1' ? '' : displayUnit(unit)), apply)
      rows.push(
        row,
        el(
          'p',
          number(field.min) +
            ' – ' +
            measureText(field.max, unit) +
            '，每次调整 ' +
            measureText(v.step, unit),
          'note',
        ),
      )
    }
    sheet(
      '调整已知量',
      ...rows,
      el('p', '改动后会立即核对当前读数。重新求解只在你发起时运行。', 'note'),
    )
  }
  function editObject(parent: HTMLElement, id: string) {
    const app = s.current,
      revision = s.revision
    const { frame } = frameOf(app)
    for (const [k, c] of Object.entries(frame.controls)) {
      if (c.id !== id) continue
      const slider = el('input'),
        value = el('output')
      const paint = (n: number) => {
        value.textContent = measureText(n, c.unit)
        slider.setAttribute('aria-valuetext', value.textContent)
      }
      slider.type = 'range'
      slider.id = 'control-' + k
      slider.setAttribute('aria-label', c.label)
      slider.min = String(c.min)
      slider.max = String(c.max)
      slider.step = String(c.step)
      slider.value = String(c.value)
      value.htmlFor.add(slider.id)
      const label = el('label', undefined, 'model-slider')
      label.append(el('span', c.label), slider, value)
      paint(c.value)
      slider.oninput = () => paint(slider.valueAsNumber)
      slider.onchange = () => {
        try {
          mustBeCurrent(app, revision)
          ui.edit({ op: 'tune', values: { ...frame.values, [k]: slider.valueAsNumber } })
          byId(slider.id)?.focus({ preventScroll: true })
        } catch (e) {
          slider.value = String(c.value)
          paint(c.value)
          report(e)
        }
      }
      parent.append(label)
    }
  }
  function solve() {
    if (s.status !== 'idle') return
    const { m, frame } = frameOf(s.current)
    const request = '按当前物件位置和读数，' + fullLabel(m, frame.goal)
    const r: Receipt = { source: '本地求解', request, outcome: '', elapsed: 0 }
    const time = performance.now(),
      turn = s.begin()
    try {
      const { report: checked, approval } = s.solveModel(turn)
      const { result, best } = checked
      const count = number(result.tested) + ' 组中 ' + number(result.feasible) + ' 组可行'
      r.checks = result.tested
      r.evidence = checked
      r.compileMs = performance.now() - time
      r.notes = [count, '在声明的离散范围内正向枚举、反向复核。', m.assumption]
      if (!approval || !result.best || !best) {
        r.outcome = '网格内无解，未改动'
        ui.record(r, time)
        ui.paint()
        feedback(count + '。请调整目标或物件位置。', true, 8500)
        return
      }
      const after = result.best.values
      r.changes = Object.entries(frame.controls)
        .filter(([k, c]) => c.value !== after[k])
        .map(([k, c]) => c.label + ' · ' + compare(c.value, after[k], c.unit))
      const delta = frame.goal + ' ' + compare(checked.current.score, best.score, m.goal.unit)
      r.notes.unshift(
        delta,
        ...m.limits.map(
          (l, i) =>
            l.label + ' · ' + compare(checked.current.terms[i].left, best.terms[i].left, l.unit),
        ),
      )
      if (!r.changes.length) {
        s.cancel()
        r.outcome = '已是网格最优，无需更改'
        ui.record(r, time)
        ui.paint()
        feedback(count + '，当前已是网格最优。')
        return
      }
      ui.present(r, time, false)
      byId('previewTitle').textContent = delta + ' · ' + count
    } catch (e) {
      ui.failed(turn, r, e, time, false)
    }
  }
  type Route = 'objective' | 'calibrate' | 'direct' | 'json'
  async function propose(app: ApplicationView, revision: number, route: Route, text: string) {
    mustBeCurrent(app, revision)
    const { m } = frameOf(app)
    const ai = route === 'objective' || route === 'direct'
    if (ai && !ui.online()) throw Error('本机模型不可用，可以从标定推导，或导入公式')
    const time = performance.now(),
      turn = s.begin()
    const r: Receipt = {
      source: ai ? '本机模型' : route === 'json' ? '导入公式' : '标定推导',
      request: text,
      outcome: '',
      elapsed: 0,
    }
    close()
    try {
      if (ai) {
        ui.paint()
        feedback(
          route === 'objective' ? '本机模型正在写目标公式…' : '本机模型正在写目标和约束…',
          false,
          0,
        )
      }
      let program: unknown
      let derived: ReturnType<typeof discoverModel> | undefined
      let start = performance.now()
      if (route === 'objective') {
        const req = objectiveRequest(m, app, text)
        const reply = await model(req.prompt, req.mode, turn.signal, r, req.variables)
        if (!s.awaiting(turn)) throw Error('请求已取消')
        start = performance.now()
        const relation = z.object({ expression: z.string().trim().min(1).max(256) }).parse(reply)
        derived = discoverModel(m, app, relation.expression)
        program = derived.program
      } else if (route === 'direct') {
        const req = modelRequest(m, app, text)
        program = await model(req.prompt, req.mode, turn.signal, r, req.variables, {
          inputs: req.inputs,
          objectiveUnit: req.objectiveUnit,
        })
        if (!s.awaiting(turn)) throw Error('请求已取消')
        start = performance.now()
      } else if (route === 'calibrate') {
        derived = discoverModel(m, app)
        program = derived.program
      } else {
        program = JSON.parse(text)
      }
      s.installModel(turn, program)
      const { m: preview } = frameOf(s.shown)
      const proposed = preview.program!
      r.compileMs = performance.now() - start
      r.changes = [
        m.goal.label + ' · ' + proposed.objective,
        ...m.limits.map((l, i) => l.label + ' · ' + proposed.constraints[i]),
      ]
      r.checks = m.examples.length
      r.notes = [
        route === 'objective'
          ? '本机模型写目标，框架从标定数据推导约束。'
          : route === 'direct'
            ? '本机模型写目标和约束。'
            : route === 'json'
              ? '采用外部提供的公式草案。'
              : '框架从标定数据推导目标和约束。',
        ...(derived ? ['搜索了 ' + number(derived.examined) + ' 个候选。'] : []),
        '独立核对 ' + m.examples.length + ' 组通过。有限样例不保证在其他条件下成立。',
        m.assumption,
      ]
      r.evidence = {
        route,
        candidates: derived?.examined,
        program: proposed,
        calibration: m.calibration?.length ?? 0,
        examples: m.examples.length,
      }
      ui.present(r, time, false)
      byId('previewTitle').textContent =
        m.goal.label + ' = ' + proposed.objective + ' · ' + m.examples.length + ' 组独立核对通过'
    } catch (e) {
      ui.failed(turn, r, e, time, false)
    }
  }
  async function compareGoal(app: ApplicationView, revision: number, prompt: string, manual?: string) {
    mustBeCurrent(app, revision)
    const { m, frame } = frameOf(app)
    const req = comparisonRequest(m, app, prompt)
    if (!manual && !ui.online()) throw Error('请手动选择目标，当前没有可用的本机模型')
    close()
    const time = performance.now(),
      turn = s.begin()
    const r: Receipt = {
      request: req.prompt,
      source: manual ? '本地修改' : '本机模型',
      elapsed: 0,
      outcome: '',
    }
    try {
      let id = manual
      if (!id) {
        ui.paint()
        feedback('正在核对你想比较的目标…', false, 0)
        const reply = await model(
          req.prompt,
          req.mode,
          turn.signal,
          r,
          undefined,
          undefined,
          req.options,
        )
        if (!s.awaiting(turn)) throw Error('请求已取消')
        id = z.strictObject({ id: z.string() }).parse(reply).id
        if (!req.options.some((v) => v.id === id)) throw Error('本机模型没有选出有效目标')
      }
      const begin = performance.now()
      s.compareGoal(turn, id, manual ? 'manual' : 'model')
      const { frame: preview } = frameOf(s.shown)
      r.compileMs = performance.now() - begin
      r.checks = m.examples.length
      r.changes = [frame.goal + ' → ' + preview.goal, preview.formula!]
      r.notes = [
        manual
          ? '手动选择目标。'
          : '本机模型从可用指标中选一项。框架生成表达式，并与独立的数值实现核对。',
        '原始公式、标定数据和全部约束保持不变。采用后可重新求解。',
      ]
      r.evidence = {
        options: req.options,
        selected: id,
        formula: preview.formula,
        limits: m.program!.constraints,
      }
      ui.present(r, time, false)
      byId('previewTitle').textContent = frame.goal + ' → ' + preview.goal + ' · ' + preview.formula
    } catch (e) {
      ui.failed(turn, r, e, time, false)
    }
  }
  function author() {
    const app = s.current,
      revision = s.revision
    const { m } = frameOf(app)
    const rows: HTMLElement[] = []
    const run = (route: Route, text: string) => propose(app, revision, route, text)
    function requestEditor(label: string, text: string) {
      const field = el('textarea')
      field.setAttribute('aria-label', label)
      field.value = text
      field.maxLength = 500
      field.className = 'model-text'
      return field
    }
    if (m.goal.compare && m.program) {
      const { frame } = frameOf(app)
      rows.push(
        el('h3', '更换优化目标'),
        el(
          'p',
          (m.goal.direction === 'min' ? '最小化' : '最大化') +
            ' · 当前按' +
            frame.goal +
            '求解，原有约束不变。',
          'note',
        ),
      )
      if (ui.online()) {
        const text = requestEditor('新的优化目标', m.goal.compare.request)
        text.id = 'comparePrompt'
        const submit = button(
          '让本机模型选择指标',
          () => compareGoal(app, revision, text.value),
          MoveRight,
          'primary',
        )
        submit.id = 'modelSwitch'
        rows.push(text, submit)
      }
      const manual = el('details')
      manual.open = !ui.online()
      manual.append(el('summary', '手动选择指标'))
      if (m.comparison)
        manual.append(
          entry('恢复原目标', m.program.objective, () =>
            compareGoal(app, revision, '恢复原目标', 'original'),
          ),
        )
      for (const option of goalOptions(frame.controls, m.goal.unit)) {
        if (option.key === m.comparison) continue
        const row = entry(option.label, option.formula, () =>
          compareGoal(app, revision, option.label, option.id),
        )
        row.dataset.objective = option.key
        manual.append(row)
      }
      rows.push(manual, el('h3', '重新推导原模型'))
    }
    if (ui.online() && m.calibration) {
      const task = requestEditor('目标描述', m.goal.request ?? '计算' + m.goal.label)
      task.id = 'modelPrompt'
      const go = button('用本机模型写目标', () => run('objective', task.value), MoveRight, 'primary')
      go.id = 'modelHybrid'
      rows.push(
        el(
          'p',
          '模型只收到这句话和可用变量的名称、单位。框架从标定数据推导约束，然后用另一组数据核对。',
        ),
        task,
        go,
      )
    }
    if (m.calibration) {
      const infer = entry('从标定数据推导', '框架搜索目标与约束，不调用模型。', () =>
        run('calibrate', '仅用标定数据推导公式'),
      )
      infer.id = 'modelCalibrate'
      rows.push(infer)
    }
    if (ui.online()) {
      const detail = el('details'),
        field = requestEditor('完整建模需求', m.prompt)
      const send = button('生成完整草案', () => run('direct', field.value), MoveRight)
      send.id = 'modelDirect'
      detail.append(
        el('summary', '让本机模型写全部公式'),
        el('p', '实验功能。模型会收到下文和全部变量名称、单位。错误草案会被拒绝。', 'note'),
        field,
        send,
      )
      rows.push(detail)
    }
    const manual = el('details'),
      input = el('textarea')
    input.setAttribute('aria-label', '导入公式 JSON')
    input.placeholder = '{"direction":"' + m.goal.direction + '","objective":"…","constraints":["…"]}'
    input.maxLength = 8192
    if (m.program) input.value = JSON.stringify(m.program, null, 2)
    const check = button('核对这份公式', () => run('json', input.value), Check)
    check.id = 'modelManual'
    manual.append(
      el('summary', '导入编程代理的公式'),
      el('p', '只接收目标、方向与约束。场景数据和核对样例保持不变。', 'note'),
      input,
      check,
    )
    rows.push(manual, ...modelFacts(app))
    sheet(m.title + ' · 建模', ...rows)
  }
  function summary(app: ApplicationView, tools: HTMLElement) {
    const { m, frame: f } = frameOf(app)
    const c = f.current
    const hint = byId('explain')
    byId('metric').textContent = f.goal
    byId('value').textContent = c ? number(Math.round(c.score * 100) / 100) : '—'
    byId('unit').textContent = m.goal.unit === '1' ? '' : displayUnit(m.goal.unit)
    const ok = !!c?.feasible
    const i = c ? Math.max(0, c.checks.indexOf(false)) : 0,
      l = m.limits[i]
    hint.textContent = !c
      ? '选择建模方式，核对后再求解'
      : l
        ? l.label + ' ' + measureText(c.terms[i].left, l.unit, true) + ' ' + (ok ? '达标' : '未达标')
        : '已按当前状态计算'
    hint.title =
      c && l ? l.label + ' ' + signed(l.op) + ' ' + measureText(c.terms[i].right, l.unit) : m.assumption
    if (c) hint.prepend(icon(ok ? Check : TriangleAlert, 15))
    hint.classList.toggle('hot', !!c && !ok)
    if (c && m.liveEstimate) {
      const line = el('span')
      line.id = 'modelEstimate'
      line.setAttribute('aria-live', 'polite')
      try {
        const result = estimate(m, app)
        if (result?.kind === 'estimate') {
          line.textContent =
            result.score === undefined
              ? '当前条件无解'
              : (m.goal.direction === 'max' ? '最高可达 ' : '最低可达 ') +
                measureText(result.score, m.goal.unit, true)
          line.title =
            number(result.tested) +
            ' 组中有 ' +
            number(result.feasible) +
            ' 组可行，仅提示，不改变当前值'
        } else line.textContent = '组合超过 1,024 组，请手动求解'
      } catch (error) {
        line.textContent = error instanceof Error ? error.message : '无法完成试算'
        line.className = 'hot'
      }
      byId('worldStatus').append(line)
    }
    if (s.status !== 'idle') return
    const old = Array.from(tools.children) as HTMLElement[]
    tools.replaceChildren()
    if (c) {
      const primary = button(fullLabel(m, f.goal), solve, Calculator)
      primary.id = 'modelSolve'
      tools.append(primary)
    }
    const states = Object.entries(m.inputs).filter(([, v]) => v.source === 'state' && v.step)
    if (states.length) {
      const [k, v] = states[0],
        reading = f.inputs[k]
      const edit = button(
        states.length === 1
          ? v.label + ' ' + measureText(reading.value, reading.unit, true)
          : '调整已知量',
        editInputs,
        SlidersHorizontal,
      )
      edit.id = 'modelInputs'
      tools.append(edit)
    }
    const build = button(c ? (m.goal.compare ? '换目标' : '查看模型') : '建立模型', author, Sigma)
    build.id = 'modelAuthor'
    if (c) tools.append(build)
    else tools.prepend(build)
    if (old.length) tools.append(button('场景操作', () => sheet('场景操作', ...old), Ellipsis))
  }
  return { editObject, summary }
}
