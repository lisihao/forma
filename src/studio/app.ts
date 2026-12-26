import { hasLocalBackend } from '../site-url'
import {
  ArrowUp,
  ChevronDown,
  Square,
  Undo2,
  Redo2,
  History,
  Ellipsis,
  Minus,
  Plus,
  Scan,
  Box,
  Check,
  Layers3,
  Library,
  Calculator,
  TreePine,
  X,
  TriangleAlert,
  Radio,
  Shapes,
  SlidersHorizontal,
  Armchair,
  ShoppingBag,
  WandSparkles,
} from 'lucide'
import {
  byId,
  btn,
  button,
  el,
  entry,
  icon,
  source,
  model,
  report,
  feedback,
  close,
  sheet,
  showReceipt,
  facts,
  message,
  type Receipt,
} from './controls'
import { studioView, number, displayUnit, type LevelStart } from './viewport'
import { StudioSession, type Turn } from '../composer/studio'
import { activeWorldClock } from '../composer/world-clock'
import { authorModelFirst, checkSafetyBoundary } from '../composer/model-first'
import { compileWorldTool } from '../composer/world-actions'
import { splitExamples } from '../spatial/readout-proof'
import { readToolIntent } from '../spatial/tool-intent'
import { roomControls, sceneFacts, toolSummary } from './room-controls'
import { openCataloguePanel } from './catalogue-panel'
import { modelControls, modelFacts } from './model-controls'
import { compileRoomKit } from '../composer/room-kit'
import { discoverModel, readModelFrame } from '../composer/spatial-model'
import opticsKit from '../../examples/optics/studio.json'
import { reviewWorldPlan } from './room-review'
import { worldPlanSchema } from '../composer/world-plan'
import roomReplay from '../../examples/studio/room-replay.json'
import { cleanRequest, layoutFor } from '../composer/intent'
import {
  authorProject,
  experimentValues,
  reviseInput,
  type ProjectAction,
} from '../composer/application'
import { slot, isAlert } from '../composer/scene'
import { laneAt } from '../composer/lanes'
import { download } from './controls'
import { splitFormulaPrompt } from '../modeling/formula-examples'
import { packageApplicationWithResources } from '../composer/portable'
import energy from '../../examples/studio/energy.json'
import packing from '../../examples/studio/packing.json'
import books from '../../examples/studio/books.json'
import numbers from '../../examples/studio/numbers-draft.json'
import lab from '../../examples/studio/mixing.json'

const q = new URLSearchParams(location.search)
const samples = [
  {
    name: '用电沙盘',
    prompt:
      '帮我做一个园区用电沙盘。滨江 35、南园 62、云港 48、华庭 27 万度，高楼沿弧形排开，超过50的标红，显示总用电量。',
  },
  {
    name: '图书流转',
    prompt: '做一个图书流转台。分区为待整理、上架、借出。物件有山海经、史记、红楼梦。借出最多2件。',
  },
  {
    name: '装箱求解',
    prompt:
      '纸箱和木箱各可选0到10个，纸箱每个装4件，成本3元，木箱每个装7件，成本6元。至少装23件，求最低成本。',
  },
  {
    name: '保育林计分',
    prompt:
      '做一个春季植树计分台。云栖 18、白露 24、石涧 12 棵。用树林表示，网格排列，显示平均值，保留最近三次记录。',
  },
  {
    name: '选购清单',
    prompt:
      '做一个陶器选购台。青瓷 129、白釉 95、雾蓝 178 元。用陶瓶排成一排，点选合计，总价不能超过250元。',
  },
]
const savedKey = 'forma.studio/1'
const embedded = document.getElementById('portable')
const optics = !embedded && q.has('optics')
function exampleStudio() {
  const { project } = compileRoomKit(opticsKit)
  const session = new StudioSession(project)
  if (!q.has('blank') && project.model) {
    const candidate = discoverModel(project.model, session.current)
    project.model.program = candidate.program
  }
  return project
}
const replayRoom = !embedded && !optics && q.has('world')
const persist = !embedded && !optics && q.get('persist') !== 'off'
const journal: Receipt[] = []
const starter =
  embedded && embedded.textContent !== 'null'
    ? StudioSession.reopen(JSON.parse(embedded.textContent!))
    : new StudioSession(
        optics
          ? exampleStudio()
          : replayRoom
            ? authorModelFirst(roomReplay.prompt, roomReplay.app).project
            : energy,
      )
const openingReplay = replayRoom ? starter.current : undefined
const openingOptics = optics && !q.has('blank') ? starter.current : undefined
const demoPlan = JSON.stringify(new StudioSession(energy).current.project)
let selection = '',
  conversation = '',
  top = false,
  sourceMode: 'model' | 'rule' = 'rule',
  detected = false,
  sourceChosen = false
let previewReceipt: Receipt | undefined
let problem = ''
if (persist && !q.has('fresh')) {
  try {
    const raw = localStorage.getItem(savedKey)
    if (raw) {
      if (raw.length > 2_000_000) throw Error('文件过长')
      const ticket = starter.begin()
      starter.adopt(starter.load(ticket, JSON.parse(raw)))
    }
  } catch (e) {
    problem = '上次存档无法读取，保留原存档 · ' + message(e)
  }
}
const ask = byId<HTMLTextAreaElement>('ask')
const view = studioView(byId('space'), byId('pins'), {
  select,
  onCharacter(id) {
    if (starter.status === 'preview' && previewReceipt?.worldDraft) {
      editWorld({ guide: true })
      return
    }
    if (starter.status !== 'idle') {
      feedback('采用预览后可以与人物交谈')
      return
    }
    selection = ''
    conversation = id
    view.stage.speak(id)
    controls()
    byId('shortcuts').hidden = true
  },
  level: dragLevel,
  canEdit: () => starter.status === 'idle',
  change(c) {
    try {
      if (starter.status !== 'idle') throw Error('请先完成或取消预览')
      if (starter.shown.project.kind === 'script' && 'id' in c) {
        selection = c.id
        conversation = ''
      }
      apply(c)
    } catch (e) {
      report(e)
      paint()
    }
  },
  error: report,
  zone(i) {
    const p = starter.shown.project
    if (p.kind !== 'lanes') return
    if (!selection) {
      feedback('先点一件物品，再点要送往的分区')
      return
    }
    try {
      apply({ op: 'lane', id: selection, lane: i })
    } catch (e) {
      report(e)
    }
  },
})
const roomControlsUI = roomControls({
  current: () => starter.current,
  stage: view.stage,
  apply,
  select,
  done: () => {
    conversation = ''
    paint()
  },
})
const modeling = modelControls({
  studio: starter,
  paint,
  present,
  edit: apply,
  record,
  failed,
  online: () => detected && !embedded,
})
const clock = activeWorldClock(
  starter,
  (layoutChanged) => {
    store()
    byId('space').dataset.revision = String(starter.revision)
    if (layoutChanged || (starter.current.project.kind === 'script' && starter.current.project.model))
      paint()
    else {
      updateWorldStatus()
      if (conversation) controls()
    }
  },
  report,
)
const pointers = new Set<number>()
function syncClock() {
  clock.sync(!document.hidden && !pointers.size && !byId<HTMLDialogElement>('sheet').open)
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pointers.clear()
  syncClock()
})
window.addEventListener('pagehide', () => {
  if (persist) clock.flush()
  clock.pause()
})
window.addEventListener('pageshow', syncClock)
document.addEventListener(
  'pointerdown',
  (e) => {
    pointers.add(e.pointerId)
    syncClock()
  },
  true,
)
for (const type of ['pointerup', 'pointercancel'] as const)
  document.addEventListener(
    type,
    (e) => {
      pointers.delete(e.pointerId)
      syncClock()
    },
    true,
  )
window.addEventListener('blur', () => {
  pointers.clear()
  syncClock()
})
new MutationObserver(syncClock).observe(byId('sheet'), { attributes: true, attributeFilter: ['open'] })
const field = byId<HTMLInputElement>('load')
const about = (id: string, text: string) => (byId(id).textContent = text)
function store() {
  if (!persist) return
  try {
    const raw = JSON.stringify(starter.save())
    if (raw.length > 2_000_000) throw Error('文件过长')
    localStorage.setItem(savedKey, raw)
  } catch {
    feedback('无法自动保存，可从文件菜单导出', true)
  }
}
function record(receipt: Receipt, start: number) {
  receipt.elapsed = performance.now() - start
  journal.unshift(receipt)
  if (journal.length > 40) journal.pop()
  btn('log').title = '生成记录 · ' + journal.length + ' 次操作'
}
function log() {
  const modelRuns = journal.filter((e) => e.source === '本机模型')
  const sum = (k: 'input' | 'output' | 'cached') =>
    modelRuns.reduce((n, r) => n + (r.usage?.[k] ?? 0), 0)
  sheet(
    '生成记录',
    facts([
      ['本次打开后的请求', modelRuns.length + ' 次本机模型'],
      ['已知输入 / 输出', sum('input') + ' / ' + sum('output') + ' tokens'],
      ['未收到用量', modelRuns.filter((e) => !e.usage).length + ' 次'],
      ['当前绘制', view.stage.backend === 'gpu' ? 'WebGL 2' : 'CPU 软件绘制'],
    ]),
    el(
      'p',
      '仅统计最近 40 条创作记录。拖动、修改读数、撤销和本地验算都不会请求模型。启动示例和文件重开不消耗推理。',
      'note',
    ),
    ...(journal.length
      ? journal.map(showReceipt)
      : [el('p', '还没有生成请求。输入一句话，或从示例开始。')]),
  )
}
function showMath() {
  const app = starter.shown,
    p = app.project,
    rows: HTMLElement[] = []
  if (p.kind === 'scene') {
    const plan = p.plan
    rows.push(
      facts([
        ['计算', plan.formula],
        ['读数', number(app.reading!) + ' ' + plan.unit],
        ...app.state.layout.objects.map((o, i): [string, string] => [
          slot(i) + ' · ' + plan.items[i].name,
          number(o.fields.amount) +
            (plan.items[i].unit ?? plan.unit) +
            (plan.mode === 'pick' ? (o.fields.chosen ? ' · 已选' : ' · 未选') : ''),
        ]),
      ]),
    )
    if (plan.alert)
      rows.push(el('p', '单项 ' + plan.alert.op + ' ' + plan.alert.value + plan.unit + ' 标红。'))
    if (plan.link) {
      const l = plan.link,
        n = app.state.tools.find((t) => t.def.unit === 'cm' && t.def.action === 'show')!.reading!
      rows.push(
        el(
          'p',
          l.from +
            ' 至 ' +
            l.to +
            ' · 中心' +
            (l.metric === 'grid' ? '直角距离' : '直线距离') +
            ' ' +
            number(n) +
            ' 厘米。' +
            (l.alert ? '距离 ' + l.alert.op + ' ' + l.alert.value + ' 厘米时标红。' : '') +
            (l.block ? '距离 ' + l.block.op + ' ' + l.block.value + ' 厘米时拒绝移动。' : ''),
        ),
      )
    }
    if (plan.summaryLimit !== undefined)
      rows.push(el('p', '预算 ' + number(plan.summaryLimit) + plan.unit + '。超过预算时仍可试选。'))
    if (plan.guard)
      rows.push(
        el(
          'p',
          '当' +
            (plan.guard.basis === 'sum' ? '合计' : '单项') +
            ' ' +
            plan.guard.op +
            ' ' +
            plan.guard.value +
            plan.unit +
            ' 时拒绝修改。',
        ),
      )
    rows.push(
      el(
        'p',
        '模型高度表示读数的绝对值，相对于当前最高项缩放。' +
          (plan.mode === 'pick' ? '未选中项按零计入公式。' : '') +
          '拖动改变位置，点击模型或名称调整台账。',
        'note',
      ),
    )
  } else if (p.kind === 'lanes') {
    rows.push(
      facts(
        p.plan.lanes.map((title, i) => [
          title,
          app.state.layout.objects.filter((o) => laneAt(p.plan, o.pose.x) === i).length + ' 件',
        ]),
      ),
      el(
        'p',
        '以底座中心所在的分区计数。可以拖动物件，也可以点物件再指定分区。' +
          (p.plan.limit
            ? '“' + p.plan.lanes[p.plan.limit.lane] + '”最多放 ' + p.plan.limit.max + ' 件。'
            : ''),
      ),
    )
  } else if (p.kind === 'script') {
    if (p.model) rows.push(...modelFacts(app))
    rows.push(sceneFacts(app))
  } else {
    const { plan: m, labels } = p.plan,
      a = app.assessment!,
      result = app.result!
    for (const output of app.outputs)
      rows.push(
        facts([
          [output.name, number(output.value) + ' ' + displayUnit(output.unit)],
          ['表达式', output.formula],
          ['量程', output.min + ' – ' + output.max + ' ' + displayUnit(output.unit)],
        ]),
      )
    const describe = (s: string) =>
      s.replace(/[A-Za-z]\w*/g, (k) =>
        Object.hasOwn(m.inputs, k) ? number(m.inputs[k].value) : (labels[k] ?? k),
      )
    rows.push(
      facts([
        [
          '目标',
          (m.objective.direction === 'min' ? '最小化 ' : '最大化 ') + describe(m.objective.formula),
        ],
        ...m.constraints.map((c, i): [string, string] => [
          '约束 ' + (i + 1),
          describe(c) + ' · ' + (a.checks[i] ? '满足' : '未满足'),
        ]),
        ['当前', number(a.score) + ' ' + displayUnit(m.objective.unit)],
        ['网格复核', number(result.tested) + ' 组，' + number(result.feasible) + ' 组可行'],
      ]),
    )
    if (result.best)
      rows.push(
        el('p', '网格最优方案'),
        facts([
          ...Object.entries(result.best.values).map(([k, v]): [string, string] => [
            labels[k] ?? k,
            number(v),
          ]),
          ['目标值', number(result.best.score) + ' ' + displayUnit(m.objective.unit)],
        ]),
      )
    rows.push(
      el(
        'p',
        (p.examples ? '独立输入示例已通过。' : '未附额外的独立算例。') +
          '只在声明的有限范围和步长内复核。公式所依赖的外部事实仍需确认。',
        'note',
      ),
    )
  }
  rows.push(source('应用声明', p), source('场景与动作', app.script))
  sheet('计算依据', ...rows)
}
function constants() {
  const current = starter.current.project
  if (current.kind !== 'experiment') return
  const rows = Object.entries(current.instruments?.editable ?? {}).map(([id, range]) => {
    const entry = current.plan.plan.inputs[id],
      label = current.plan.labels[id] ?? id
    const field = el('input')
    field.type = 'number'
    field.min = String(range.min)
    field.max = String(range.max)
    field.step = 'any'
    field.value = String(entry.value)
    field.setAttribute('aria-label', label)
    const group = el('div', undefined, 'assumption')
    group.append(
      el('label', label),
      field,
      el('span', displayUnit(entry.unit, label)),
      button(
        '重新求解',
        () => {
          const proposed = reviseInput(current, id, field.valueAsNumber)
          openData(
            proposed,
            '本地求解',
            label +
              ' ' +
              entry.value +
              ' → ' +
              field.valueAsNumber +
              ' ' +
              displayUnit(entry.unit, label),
          )
        },
        Calculator,
        'primary',
      ),
    )
    return group
  })
  sheet(
    '修改模型参数',
    ...rows,
    el('p', '修改后重新检查整个网格。旧候选和原参数下的验算样本会失效，撤销可返回旧版本。', 'note'),
  )
}
function updateWorldStatus() {
  const area = byId('worldStatus')
  const app = starter.shown
  area.hidden = app.project.kind !== 'script'
  if (area.hidden) return
  const lines: string[] = []
  if (app === openingOptics && app.project.kind === 'script' && app.project.model) {
    const m = app.project.model
    lines.push((m.calibration?.length ?? 0) + ' 组标定 · ' + m.examples.length + ' 组独立核对')
  }
  const tick = app.state.tools.find((t) => t.def.event === 'tick' && t.def.targetState)
  if (tick?.def.targetState) {
    const count = app.state.states?.[tick.def.targetState] ?? 0
    lines.push(tick.def.title + ' · 每 ' + tick.def.intervalSec + ' 秒 · ' + number(count) + ' 次')
  }
  for (const t of app.state.tools.filter((t) => t.def.action === 'show' && t.reading !== undefined)) {
    if (t.def.value !== 'total') lines.push(t.def.title + ' ' + number(t.reading!) + ' ' + t.def.unit)
  }
  area.replaceChildren(...lines.map((text) => el('span', text)))
}
function paintSummary() {
  const a = starter.shown,
    p = a.project
  const sourceLabel =
    starter.status === 'preview'
      ? '预览中'
      : JSON.stringify(a.project) === demoPlan
        ? '示例数据'
        : '本地应用'
  about('title', p.plan.title)
  const extra = byId('related')
  extra.replaceChildren()
  updateWorldStatus()
  const explain = byId('explain')
  explain.className = ''
  const title = btn('indicator')
  title.className = ''
  about('value', number(a.reading ?? 0))
  if (p.kind === 'scene') {
    const hot = p.plan.alert,
      c = a.state.layout.objects.filter((o) => isAlert(o.fields.amount, hot)).length
    about('metric', p.plan.readout)
    about('unit', p.plan.unit)
    about('context', sourceLabel + ' · ' + p.plan.items.length + ' 个物件')
    if (p.plan.summaryLimit !== undefined) {
      const limit = p.plan.summaryLimit,
        over = a.reading! > limit
      explain.textContent =
        (over
          ? '超预算 ' + number(a.reading! - limit)
          : '预算内 · 剩余 ' + number(limit - a.reading!)) + p.plan.unit
      explain.prepend(icon(over ? TriangleAlert : Check, 15))
      explain.classList.toggle('hot', over)
    } else if (hot) {
      const relation = { '>': '高于', '<': '低于', '>=': '不低于', '<=': '不高于' }[hot.op]
      explain.textContent = c + ' 项' + relation + ' ' + hot.value + p.plan.unit
      explain.prepend(icon(c ? TriangleAlert : Check, 15))
      explain.classList.toggle('hot', c > 0)
    } else {
      explain.textContent =
        p.plan.mode === 'pick'
          ? '点选物件加入或移出清单'
          : p.plan.mode === 'tally'
            ? '点物件加分，点名称调整'
            : '点击数字查看计算依据'
    }
    const mem = a.state.tools.find((t) => t.def.action === 'remember')
    if (mem) extra.append(button('记录 ' + mem.memory.length, memory, History))
    extra.append(button('重排', arrangePanel, Layers3))
  } else if (p.kind === 'lanes') {
    about('context', sourceLabel + ' · ' + p.plan.lanes.length + ' 个分区')
    about('metric', p.plan.lanes.at(-1)!)
    about('unit', '件')
    explain.textContent = p.plan.limit
      ? p.plan.lanes[p.plan.limit.lane] + '区上限 ' + p.plan.limit.max + ' 件'
      : '拖进分区改变进度'
    extra.append(button('物件清单', items, Library))
  } else if (p.kind === 'script') {
    const room = a.definition.room,
      projection = a.view(),
      count = projection.rows.length
    const shop = projection.rows.some((row) => row.item.priceFen !== undefined)
    const over = a.state.budgetFen > 0 && projection.totalFen > a.state.budgetFen
    about(
      'context',
      (a === openingReplay ? '本机生成回放' : a === openingOptics ? '标定推导' : sourceLabel) +
        ' · ' +
        number(room.w) +
        ' × ' +
        number(room.d) +
        ' m',
    )
    about('metric', shop ? '购物篮' : '陈列')
    about('value', shop ? '¥' + number(projection.totalFen / 100) : String(count))
    about('unit', shop ? (a.state.budgetFen ? ' / ¥' + number(a.state.budgetFen / 100) : '') : '件')
    explain.textContent = over
      ? '已超预算 ' + number((projection.totalFen - a.state.budgetFen) / 100) + ' 元'
      : projection.clear
        ? '通道畅通 · 预留 ' + number(room.clearance) + ' m'
        : '布局受阻，查看标红物件'
    explain.prepend(icon(over || !projection.clear ? TriangleAlert : Check, 15))
    explain.classList.toggle('hot', over || !projection.clear)
    if (starter.status === 'idle') {
      extra.append(
        button(
          shop ? '购物篮 · ' + a.state.basket.length : '物件清单',
          roomControlsUI.list,
          shop ? ShoppingBag : Library,
        ),
      )
      const actions = a.definition.actions ?? []
      if (actions.length === 1)
        extra.append(button(actions[0].label, () => apply({ op: 'action', name: actions[0].name })))
      else if (actions.length)
        extra.append(
          button('场景动作', () =>
            sheet(
              '场景动作',
              ...actions.map((action) =>
                entry(action.label, action.description ?? '', () => {
                  apply({ op: 'action', name: action.name })
                  close()
                }),
              ),
            ),
          ),
        )
      if (!embedded) extra.append(button('新工具', addWorldTool, WandSparkles))
      if (a.state.tools.some((t) => t.memory.length)) extra.append(button('历史布局', memory, History))
    }
    if (p.model) modeling.summary(a, extra)
  } else {
    const model = p.plan.plan,
      best = a.result?.best
    const score = a.assessment!
    about('context', sourceLabel + ' · ' + number(a.result!.tested) + ' 组候选')
    about('metric', p.instruments?.objectiveLabel ?? '当前值')
    about('unit', displayUnit(model.objective.unit))
    explain.textContent = score.feasible ? '已满足约束' : '尚未满足全部约束'
    explain.prepend(icon(score.feasible ? Check : TriangleAlert, 15))
    explain.classList.toggle('hot', !score.feasible)
    if (best) {
      const values = experimentValues(p.plan, a.state)
      const same = Object.entries(best.values).every(([k, v]) => values[k] === v)
      if (same) extra.append(button('查看最优解', showMath, Check))
      else {
        const b = button(
          '试用最优解',
          () => localPreview({ op: 'best' }, '本地求解', '逐点复核网格最优解'),
          Calculator,
        )
        b.id = 'solve'
        extra.append(b)
      }
    } else extra.append(button('网格内无解', showMath, TriangleAlert))
    if (p.instruments?.editable && Object.keys(p.instruments.editable).length) {
      const label = Object.keys(p.instruments.editable)[0],
        v = model.inputs[label]
      extra.append(
        button(
          (p.plan.labels[label] ?? label).replace(/[（(][^）)]+[）)]$/u, '') +
            ' ' +
            number(v.value) +
            ' ' +
            displayUnit(v.unit, p.plan.labels[label]),
          constants,
          SlidersHorizontal,
        ),
      )
    }
  }
  for (const b of extra.querySelectorAll('button')) b.disabled = starter.status !== 'idle'
}
function items() {
  const a = starter.shown
  sheet(
    '物件清单',
    ...a.view().rows.map((r) =>
      entry(r.item.name, '选择并调整位置或读数', () => {
        close()
        select(r.id)
      }),
    ),
  )
}
function memory() {
  const t = starter.current.state.tools.find((t) => t.def.action === 'remember')
  if (!t) return
  sheet(
    '最近的方案',
    el('p', '每次修改后，符合条件的方案会出现在这里。切换应用声明会开始一组新记录。', 'note'),
    ...t.memory.map((m, i) =>
      entry(
        i === 0 ? '最近一次' : '记录 ' + (i + 1),
        m.objects
          .map(
            (o, j) =>
              starter.current.definition.catalogue[j].name +
              ' ' +
              number(o.fields.amount) +
              (o.fields.chosen ? ' ✓' : ''),
          )
          .join(' · '),
        () => {
          close()
          localPreview({ op: 'restore', tool: t.id, at: i }, '本地修改', '恢复记录 ' + (i + 1))
        },
      ),
    ),
  )
}
function arrangePanel() {
  sheet(
    '重新摆放',
    el('p', '整组摆位先预演，一次撤销即可返回原处。', 'note'),
    ...(['row', 'arc', 'grid'] as const).map((l, i) =>
      entry(['排成一排', '排成弧形', '排成网格'][i], '保留读数和已选物件', () => {
        close()
        localPreview({ op: 'arrange', layout: l }, '批量重排', '重新摆放全部物件')
      }),
    ),
  )
}
function apply(action: ProjectAction) {
  const pending = starter.status === 'awaiting',
    before = starter.revision
  starter.apply(action)
  if (pending && starter.revision !== before) feedback('已保留刚才的修改，原生成请求已取消')
  else feedback('')
  store()
  paint()
}
function dragLevel(d: LevelStart) {
  const capture = byId('pins'),
    pid = d.event.pointerId,
    from = d.event.clientY,
    epoch = starter.revision,
    abort = new AbortController()
  capture.setPointerCapture(pid)
  let latest = d.start
  function end(accept: boolean) {
    abort.abort()
    if (capture.hasPointerCapture(pid)) capture.releasePointerCapture(pid)
    if (accept && starter.status === 'idle' && starter.revision === epoch && latest !== d.start) {
      try {
        setField(d.id, d.key, latest)
      } catch (e) {
        report(e)
        paint()
      }
    } else paint()
  }
  const listen = { signal: abort.signal }
  capture.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerId !== pid) return
      if (starter.status !== 'idle' || starter.revision !== epoch) {
        end(false)
        return
      }
      const raw = d.start + ((from - e.clientY) / (d.bottom - d.top)) * (d.max - d.min)
      const n = Math.max(
        0,
        Math.min(Math.floor((d.max - d.min) / d.step + 1e-9), Math.round((raw - d.min) / d.step)),
      )
      const amount = Number((d.min + d.step * n).toFixed(6))
      if (amount === latest) return
      try {
        const preview = starter.previewValue(d.id, d.key, amount)
        latest = amount
        view.render(preview, selection, false)
        about('value', number(preview.reading!))
        about('explain', preview.assessment?.feasible ? '试算 · 已满足约束' : '试算 · 尚未满足约束')
        byId('explain').classList.toggle('hot', !preview.assessment?.feasible)
      } catch (e) {
        report(e)
        end(false)
      }
    },
    listen,
  )
  capture.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId === pid) end(true)
    },
    listen,
  )
  capture.addEventListener(
    'pointercancel',
    (e) => {
      if (e.pointerId === pid) end(false)
    },
    listen,
  )
  capture.addEventListener(
    'lostpointercapture',
    (e) => {
      if (e.pointerId === pid) end(false)
    },
    listen,
  )
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') end(false)
    },
    listen,
  )
}
function setField(id: string, k: string, n: number) {
  const state = starter.current.state.layout.objects.find((o) => o.id === id)
  if (!state) throw Error('物件已变化，请重新选择')
  apply({ op: 'set', id, fields: { [k]: n } })
}
function select(id: string, fromLabel = true) {
  if (starter.status === 'preview' && previewReceipt?.worldDraft) {
    const item = starter.shown.state.layout.objects.findIndex((o) => o.id === id)
    if (item >= 0) editWorld({ item })
    return
  }
  if (starter.status !== 'idle') {
    feedback('请先完成或取消当前预览')
    return
  }
  const p = starter.current.project,
    obj = starter.current.state.layout.objects.find((o) => o.id === id)
  if (!obj) return
  conversation = ''
  if (p.kind === 'script') {
    selection = id
    if (starter.current.state.tools.some((t) => t.def.event === 'click')) {
      try {
        apply({ op: 'click', id })
      } catch (error) {
        report(error)
        paint()
      }
    } else paint()
    return
  }
  selection = selection === id ? '' : id
  if (p.kind === 'scene' && p.plan.mode === 'pick') {
    selection = id
    try {
      setField(id, 'chosen', obj.fields.chosen ? 0 : 1)
    } catch (e) {
      report(e)
      paint()
    }
    return
  }
  if (!fromLabel && p.kind === 'scene' && p.plan.mode === 'tally') {
    selection = id
    try {
      setField(id, 'amount', obj.fields.amount + (p.plan.step ?? 1))
    } catch (e) {
      report(e)
    }
    return
  }
  feedback('')
  paint()
}
function controls() {
  const div = byId('selection')
  div.replaceChildren()
  const a = starter.current,
    p = a.project,
    objects = a.state.layout.objects
  const i = objects.findIndex((o) => o.id === selection)
  div.hidden = i < 0 || starter.status !== 'idle'
  if (starter.status === 'idle' && p.kind === 'script' && conversation) {
    roomControlsUI.characterPanel(div, conversation)
    return
  }
  if (div.hidden) return
  const object = objects[i]
  div.append(el('strong', a.definition.catalogue.find((item) => item.key === object.key)!.name))
  if (p.kind === 'experiment' && i >= Object.keys(p.plan.plan.variables).length) {
    const meter = a.outputs[i - Object.keys(p.plan.plan.variables).length]
    div.append(
      el('span', number(meter.value) + ' ' + displayUnit(meter.unit)),
      button('查看推导', showMath, Calculator),
    )
  } else if (p.kind === 'scene' && p.plan.countSelected) {
    div.append(button(object.fields.chosen ? '取消选中' : '选中这件', () => select(object.id)))
  } else if (p.kind === 'lanes') {
    p.plan.lanes.forEach((label, j) => {
      const b = button(label, () => apply({ op: 'lane', id: object.id, lane: j }))
      b.disabled = laneAt(p.plan, object.pose.x) === j
      div.append(b)
    })
  } else if (p.kind === 'script') {
    if (p.model) modeling.editObject(div, object.id)
    roomControlsUI.objectPanel(div, object.id)
  } else {
    const key = p.kind === 'scene' ? 'amount' : slot(i),
      value = object.fields[key]
    const spec = p.kind === 'experiment' ? Object.values(p.plan.plan.variables)[i] : undefined
    const unit =
      p.kind === 'scene'
        ? (p.plan.items[i].unit ?? p.plan.unit)
        : displayUnit(spec!.unit, a.definition.catalogue[i].name)
    const step = p.kind === 'scene' ? (p.plan.step ?? 1) : spec!.step
    const input = el('input')
    input.type = 'number'
    input.step = String(step)
    input.value = String(value)
    input.setAttribute('aria-label', p.kind === 'scene' ? p.plan.metric : '数量')
    if (spec) {
      input.min = String(spec.min)
      input.max = String(spec.max)
    }
    const commit = () => {
      if (!Number.isFinite(input.valueAsNumber)) throw Error('请输入有效数字')
      setField(object.id, key, input.valueAsNumber)
    }
    const minus = button('', () => setField(object.id, key, Number((value - step).toFixed(8))), Minus)
    const plus = button('', () => setField(object.id, key, Number((value + step).toFixed(8))), Plus)
    minus.setAttribute('aria-label', '减少')
    plus.setAttribute('aria-label', '增加')
    if (spec) {
      minus.disabled = value - step < spec.min - 1e-8
      plus.disabled = value + step > spec.max + 1e-8
    }
    input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        try {
          commit()
        } catch (err) {
          report(err)
        }
      }
    }
    div.append(minus, input, plus)
    if (unit) div.append(el('span', unit, 'unit'))
    div.append(button('写入', commit, Check))
  }
  const b = button(
    '',
    () => {
      selection = ''
      paint()
    },
    X,
  )
  b.setAttribute('aria-label', '取消选择')
  div.append(b)
}

function paint(fit = false) {
  if (fit) conversation = ''
  const awaiting = starter.status === 'awaiting',
    preview = starter.status === 'preview'
  btn('undo').disabled = !starter.canUndo || preview
  btn('redo').disabled = !starter.canRedo || preview
  btn('examples').disabled = awaiting
  btn('source').disabled = awaiting
  ask.disabled = awaiting
  btn('go').replaceChildren(icon(awaiting ? Square : ArrowUp, 21))
  btn('go').title = awaiting ? '停止生成' : '生成预览'
  btn('go').setAttribute('aria-label', btn('go').title)
  byId('composer').hidden = preview || !!embedded
  byId('confirm').hidden = !preview
  if (!preview) byId('pending').hidden = true
  const world = starter.shown.project.kind === 'script'
  byId('shortcuts').hidden = preview || awaiting || !!selection || !!embedded || !!conversation || world
  document.body.classList.toggle('world', world)
  const modeled = starter.shown.project.kind === 'script' && !!starter.shown.project.model
  document.body.classList.toggle('modeled', modeled)
  byId('space').dataset.phase = starter.status
  byId('space').dataset.kind = starter.shown.project.kind
  byId('space').dataset.revision = String(starter.revision)
  if (fit) {
    top = false
    btn('plan').setAttribute('aria-pressed', 'false')
  }
  about(
    'hint',
    modeled
      ? '拖动物件改变距离 · 点标签调参数 · 点读数看依据'
      : world
        ? '拖动家具或靠垫 · 空白处环视 · 方向键移动'
        : starter.shown.project.kind === 'lanes'
          ? '拖动物件分区 · 空白处转动视角'
          : '拖动物件摆放 · 空白处转动视角',
  )
  paintSummary()
  controls()
  view.render(starter.shown, selection, fit)
  syncClock()
}
function switchSource() {
  const s = btn('source')
  s.replaceChildren(
    icon(sourceMode === 'model' ? Radio : SlidersHorizontal, 16),
    el('span', sourceMode === 'model' ? '本机模型' : '本地规则'),
    icon(ChevronDown, 13),
  )
  s.title = sourceMode === 'model' ? '本机模型 · 更换生成方式' : '本地规则 · 更换生成方式'
  s.setAttribute('aria-label', s.title)
}
function sourcePanel() {
  const use = (value: typeof sourceMode) => {
    sourceMode = value
    sourceChosen = true
    switchSource()
    close()
    ask.focus()
  }
  sheet(
    '生成方式',
    entry(
      '本机模型',
      detected
        ? 'Apple 本机模型可用。模型给出场景或关系，框架核对后预演。'
        : '当前未检测到本机模型。确认系统可用后可再试。',
      () => use('model'),
    ),
    entry('本地规则', '支持明确列举的数值、分区、整数配比和常用修改，不发送模型请求。', () =>
      use('rule'),
    ),
    el(
      'p',
      '直接修改数字、换造型、重排和撤销始终在本地执行。更复杂的数学关系可导入带单位和算例的声明。',
      'note',
    ),
  )
}
function setAsk(s: string) {
  ask.value = s
  ask.style.height = 'auto'
  ask.style.height = Math.min(116, Math.max(29, ask.scrollHeight)) + 'px'
  if (s) {
    ask.focus()
    ask.setSelectionRange(s.length, s.length)
  }
}
function isEdit(t: string) {
  const p = starter.current.project
  if (
    p.kind === 'scene' &&
    p.plan.mode === 'pick' &&
    /^(?:总价|总额|合计|预算)(?:不能|不许|至多|不得|最多|不超过|上限|限额|(?:为|是)?\d)/.test(t) &&
    !/[、:]/.test(t)
  )
    return true
  if (p.kind === 'scene' && /测距|距离|间距|连线|相距/.test(t) && !/(?:做一个|新建|创建)/.test(t))
    return true
  return (
    p.kind === 'scene' &&
    !/(?:新建|生成|做一个|创建|设计|搭建|给我做|重做一个|建一个|分区为)/.test(t) &&
    (/^(?:改|换|排成|把|将|加上|调整|更新|取消|禁止|不允许|只算|设为|步长|记住|记录|保留|公式|显示|重新排|用.+表示)/.test(
      t,
    ) ||
      p.plan.items.some(
        (i) => t.includes(i.name) && /(?:改到|改成|设为|调成|增加|减少|加上|减去|改为)/.test(t),
      ))
  )
}
function editWorld(target?: Parameters<typeof reviewWorldPlan>[2]) {
  const original = previewReceipt,
    approval = starter.approval
  if (!original?.worldDraft || !approval) return
  reviewWorldPlan(
    original.worldDraft,
    (next) => {
      const t0 = performance.now()
      const out = authorModelFirst(original.request, next)
      starter.amend(approval, out.project, out.pendingConfirm)
      original.outcome = '已由本机修改的草案替换'
      present(
        {
          source: '编辑声明',
          request: original.request,
          worldDraft: next,
          elapsed: 0,
          outcome: '',
          checks: out.checks,
          compileMs: performance.now() - t0,
          notes: ['已在本机调整并重新试算，原始模型回复保留在生成记录中。', ...out.assumptions],
        },
        t0,
        true,
      )
    },
    target,
  )
}
function present(r: Receipt, t0: number, fit: boolean) {
  const approval = starter.approval
  if (!approval) throw Error('请先生成预览')
  const acknowledge = byId<HTMLInputElement>('acknowledge')
  const pending = approval.pending
  btn('editDraft').hidden = !r.worldDraft
  r.pending = pending
  byId('pendingList').replaceChildren(...pending.map((p) => el('li', p.reason)))
  byId('pending').hidden = !pending.length
  acknowledge.checked = false
  btn('adopt').disabled = true
  acknowledge.onchange = null
  previewReceipt = r
  r.normalized = starter.shown.project
  r.outcome = '等待采用'
  record(r, t0)
  const meta = [
    r.source,
    r.usage ? r.usage.input + ' 入 / ' + r.usage.output + ' 出 tokens' : '未调用模型',
    r.elapsed >= 100 ? (r.elapsed / 1000).toFixed(2) + ' 秒' : r.elapsed.toFixed(1) + ' ms',
  ]
  about(
    'previewTitle',
    starter.shown.project.plan.title +
      ' · ' +
      (r.changes?.length ? '核对了 ' + r.changes.length + ' 处变更' : '预览'),
  )
  about('proof', meta.join(' · '))
  selection = ''
  feedback('')
  paint(fit)
  void view
    .ready()
    .then(() => {
      if (approval !== starter.approval) return
      r.readyMs = performance.now() - t0
      const update = () => {
        if (approval === starter.approval)
          btn('adopt').disabled = !!pending.length && !acknowledge.checked
      }
      acknowledge.onchange = update
      update()
    })
    .catch((e) => {
      if (approval !== starter.approval) return
      r.outcome = '资源未就绪，不能采用'
      report(e)
    })
}
function failed(t: Turn, r: Receipt, e: unknown, time: number, retry = true) {
  const stale = !starter.awaiting(t) && t.signal.aborted
  if (starter.awaiting(t)) starter.cancel(t)
  r.outcome = stale ? '已取消，未采用' : '未采用 · ' + message(e)
  record(r, time)
  if (!stale) {
    report(e)
    paint()
    if (
      retry &&
      r.source === '本机模型' &&
      !byId<HTMLDialogElement>('sheet').open &&
      !/新增指标|新指标|新读数|新增计算/.test(r.request)
    ) {
      const original = r.request,
        rev = starter.revision
      const again = button('用本地规则预演', () => {
        if (ask.value !== original || starter.revision !== rev || starter.status !== 'idle')
          throw Error('输入已变，请重新发送')
        return submit(original, undefined, true)
      })
      byId('feedback').append(again)
    }
  }
}
function localPreview(action: ProjectAction, origin: Receipt['source'], request: string) {
  if (starter.status !== 'idle') return
  const t0 = performance.now(),
    turn = starter.begin()
  const receipt: Receipt = { source: origin, request, elapsed: 0, outcome: '' }
  try {
    starter.propose(turn, action)
    if (action.op === 'best') receipt.checks = starter.shown.result?.tested
    present(receipt, t0, false)
  } catch (e) {
    failed(turn, receipt, e, t0)
  }
}
function addWorldTool() {
  if (starter.status !== 'idle') return
  const text = el('textarea')
  text.maxLength = 500
  text.rows = 4
  text.setAttribute('aria-label', '描述新工具')
  text.placeholder = '例如，购物篮变化时，在墙上显示总价打九折后的金额，单位元。'
  sheet(
    '给这个空间加一个工具',
    el(
      'p',
      '描述触发时机和要显示的结果。可用购物篮金额、物件数量、通道和尺寸。只有采用后才会生效。',
      'note',
    ),
    text,
    button(
      sourceMode === 'model' ? '用本机模型预演' : '用本地规则预演',
      async () => {
        const request = checkSafetyBoundary(text.value)
        const demand = splitExamples(request)
        const t0 = performance.now(),
          turn = starter.begin()
        const r: Receipt = {
          source: sourceMode === 'model' ? '本机模型' : '本地规则',
          request,
          elapsed: 0,
          outcome: '',
        }
        close()
        paint()
        try {
          feedback('正在检查新工具，原有物件和布局会保留', false, 0)
          const draft =
            sourceMode === 'model'
              ? await model(demand.prompt, 'tool', turn.signal, r)
              : readToolIntent(demand.prompt)
          if (!starter.awaiting(turn)) throw Error('这次工具请求已取消')
          const start = performance.now()
          const { tool, proof } = compileWorldTool(starter.current, request, draft)
          const summary = toolSummary(tool)
          const pending = [{ field: 'tool', value: tool, reason: tool.title + ' · ' + summary }]
          starter.propose(turn, { op: 'install', tool }, pending)
          r.changes = [summary]
          r.checks = proof?.after.length ?? 1
          r.evidence = proof ?? tool
          r.compileMs = performance.now() - start
          present(r, t0, false)
        } catch (error) {
          failed(turn, r, error, t0)
        }
      },
      WandSparkles,
      'primary',
    ),
  )
  text.focus()
}
async function submit(input: string, replay?: unknown, useRules = false) {
  if (starter.status === 'awaiting') {
    stop()
    return
  }
  if (starter.status !== 'idle') return
  if (!input.trim()) {
    choose()
    return
  }
  const viaModel = sourceMode === 'model' && !useRules && !replay
  const prompt = viaModel || replay ? checkSafetyBoundary(input) : cleanRequest(input)
  if (!viaModel && !replay && /不要|不是|不想|无需|不用|不必|不得不/.test(prompt))
    throw Error('请直接写出希望采用的规则或摆法，原应用未改动')
  const metric = !replay && /^(?:新增指标|新指标|新增计算|新读数)/.test(prompt)
  const edit = !viaModel && !replay && !metric && isEdit(prompt)
  const arrangement = edit && layoutFor(prompt)
  if (
    edit &&
    arrangement &&
    /^(?:(?:重新|重|改|调整|换|排|摆|排列|重新排列|摆放|全部)(?:为|成|到)?|把物件排成)?(?:一排|直线|弧形|网格|一字|方阵)(?:排列|摆放|排开)?[。!]?$/.test(
      prompt,
    )
  ) {
    localPreview({ op: 'arrange', layout: arrangement }, '批量重排', input)
    return
  }
  const t0 = performance.now(),
    turn = starter.begin()
  const r: Receipt = {
    source: replay
      ? '模型重放'
      : edit
        ? '本地修改'
        : sourceMode === 'model' && !useRules
          ? '本机模型'
          : '本地规则',
    request: input,
    outcome: '',
    elapsed: 0,
  }
  try {
    if (metric) {
      const p = starter.current.project
      if (p.kind !== 'scene' || p.plan.mode === 'pick')
        throw Error('请先打开一个数值应用，例如用电沙盘')
      const question = splitFormulaPrompt(input, p.plan.items.length)
      const vars = p.plan.items.map((item, i) => ({
        name: slot(i),
        unit: item.unit ?? p.plan.unit,
        label: item.name,
      }))
      const literal = question.prompt.match(/(?:公式|算式)\s*[:：=]?\s*([a-zA-Z0-9_+*\/().,\s-]+)/)
      let term: { expression: string; label: string; unit: string }
      if (literal) {
        term = { expression: literal[1].trim(), label: '新指标', unit: p.plan.unit }
        r.source = '本地规则'
      } else {
        if (sourceMode !== 'model') throw Error('请在正文中给出公式，或选择本机模型推导。')
        feedback('本机只收到需求和变量，验算数据留在页面', false, 0)
        paint()
        term = (await model(
          question.prompt.replace(/\s+/g, ' '),
          'relation',
          turn.signal,
          r,
          vars,
        )) as typeof term
        if (!starter.awaiting(turn)) throw Error('生成请求已失效')
        if (term.unit && term.unit !== p.plan.unit)
          throw Error('模型给出的结果单位与现场单位不一致，未应用')
      }
      const { proof } = starter.formula(
        turn,
        term.label,
        term.expression,
        question.samples,
        question.allowAffineRepair,
      )
      r.evidence = proof.rows
      r.checks = proof.checked
      r.changes = [
        proof.corrected
          ? '原式 ' + proof.original + ' 未通过。按明确的线性假设拟合为 ' + proof.formula
          : '算例通过 · ' + proof.formula,
      ]
      r.notes = ['验算段未发给模型。有限样本不能证明式子对所有输入都成立。']
    } else if (edit) {
      r.changes = starter.revise(turn, prompt).changes
      r.notes = ['更改应用定义后，旧版的记录仍可随撤销恢复。']
    } else {
      let raw: unknown = replay
      if (raw) r.raw = raw
      if (viaModel) {
        feedback('正在本机生成，场景里现有的修改已保留', false, 0)
        paint()
        raw = await model(prompt, 'app', turn.signal, r)
      }
      if (!starter.awaiting(turn)) throw Error('此请求已取消')
      const compileStart = performance.now()
      const out = viaModel ? authorModelFirst(prompt, raw) : authorProject(prompt, raw)
      if (
        out.project.kind === 'script' &&
        raw &&
        typeof raw === 'object' &&
        'kind' in raw &&
        raw.kind === 'world'
      )
        r.worldDraft = worldPlanSchema.parse(raw)
      r.checks = out.checks
      r.changes = out.corrections
      r.notes = out.assumptions
      starter.preview(turn, out.project, out.pendingConfirm)
      r.compileMs = performance.now() - compileStart
    }
    present(r, t0, true)
  } catch (e) {
    failed(turn, r, e, t0)
  }
}
function stop() {
  const was = starter.status
  if (was === 'idle') return
  if (was === 'preview' && previewReceipt) previewReceipt.outcome = '已取消，未采用'
  starter.cancel()
  selection = ''
  previewReceipt = undefined
  feedback(was === 'awaiting' ? '已停止，原应用保持不变' : '')
  paint(true)
}
function undo(redo = false) {
  const moved = redo ? starter.redo() : starter.undo()
  if (!moved) return
  selection = ''
  feedback('')
  previewReceipt = undefined
  store()
  paint(true)
}
function openData(v: unknown, from: Receipt['source'], name: string, ticket?: Turn) {
  if (!ticket && starter.status !== 'idle') throw Error('请先完成当前操作')
  const t0 = performance.now(),
    turn = ticket ?? starter.begin()
  const r: Receipt = { source: from, request: name, elapsed: 0, outcome: '' }
  try {
    if (!v || typeof v !== 'object') throw Error('请打开一份应用声明或存档')
    if ('format' in v && v.format === 'forma.room-kit/1') {
      const room = compileRoomKit(v)
      r.notes = room.assumptions
      starter.preview(turn, room.project)
    } else if ('format' in v) starter.load(turn, v)
    else if ('kind' in v) starter.preview(turn, v)
    else if ('variables' in v)
      starter.preview(turn, {
        kind: 'experiment',
        plan: { title: '我的计算模型', plan: v, labels: {} },
      })
    else starter.preview(turn, { kind: 'scene', plan: v })
    if (starter.shown.result) r.checks = starter.shown.result.tested
    close()
    present(r, t0, true)
  } catch (e) {
    failed(turn, r, e, t0)
  }
}
function editor() {
  const area = el('textarea')
  area.setAttribute('aria-label', '可编辑的应用声明')
  area.spellcheck = false
  area.value = JSON.stringify(starter.current.project, null, 2)
  sheet(
    '编辑应用声明',
    el('p', '这里只接受数据和有界表达式。未通过的修改会保留原应用。', 'note'),
    area,
    button(
      '检查并预览',
      () => {
        if (area.value.length > 100_000) throw Error('应用声明应小于 10 万字符')
        openData(JSON.parse(area.value), '编辑声明', '使用编辑后的应用声明')
      },
      Check,
      'primary',
    ),
  )
}
function measureChoice() {
  const p = starter.current.project
  if (p.kind !== 'scene' || p.plan.items.length < 2) return []
  const phrase = '测量' + p.plan.items[0].name + '和' + p.plan.items[1].name + '的中心距离，小于2米标红'
  const options = [
    entry('在当前应用上加一条测距线', phrase, () => {
      close()
      setAsk(phrase)
    }),
  ]
  if (p.plan.mode !== 'pick') {
    const names = p.plan.items.map((i) => i.name)
    const cases = [
      new Array(names.length).fill(0),
      ...names.map((_, i) => names.map((_, j) => Number(i === j))),
      names.map((_, i) => i + 2),
    ]
    const metric =
      '新增指标：用' +
      names[0] +
      '的两倍加上' +
      names[1] +
      '的数值' +
      (names.length > 2 ? '，其余项不参与计算' : '') +
      '，结果单位不变。假定线性。验算：' +
      cases.map((v) => v.join(',') + '→' + (v[0] * 2 + v[1])).join('；')
    options.push(
      entry('开发新指标并独立验算', metric, () => {
        close()
        setAsk(metric)
      }),
    )
  }
  return options
}
function choose() {
  if (starter.status !== 'idle') return
  sheet(
    '从一句话开始',
    el('p', '点一项填入创作栏，改成自己的说法再发送。', 'note'),
    entry('用一句话生成真实比例的房间', roomReplay.prompt, () => {
      close()
      if (detected) {
        sourceMode = 'model'
        sourceChosen = true
        switchSource()
      }
      setAsk(roomReplay.prompt)
      if (!detected) feedback('房间生成需要本机模型。也可以在示例里选择回放。')
    }),
    entry('回放客厅草案', '使用已保存的本机输出，重新编译和试算。本次不会调用模型。', () => {
      close()
      return submit(roomReplay.prompt, roomReplay.app)
    }),
    entry('混合实验台', '用公开数学声明生成仪表，调整输入量，改变容器初温后再求解。', () =>
      openData(lab, '打开文件', '混合实验 · 调整输入量与假设'),
    ),
    ...measureChoice(),
    ...samples.map((s) =>
      entry(s.name, s.prompt, () => {
        close()
        setAsk(s.prompt)
      }),
    ),
    entry('重放一次真实的计算错误', '小模型把总量写成了固定的平均值，看看框架如何修正。', () => {
      close()
      return submit(samples[0].prompt, numbers)
    }),
    entry('打开装箱算例', '使用已核验的建模声明，离线调整数量、试用最省钱的组合。', () =>
      openData(packing, '打开文件', '装箱 · 三组独立算例'),
    ),
  )
}
function catalogueEntry() {
  return entry('从网页布置房间', '用商品尺寸和价格生成可试摆、可核价的房间。', () => {
    if (starter.status !== 'idle') throw Error('请先完成当前预览')
    const revision = starter.revision
    openCataloguePanel((result, source) => {
      if (starter.status !== 'idle' || revision !== starter.revision)
        throw Error('当前应用已改变，请重新打开清单')
      const time = performance.now(),
        turn = starter.begin()
      try {
        const project = result.project
        starter.preview(turn, project)
        present(
          {
            source: '本地修改',
            request: '从网页布置房间',
            outcome: '等待采用',
            elapsed: 0,
            notes: result.warnings,
            evidence: source,
            changes:
              project.kind === 'script' ? project.script.definition.catalogue.map((c) => c.name) : [],
          },
          time,
          true,
        )
      } catch (error) {
        if (starter.awaiting(turn) || starter.approval) {
          starter.cancel()
          previewReceipt = undefined
          paint()
        }
        throw error
      }
    })
  })
}
function files() {
  // Capture partial timer periods when saving an active room. The modal
  // pauses the clock; its close notification restores the remaining delay.
  if (starter.status === 'idle') clock.flush()
  const a = starter.current
  if (embedded) {
    sheet(
      '离线应用',
      ...(starter.status === 'idle' && a.project.kind === 'script' ? [catalogueEntry()] : []),
      entry('保存当前操作', '导出记录，可在 Forma 创作台继续打开。', () => {
        download(a.project.plan.title, starter.save())
        close()
      }),
      ...(starter.status === 'idle'
        ? [
            entry('打开已保存的操作', '导入应用存档。离线时只能使用文件内已有的素材。', () => {
              close()
              field.click()
            }),
          ]
        : []),
      entry('查看计算依据', '检查物件、公式和约束。', showMath),
      el('p', '当前页面离线运行。重新打开会回到导出时的状态。', 'note'),
    )
    return
  }
  const rows: HTMLElement[] = [
    entry('导出当前应用', '下载声明和已采用的操作，可在另一台电脑上打开。', () => {
      download(a.project.plan.title, starter.save())
      close()
    }),
    entry('导出应用声明', '只保留初始定义，便于交给编程代理继续编辑。', () => {
      download(a.project.plan.title + '-声明', a.project)
      close()
    }),
  ]
  if (starter.status === 'idle')
    rows.unshift(
      entry('导出独立应用', '生成可直接打开的单个 HTML 文件，附带当前状态，可离线使用。', () =>
        exportApp(),
      ),
    )
  if (starter.status === 'idle')
    rows.push(
      catalogueEntry(),
      entry('打开摄影棚', '用物件间的实际距离试算布光，也可以从标定数据重新建模。', () =>
        openData(opticsKit, '打开文件', '摄影棚声明'),
      ),
      entry('打开本地文件', '可读应用存档、蓝图、数理计划及独立算例。', () => {
        close()
        field.click()
      }),
      entry('编辑应用声明', '查看公式、单位、分区、条件与动作。', editor),
      entry('恢复启动示例', '先预览，原应用可用撤销找回。', () =>
        openData(energy, '打开文件', '用电沙盘示例'),
      ),
      entry('打开图书流转台', '使用离线分区示例，拖动书本办理借出。', () =>
        openData(books, '打开文件', '图书流转示例'),
      ),
    )
  sheet(
    '文件与开发工具',
    ...rows,
    el('p', '应用保存在本机浏览器中。生成记录只留在本页，文件不含对话和模型用量。', 'note'),
  )
}
field.onchange = async () => {
  const file = field.files?.[0]
  field.value = ''
  if (!file || starter.status !== 'idle') return
  const turn = starter.begin()
  try {
    if (file.size > 2_000_000) throw Error('文件不能超过 2 MB')
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
    if (starter.awaiting(turn)) openData(data, '打开文件', file.name, turn)
  } catch (e) {
    if (starter.cancel(turn)) report(e)
  }
}
async function exportApp() {
  const snapshot = starter.save()
  const revision = starter.revision
  const response = await fetch('./forma-runtime.html')
  if (!response.ok) throw Error('离线播放器不可用')
  const html = await packageApplicationWithResources(snapshot, await response.text())
  if (starter.revision !== revision) throw Error('应用已发生变化，请重新导出')
  const anchor = el('a'),
    url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  anchor.href = url
  anchor.download = snapshot.project.plan.title.replace(/[\\/:*?"<>|]/g, '_') + '.html'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
  close()
  feedback('已打包为离线应用 · ' + (new Blob([html]).size / 1_000_000).toFixed(2) + ' MB')
}
function jump() {
  sheet(
    'Forma 应用',
    entry('日光摄影棚', '移动灯架，按实际距离重新求解，试试不同的优化目标。', './studio.html?optics'),
    entry('配载工作台', '用一段话配置户外作业规则，在二维和三维中完成同一任务。', './field.html'),
    entry('资产装配', '导入三维物件、拆装部件，检查换版前后的绑定。', './objects.html'),
    entry('客厅试摆', '试坐真实尺寸的沙发，找出挡路的靠垫。', './home.html'),
    entry('开发台', '查看场景脚本、修改测量并重放。', './workshop.html'),
    entry('空间建模实验室', '试试灯光、单摆和步道。', './lab.html'),
    entry('生活空间', '走到展厅或书房，拿起物品交谈。', './places.html'),
  )
}
function init() {
  const mobile = matchMedia('(max-width: 639px)')
  const hint = () => {
    ask.placeholder = mobile.matches ? '想做什么应用？' : '描述一个新应用，或说说要改哪里'
  }
  hint()
  mobile.addEventListener('change', hint)
  btn('nav').append(icon(ChevronDown, 16))
  btn('nav').onclick = jump
  btn('undo').append(icon(Undo2))
  btn('undo').onclick = () => undo()
  btn('redo').append(icon(Redo2))
  btn('redo').onclick = () => undo(true)
  btn('log').prepend(icon(History))
  btn('log').onclick = log
  if (embedded) {
    document.title = starter.current.project.plan.title + ' · Forma'
    btn('log').hidden = true
    btn('nav').textContent = '离线应用'
    btn('nav').onclick = files
    btn('nav').title = '离线应用说明'
    document.querySelector('.logo')?.setAttribute('aria-label', 'Forma')
  }
  btn('file').append(icon(Ellipsis, 21))
  btn('file').onclick = files
  btn('indicator').onclick = showMath
  btn('examples').append(icon(Shapes, 20))
  btn('examples').onclick = choose
  btn('source').onclick = sourcePanel
  switchSource()
  btn('fit').append(icon(Scan))
  btn('fit').onclick = () => {
    view.reset()
    top = false
    btn('plan').setAttribute('aria-pressed', 'false')
  }
  btn('plan').append(icon(Box))
  btn('plan').onclick = () => {
    top = !top
    view.stage.topDown(top)
    btn('plan').setAttribute('aria-pressed', String(top))
  }
  btn('in').append(icon(Plus))
  btn('in').onclick = () => view.stage.zoom(0.82)
  btn('out').append(icon(Minus))
  btn('out').onclick = () => view.stage.zoom(1.22)
  btn('discard').onclick = stop
  btn('editDraft').onclick = () => editWorld()
  btn('details').onclick = () =>
    sheet(
      '生成依据',
      ...(previewReceipt ? [showReceipt(previewReceipt)] : []),
      button('查看当前公式', showMath, Calculator),
    )
  btn('adopt').onclick = () => {
    const approval = starter.approval
    if (!approval) return
    try {
      if (btn('adopt').disabled) return
      starter.adopt(approval, byId<HTMLInputElement>('acknowledge').checked)
      if (previewReceipt) previewReceipt.outcome = '已采用'
      previewReceipt = undefined
      selection = ''
      conversation = ''
      setAsk('')
      store()
      paint()
    } catch (e) {
      report(e)
    }
  }
  byId('composer').onsubmit = (e) => {
    e.preventDefault()
    submit(ask.value).catch(report)
  }
  ask.oninput = () => {
    ask.style.height = 'auto'
    ask.style.height = Math.min(116, Math.max(29, ask.scrollHeight)) + 'px'
  }
  ask.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      submit(ask.value).catch(report)
    }
  }
  document.addEventListener('keydown', (e) => {
    if (byId<HTMLDialogElement>('sheet').open || e.isComposing) return
    if (e.key === 'Escape') {
      if (starter.status !== 'idle') stop()
      else {
        selection = ''
        conversation = ''
        paint()
      }
    }
    if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return
    if (starter.shown.project.kind === 'script' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-0.18, 0],
        ArrowRight: [0.18, 0],
        ArrowUp: [0, 0.18],
        ArrowDown: [0, -0.18],
        w: [0, 0.18],
        a: [-0.18, 0],
        s: [0, -0.18],
        d: [0.18, 0],
      }
      if (Object.hasOwn(moves, e.key)) {
        e.preventDefault()
        view.stage.walk(...moves[e.key])
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && starter.status !== 'preview') {
      e.preventDefault()
      undo(e.shiftKey)
    }
  })
  const short = byId('shortcuts')
  const roomShortcut = button(
    '客厅回放',
    () => {
      if (detected) {
        sourceMode = 'model'
        sourceChosen = true
        switchSource()
        setAsk(roomReplay.prompt)
      } else return submit(roomReplay.prompt, roomReplay.app)
    },
    Armchair,
  )
  short.append(roomShortcut)
  for (const [i, g] of [
    [1, Library],
    [2, Calculator],
    [3, TreePine],
  ] as const)
    short.append(button(samples[i].name, () => setAsk(samples[i].prompt), g))
  view.stage.backend === 'cpu' && byId('space').setAttribute('data-cpu', 'true')
  paint(true)
  if (problem) feedback(problem, true)
  if (q.has('diagnostics'))
    Object.defineProperty(window, '__studio', {
      configurable: true,
      get: () => ({
        project: starter.shown.project,
        state: structuredClone(starter.shown.state),
        revision: starter.revision,
        status: starter.status,
        assessment: starter.shown.assessment,
        reading: starter.shown.reading,
        result: starter.shown.result,
        boundLights: view.stage.boundLights,
        lighting: view.stage.lighting,
        modelFrame:
          starter.shown.project.kind === 'script' && starter.shown.project.model
            ? readModelFrame(starter.shown.project.model, starter.shown)
            : undefined,
        receipts: structuredClone(journal),
        pending: starter.approval?.pending,
        figures: view.stage.characters(),
        clear: starter.shown.view().clear,
        ready: view.ready,
        draws: view.stage.draws,
        backend: view.stage.backend,
        hit: view.stage.hit,
        projectPoint: view.stage.project,
        projectPart: view.stage.projectPart,
      }),
    })
  if (!embedded && hasLocalBackend() && !q.has('offline'))
    fetch('/api/models/status', { signal: AbortSignal.timeout(4000) })
      .then(
        async (r) =>
          r.ok &&
          r.headers.get('content-type')?.includes('application/json') &&
          (await r.json()).available === true,
      )
      .then((yes) => {
        detected = !!yes
        if (yes) roomShortcut.replaceChildren(icon(Armchair), document.createTextNode('生成房间'))
        if (!sourceChosen && yes) {
          sourceMode = 'model'
          switchSource()
        }
      })
      .catch(() => {})
}
init()
