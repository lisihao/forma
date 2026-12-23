import {
  admit,
  describe,
  indicator,
  modelLimits,
  ModelFault,
  type Values,
  type AcceptedModel,
  type Problem,
} from '../modeling'
import type { Stats, Backend } from './space'
import { tariff, type deviceBridge, variables } from './intent'
import {
  button,
  element as el,
  fmt,
  folded,
  group,
  numeric,
  open,
  pair,
  panel,
  reason,
  row,
} from './ui'
type Bridge = ReturnType<typeof deviceBridge>
export type Meter = ReturnType<typeof indicator>
export type Desk = {
  problem: Problem
  model: AcceptedModel
  origin: string
  facts: HTMLElement[]
  scene: string
  device: Bridge
  stats?: Stats
  backend: Backend
  change: (kind: Backend) => void
  install: (raw: unknown) => void
  editMetric?: () => void
  exception?: unknown
  sample: Values
}
function download(data: unknown, name: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  )
  const a = el('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export function showDesk(d: Desk) {
  const body = open('建模台')
  const { model, origin, problem, stats, device } = d,
    { audit, card } = model
  const data = device.totals
  const explain = Object.entries(card.program.outputs)
    .map(([k, v]) => k + ' = ' + v)
    .join('\n')
  const choices = (['auto', 'gpu', 'cpu'] as const).map((b, i) => {
    const item = button(['自动', 'GPU', 'CPU'][i], () => {
      panel.close()
      d.change(b)
    })
    item.setAttribute('aria-pressed', String(d.backend === b))
    return item
  })
  body.append(
    el('h3', '当前关系'),
    el('p', problem.spec.goal),
    row('程序来源', origin),
    row('表达式长度', audit.characters + ' 字符'),
    row('准入检查', audit.witnesses + ' 组通过 · ' + fmt(audit.elapsedMs, 3) + ' ms'),
    row('本程序已通过的调用', model.uses + ' 次'),
    ...d.facts,
  )
  if (d.editMetric) body.append(group(button('生成新指标', d.editMetric, 'primary')))
  const program = folded(
    '查看公式和假设',
    el('pre', 'valid = ' + card.program.valid + '\n' + explain),
    el('h3', '成立条件'),
    ...Object.values(problem.spec.assumptions).map((a) => el('p', a)),
    el('h3', '建模假设'),
    el('p', card.hypothesis),
    el('h3', '如何推翻'),
    el('p', card.falsifier),
  )
  body.append(program)
  const editor = el('textarea')
  editor.rows = 12
  editor.spellcheck = false
  editor.setAttribute('aria-label', '候选模型 JSON')
  editor.value = JSON.stringify(card, null, 2)
  const report = el('p', '修改公式，或粘贴编程代理返回的 JSON。独立验证器由应用提供。')
  const install = button('采用这份模型', () => {}, 'primary')
  install.disabled = true
  const clear = () => {
    install.disabled = true
    report.className = ''
    report.textContent = '内容已变化，请重新验算。'
  }
  editor.oninput = clear
  const trial = button('独立验算', () => {
    install.disabled = true
    try {
      if (new TextEncoder().encode(editor.value).length > modelLimits.cardBytes * 2)
        throw Error('输入过长')
      const raw = JSON.parse(editor.value)
      const compiled = admit(problem, raw)
      const r = compiled.run(d.sample)
      report.className = 'result'
      report.textContent =
        compiled.audit.witnesses +
        ' 个准入样本及当前试算通过。' +
        (r.output ? JSON.stringify(r.output) : '本次要求不可行。')
      install.disabled = false
      const checked = editor.value
      install.onclick = () => {
        if (checked !== editor.value) return clear()
        try {
          d.install(raw)
          panel.close()
        } catch (e) {
          report.className = 'result fail'
          report.textContent = reason(e)
        }
      }
    } catch (e) {
      report.className = 'result fail'
      report.textContent =
        reason(e) + (e instanceof ModelFault && e.witness ? '。反例 ' + JSON.stringify(e.witness) : '')
    }
  })
  const examples = [
    button('恢复当前程序', () => {
      editor.value = JSON.stringify(card, null, 2)
      clear()
    }),
  ]
  if (d.exception)
    examples.push(
      button('载入错误示例', () => {
        editor.value = JSON.stringify(d.exception, null, 2)
        clear()
      }),
    )
  body.append(
    folded(
      '交给编程代理，或替换模型',
      group(
        button('导出建模任务', () => download(describe(problem.spec), 'forma-task.json')),
        button('导出程序', () => download(card, 'forma-model.json')),
      ),
      el('p', '把任务文件交给模型，只返回 reply 约定的字段。这里不会运行外部脚本。'),
      editor,
      group(...examples),
      group(trial, install),
      report,
    ),
  )
  body.append(
    el('h3', '本页实际用量'),
    row('本机推理请求', data.calls + ' 次'),
    row('已计量输入 / 输出', data.input + ' / ' + data.output + ' tokens'),
    row('其中缓存输入', data.cached + ' tokens'),
    row('推理请求总用时', fmt(data.elapsedMs, 1) + ' ms'),
  )
  if (data.unknown) body.append(row('未收到用量的请求', data.unknown + ' 次'))
  body.append(
    el(
      'p',
      '只统计本页发起的推理请求。程序作者、框架开发和校验的 token 未计入。拖动、求解与渲染都在本机完成。',
      'muted',
    ),
    el('h3', '渲染后端'),
    group(...choices),
  )
  if (stats) {
    body.append(
      row('实际后端', stats.kind === 'gpu' ? 'WebGL2' : 'CPU'),
      row('最后一帧', stats.w + ' × ' + stats.h + ' px'),
      row(d.scene === 'trail' ? '表面采样点' : '实体部件', stats.count.toLocaleString('zh-CN')),
      row(stats.kind === 'cpu' ? '本帧绘制' : 'CPU 准备与提交', fmt(stats.ms, 2) + ' ms'),
      row('已完成帧数', String(stats.frames)),
    )
    if (stats.kind === 'gpu')
      body.append(el('p', '提交耗时未等待 GPU 执行结束。这里没有测量设备功耗。', 'muted'))
  }
  body.append(
    el(
      'p',
      d.scene === 'trail'
        ? '地形由高度场采样，用有深度的圆形点绘制。路线是沿地表投影的示意，路程由任务输入确定。'
        : 'GPU 使用光栅化。CPU 使用 WebAssembly、解析几何和距离场算子。画面亮度经过映射，不能代替照度计。',
      'muted',
    ),
  )
}
export function meterEditor(
  bridge: Bridge,
  available: boolean,
  values: Values,
  active: Meter | undefined,
  accept: (next?: Meter) => void,
) {
  const body = open('生成新指标', 'desk')
  const hours = numeric('每天开灯时长（小时）', 8, 0.01, 24)
  const price = numeric('电价（元 / 千瓦时）', 0.8, 0.001, 999)
  const request = el('textarea')
  request.value = '按给定的开灯时长和电价，计算每天的电费，单位为元。'
  request.setAttribute('aria-label', '指标需求')
  const source = el('textarea')
  source.setAttribute('aria-label', '指标表达式')
  source.value = active?.definition.expression ?? 'power * 8 * 0.8 / 1000'
  source.spellcheck = false
  const label = el('input')
  label.setAttribute('aria-label', '指标名称')
  label.value = active?.definition.label ?? '每日电费'
  const unit = el('input')
  unit.setAttribute('aria-label', '指标单位')
  unit.value = active?.definition.unit ?? '元'
  const result = el('p', '公式先试算，确认后只在画廊显示读数。')
  const mode = el('select')
  mode.setAttribute('aria-label', '独立验证方式')
  for (const [value, title] of [
    ['tariff', '电费 · 用独立计价规则核对'],
    ['custom', '自定义 · 仅作未验证试算'],
  ]) {
    const option = el('option', title)
    option.value = value
    mode.append(option)
  }
  const use = button('放进画廊', () => {}, 'primary')
  use.disabled = true
  let revision = 0
  const invalidate = () => {
    revision++
    use.disabled = true
    result.className = ''
    result.textContent = '草稿发生了变化，请重新试算。'
  }
  const facts = pair(hours.label, price.label)
  if (active && !active.verified) mode.value = 'custom'
  facts.hidden = mode.value !== 'tariff'
  for (const node of [source, hours.field, price.field, request, label, unit, mode])
    node.oninput = () => {
      facts.hidden = mode.value !== 'tariff'
      invalidate()
    }
  const failure = (e: unknown) => {
    result.textContent =
      reason(e) + (e instanceof ModelFault && e.witness ? '。输入 ' + JSON.stringify(e.witness) : '')
    result.className = 'result fail'
  }
  const validate = () => {
    use.disabled = true
    try {
      const data = { label: label.value, unit: unit.value, expression: source.value }
      const metric =
        mode.value === 'tariff'
          ? tariff(hours.value, price.value, data)
          : indicator(
              variables.map((v) => v.name),
              data,
            )
      const v = metric.read(values)
      result.textContent =
        metric.definition.label +
        ' ' +
        fmt(v, 5) +
        ' ' +
        data.unit +
        ' · ' +
        (metric.verified ? '8 组样本通过，每次变化都会复验。' : '仅语法与数值通过，业务含义未核实。')
      result.className = 'result'
      const at = revision
      use.disabled = false
      use.onclick = () => {
        if (at !== revision) return
        accept(metric)
        panel.close()
      }
    } catch (e) {
      failure(e)
    }
  }
  const author = button(available ? '用本机模型生成' : '本机模型不可用', async () => {
    const at = ++revision
    use.disabled = true
    author.disabled = true
    result.textContent = '正在本机生成公式…'
    try {
      const prompt =
        request.value +
        (mode.value === 'tariff'
          ? ' 每天开灯 ' + hours.value + ' 小时，每度电 ' + price.value + ' 元。'
          : '')
      const draft = await bridge.derive(prompt)
      if (at !== revision || !request.isConnected || !panel.open) return
      source.value = draft.expression
      label.value = draft.label
      unit.value = draft.unit
      validate()
    } catch (e) {
      if (at === revision) failure(e)
    } finally {
      author.disabled = false
    }
  })
  author.disabled = !available
  const tools = [button('独立试算', validate), use]
  if (active)
    tools.push(
      button('移除', () => {
        accept()
        panel.close()
      }),
    )
  body.append(
    el('p', '选择验算方式，再让本机模型根据需求编写公式。你也可以直接编辑表达式。'),
    mode,
    facts,
    el('h3', '交给本机模型的需求'),
    request,
    group(author),
    el('h3', '可用读数'),
    el('p', 'power 为总功率（W），left 和 right 为左右照度（lx）。'),
    pair(label, unit),
    source,
    group(...tools),
    result,
  )
}
