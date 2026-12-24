import {
  RotateCcw,
  Undo2,
  Redo2,
  ChevronDown,
  Ellipsis,
  History,
  Ship,
  Warehouse,
  TramFront,
  Scan,
  Timer,
  ArrowUp,
  Layers,
  X,
  ArrowDownToLine,
  AlertTriangle,
  Box,
  Grid2x2,
  Tags,
  Minus,
  Plus,
  SlidersHorizontal,
  BookOpenText,
  Download,
  FileUp,
  Route,
  CircleCheck,
  ClipboardCheck,
  Braces,
  CircleHelp,
  ArrowLeft,
  type IconNode,
} from 'lucide'
import { z } from 'zod'
import {
  openStackScript,
  parseStackSpec,
  StackSession,
  checkStack,
  stackMove,
  type StackSpec,
} from '../spatial/stacks'
import { readStackPolicy } from '../composer/stack-plan'
import brief from '../../examples/field/brief.json'
import replay from '../../examples/field/replay.json'
import { createDeckView, slotCode, type DeckView } from './deck-view'
import { renderPlan } from './plan-view'
import {
  $,
  control,
  el,
  icon,
  setIcon,
  button,
  entry,
  present,
  leave,
  modal,
  toast,
  run,
  report,
  more,
  siteName,
  download,
  thumb,
} from './ui'
import { createEditor, describePlan, replaySource, type Revision } from './editor'
import { createStudy } from './study-ui'
import type { StudyView } from './study'
import { installGestures } from './gestures'
import Solver from './solver-worker?worker&inline'

const query = new URLSearchParams(location.search)
const ask = $<HTMLTextAreaElement>('ask')
const initial = () => {
  const answer = readStackPolicy(replay.prompt, replay.receipt.stack)
  if (answer.decision !== 'apply') throw Error('无法重放已存草案')
  // Only stock and the prior placement come from the operator. The plan
  // is compiled from the actual stored model response, never the scoring key.
  return {
    app: new StackSession({
      name: brief.name,
      items: brief.items,
      slots: brief.slots,
      plan: answer.plan,
    }),
    origin: replaySource(),
  }
}
let free: Revision = initial()
const previous: Revision[] = [],
  future: Revision[] = []
let preview: StackSession | undefined,
  surface: DeckView | undefined,
  noGpu = false
let view: StudyView = query.get('view') === '2d' ? '2d' : '3d'
let selected = '',
  range: 'pending' | 'all' = 'pending',
  generation = 0
let usedView: StudyView = view
const current = () => preview ?? study.current?.app ?? free.app
const shown = () => study.current?.task.mode ?? view
const open = () => !modal.open && (!study.current || study.current.phase === 'running')
const sessionName = 'forma.field.work.v1'
const persist =
  !query.has('fresh') && !query.has('automation') && !navigator.webdriver && !query.has('study')
let invalidFile = false
if (persist)
  try {
    const saved = localStorage.getItem(sessionName)
    if (saved)
      free = {
        app: openStackScript(JSON.parse(saved)),
        origin: { source: '打开文件', outcome: '重新打开上一次的摆放' },
      }
  } catch {
    invalidFile = true
  }
function save() {
  if (!persist || invalidFile || study.current) return
  try {
    localStorage.setItem(sessionName, JSON.stringify(free.app.script))
  } catch {
    toast('无法自动保存，可以从文件菜单导出。', true)
  }
}
const study = createStudy({
  ready: () => !noGpu && !editor.busy,
  render: () => {
    paint()
    surface?.reset()
  },
  onBefore: () => {
    generation++
    gestures.stop()
    selected = ''
    range = 'pending'
    toast('')
  },
  onExit: () => {
    generation++
    gestures.stop()
    selected = ''
    range = 'pending'
    paint()
    surface?.reset()
  },
})
function commit(next: Revision) {
  if (study.current) throw Error('正在计时，请先退出对照。')
  previous.push(free)
  if (previous.length > 12) previous.shift()
  future.length = 0
  preview = undefined
  free = next
  if (next.origin.source === '本机生成' && next.origin.prompt === ask.value) {
    ask.value = ''
    resizeInput()
  }
  generation++
  selected = ''
  range = 'pending'
  toast('')
  paint()
  if (usedView === '3d') surface?.reset()
  save()
  toast('已采用 · 可以撤销')
}
const editor = createEditor({
  current: () => free,
  canEdit: () => !study.current,
  preview: (app) => {
    preview = app
    selected = ''
    paint()
  },
  commit,
})

function showRecords() {
  editor.history(free.origin)
}
function activate3D() {
  if (noGpu) return false
  if (!surface) {
    const fallback = () => {
      noGpu = true
      view = '2d'
      if (study.current) study.failed()
      else {
        paint()
        toast('三维绘制不可用，已切换为可操作的二维货位图。', true)
      }
    }
    try {
      surface = createDeckView($('three'), fallback)
    } catch {
      noGpu = true
      view = '2d'
      toast('设备未提供 WebGL 2，已打开二维货位图。', true)
      return false
    }
  }
  return true
}
function switchView(mode: StudyView) {
  if (study.current || editor.busy) return
  if (mode === '3d' && !activate3D()) {
    toast('此设备未提供 WebGL 2。请在启用图形加速的浏览器中再试。', true)
    return
  }
  generation++
  gestures.stop()
  view = mode
  paint()
}
function label(i: number, spec: StackSpec) {
  return i < 0 ? '待装' : slotCode(i, spec.plan.columns)
}
function cargoName(id: string, spec: StackSpec) {
  return spec.items.find((item) => item.id === id)!
}
function balanceText(s: StackSpec) {
  const a = checkStack(s),
    mass = a.totals
  if (a.issues.length)
    return a.issues.map((issue) => label(issue.slot, s) + ' ' + issue.message).join(' · ')
  if (a.delta > s.plan.balanceT)
    return (
      (mass[0] > mass[1] ? 'A' : 'B') +
      ' 排较重 · 相差 ' +
      a.delta +
      ' 吨，上限 ' +
      s.plan.balanceT +
      ' 吨'
    )
  if (a.pending.length) return '还有 ' + a.pending.length + ' 件待装'
  return '全部在位，载重与叠放均合规'
}
const queueOrder = new WeakMap<StackSession, string[]>()
function renderRail(spec: StackSpec) {
  const a = checkStack(spec),
    [massA, massB] = a.totals
  $('massA').textContent = massA + ' 吨'
  $('massB').textContent = massB + ' 吨'
  $('weightA').style.width = (massA + massB ? (massA / (massA + massB)) * 100 : 50) + '%'
  const loaded = el('strong', String(spec.items.length - a.pending.length))
  loaded.append(el('small', '/ ' + spec.items.length))
  $('load').replaceChildren(loaded, el('span', '件已装'), el('span', '载重 ' + (massA + massB) + ' 吨'))
  const alerts = a.issues.length > 0 || a.delta > spec.plan.balanceT
  const compact = matchMedia('(max-width: 460px)').matches
  const text = a.issues.length
    ? compact
      ? a.issues.length + ' 项冲突'
      : label(a.issues[0].slot, spec) +
        ' · ' +
        a.issues[0].message +
        (a.issues.length > 1 ? ' 等 ' + a.issues.length + ' 项' : '')
    : '相差 ' +
      a.delta +
      ' 吨' +
      (compact ? ' / 限 ' + spec.plan.balanceT : ' · 上限 ' + spec.plan.balanceT + ' 吨')
  $('delta').replaceChildren(icon(alerts ? AlertTriangle : CircleCheck, 16), el('span', text))
  $('delta').classList.toggle('issue', alerts)
  $('delta').title = balanceText(spec)
  // Keep the same position for a row after loading it. A rushed click should
  // not silently pick up the next item that moved under the pointer.
  const queue = queueOrder.get(current()) ?? []
  for (const id of a.pending) if (!queue.includes(id)) queue.push(id)
  queueOrder.set(current(), queue)
  if (!queue.length) range = 'all'
  for (const [id, title, total, pressed] of [
    [
      'waiting',
      !a.pending.length && queue.length ? '本批已装' : '待装',
      a.pending.length || queue.length,
      range === 'pending',
    ],
    ['all', '全部货物', spec.items.length, range === 'all'],
  ] as const) {
    const b = control(id)
    b.replaceChildren(document.createTextNode(title), el('small', String(total)))
    b.setAttribute('aria-pressed', String(pressed))
    b.disabled = !total
  }
  const table = $('manifest'),
    prior = table.scrollTop
  const cards = (range === 'all' ? spec.items : queue.map((id) => cargoName(id, spec))).map((item) => {
    const i = spec.slots.findIndex((s) => s.includes(item.id)),
      loc = label(i, spec)
    const row = el('button', undefined, 'cargo')
    row.type = 'button'
    row.dataset.cargo = item.id
    row.setAttribute('aria-pressed', String(item.id === selected))
    row.setAttribute(
      'aria-label',
      item.id + ' ' + item.name + ' ' + item.massT + ' 吨 第 ' + item.rank + ' 批 ' + loc,
    )
    if (a.issues.some((issue) => issue.slot === i)) row.classList.add('error')
    if (range === 'pending' && i >= 0) row.classList.add('stowed')
    const desc = el('span', undefined, 'desc')
    desc.append(el('strong', item.name), el('small', item.id + (i < 0 ? '' : ' · ' + loc)))
    const price = el('span', item.massT + ' 吨', 'amount')
    price.append(el('small', range === 'pending' && i >= 0 ? '已装 ' + loc : '第 ' + item.rank + ' 批'))
    row.append(thumb(item), desc, price)
    return row
  })
  table.replaceChildren(...cards)
  table.scrollTop = prior
  // A short, live brief explains the job before the first interaction. Leave
  // the measured tasks and the working area for a long inventory unchanged.
  const goal = $('goal')
  goal.hidden = !!study.current || !!selected || range !== 'pending' || cards.length > 2
  if (!goal.hidden) {
    const { order, heavyBelow, balanceT } = spec.plan
    const heading = a.pending.length
      ? '把剩下的 ' + a.pending.length + ' 件货物装好'
      : a.complete
        ? '可以导出配载单了'
        : '调整摆放，再核验'
    const rules = [
      order && '先卸的在上',
      heavyBelow && '重箱在下',
      balanceT ? '两排相差不超过 ' + balanceT + ' 吨' : '两排必须一样重',
    ]
      .filter(Boolean)
      .join('，')
    goal.querySelector('h3')!.textContent = heading
    goal.querySelector('p')!.textContent = a.complete
      ? '全部货物已就位。提交后可保存每垛的顺序、重量和核验结果。'
      : (a.pending.length ? '把货物拖到货位，核验后导出配载单。' : '') + rules + '。'
  }
  const sel = $('selection')
  sel.replaceChildren()
  sel.hidden = true
  if (selected) {
    const item = cargoName(selected, spec)
    const loc = spec.slots.findIndex((s) => s.includes(selected)),
      where = label(loc, spec)
    if (item) {
      sel.hidden = false
      const heading = el('div', undefined, 'headline')
      const clear = button('', () => select(''), '', X)
      clear.setAttribute('aria-label', '取消选择')
      heading.append(el('strong', where + ' · ' + item.name + ' ' + item.id), clear)
      const top = loc < 0 || spec.slots[loc].at(-1) === selected
      sel.append(
        heading,
        el(
          'p',
          item.massT +
            ' 吨 · 第 ' +
            item.rank +
            ' 批 · ' +
            (top ? '点目标货位放置' : '上层有货，需先移开'),
        ),
      )
      if (loc >= 0 && top)
        sel.append(button('退回待装区', () => move(item.id, -1), 'return', ArrowDownToLine))
    }
  }
  control('submit').replaceChildren(
    icon(ClipboardCheck),
    document.createTextNode(a.complete ? '提交配载单' : '提交核验'),
  )
}
function paint() {
  const mode = shown(),
    spec = current().spec
  const trial = study.current
  if (mode === '3d' && !activate3D()) {
    if (trial) {
      study.failed()
      return
    }
    usedView = '2d'
  } else usedView = mode
  const is3 = usedView === '3d'
  $('area').dataset.mode = usedView
  $('work').classList.toggle('studying', !!trial)
  $('trial').hidden = !trial
  $('command').hidden = !!trial
  $('hint').hidden = !!trial
  $('files').hidden = !!trial
  for (const id of ['mode2', 'mode3']) {
    const b = control(id)
    b.setAttribute('aria-pressed', String(id === (is3 ? 'mode3' : 'mode2')))
    b.disabled = !!trial || (id === 'mode3' && noGpu)
  }
  control('project').disabled = !!trial
  const compare = control('compare')
  compare.setAttribute('aria-label', trial ? '退出对照' : '计时对照')
  compare.title = trial ? '退出对照' : '计时对照'
  compare.replaceChildren(icon(trial ? ArrowLeft : Timer), el('span', compare.title))
  control('undo').disabled = !(current().canUndo || (!trial && previous.length))
  control('redo').disabled = !(current().canRedo || (!trial && future.length))
  $('two').hidden = is3
  $('viewtools').hidden = !is3
  $('siteGlyph').replaceChildren(
    icon(spec.plan.site === 'yard' ? Warehouse : spec.plan.site === 'rail' ? TramFront : Ship, 26),
  )
  $('sceneTitle').textContent = spec.name + ' · ' + siteName[spec.plan.site]
  $('sceneMeta').textContent =
    spec.plan.columns * 2 +
    ' 个货位 · ' +
    spec.plan.tiers +
    ' 层 · 每垛 ' +
    spec.plan.cellLimitT +
    ' 吨'
  if (is3) {
    $('two').replaceChildren()
    surface!.show(spec, selected)
  } else {
    surface?.pause()
    const prev = $('two').firstElementChild
    const left = prev?.scrollLeft ?? 0,
      top = prev?.scrollTop ?? 0
    renderPlan($('two'), spec, selected)
    $('two').firstElementChild!.scrollTo(left, top)
  }
  renderRail(spec)
  const { source, receipt } = free.origin
  const used = receipt ? ' · ' + receipt.usage.input + ' 入 / ' + receipt.usage.output + ' 出' : ''
  const copy = source === '模型回放' ? '生成回放 · 本次 0 tokens' : source + used
  $('history').replaceChildren(icon(History, 16), el('span', copy))
  $('helper').textContent = selected
    ? '点目标货位放下 · 再点同一件取消'
    : is3
      ? '点货位标记拿放 · 拖动空白环视 · 滚轮缩放'
      : '点选或拖动货物，再选目标货位'
  $('helper').hidden = ask.offsetHeight > 60
  $('tip').hidden = true
}
function observe() {
  if (study.current?.phase === 'running') study.dispatch({ type: 'observe' })
}
function select(id: string) {
  if (study.current && study.dispatch({ type: 'select' }).ended) return
  selected = id
  paint()
}
function pick(hit: { id?: string; slot?: number }) {
  const spec = current().spec
  const i = hit.slot,
    fromRail = i === undefined
  if (fromRail) {
    if (
      hit.id &&
      selected &&
      !spec.slots.some((slot) => slot.includes(hit.id!)) &&
      spec.slots.some((slot) => slot.includes(selected))
    ) {
      // Inspecting another item in the manifest only changes the selection.
      select(hit.id)
      return
    }
    select(hit.id === selected ? '' : (hit.id ?? ''))
    return
  }
  if (i < 0) {
    select('')
    return
  }
  const id = hit.id ?? spec.slots[i]?.at(-1)
  if (selected) {
    if (id === selected) {
      select('')
      return
    }
    move(selected, i)
    return
  }
  if (id) {
    select(id)
    return
  }
  toast(label(i, spec) + ' 是空位。先选择要放入的货物。')
}
function move(id: string, dest: number) {
  const app = current()
  let problem: string | undefined
  if (study.current) {
    const result = study.dispatch({ type: 'move', id, dest })
    if (result.ended) return
    problem = result.message
  } else {
    try {
      app.move(id, dest)
      future.length = 0
    } catch (error) {
      problem = error instanceof Error ? error.message : '无法移动货物'
    }
  }
  if (problem) {
    toast(problem, true)
    return
  }
  generation++
  selected = ''
  save()
  paint()
  toast(id + (dest === -1 ? ' 已退回待装区' : ' 已放入 ' + label(dest, app.spec)), false, 1300)
}
function revision(redo = false) {
  if (!open()) return
  if (study.current) {
    const result = study.dispatch({ type: redo ? 'redo' : 'undo' })
    if (result.ended || !result.changed) return
  } else {
    if (redo && future.length) {
      previous.push(free)
      free = future.pop()!
    } else if (!(redo ? free.app.redo() : free.app.undo())) {
      if (redo || !previous.length) return
      future.push(free)
      free = previous.pop()!
    }
  }
  generation++
  gestures.stop()
  selected = ''
  paint()
  save()
}
const gestures = installGestures({
  surface: () => (usedView === '3d' ? surface : undefined),
  allowed: open,
  spec: () => current().spec,
  selected: () => selected,
  generation: () => generation,
  select,
  act: pick,
  move,
  observe,
})

function rules(submitted = false) {
  const spec = current().spec,
    a = current().assessment
  const rows: HTMLElement[] = [
    describePlan(spec.plan),
    el(
      'p',
      '取用批次越小，越早卸货。仅可移动顶层。每垛必须同时满足层数、重量与次序要求。两排差额在提交时核验。',
    ),
  ]
  const messages = a.issues.map((issue) => label(issue.slot, spec) + ' · ' + issue.message)
  if (a.delta > spec.plan.balanceT)
    messages.push(
      (a.totals[0] > a.totals[1] ? 'A' : 'B') +
        ' 排较重，两排相差 ' +
        a.delta +
        ' 吨，上限 ' +
        spec.plan.balanceT +
        ' 吨。',
    )
  if (a.pending.length) messages.push('待装 ' + a.pending.length + ' 件 · ' + a.pending.join('、'))
  rows.unshift(
    el(
      'p',
      messages.length ? messages.join('\n') : '货物已全部在位，载重与叠放规则通过。',
      messages.length ? 'text issue' : 'text',
    ),
  )
  if (submitted && a.complete)
    rows.push(
      entry(
        '导出配载单',
        '保存每一垛的货物、重量、取用批次及校验结果。',
        () => download('forma-manifest.json', { format: 'forma.manifest/1', ...spec, assessment: a }),
        Download,
      ),
    )
  rows.push(button(submitted && a.complete ? '完成' : '继续试排', leave, 'primary'))
  present(submitted ? (a.complete ? '核验通过' : '还有问题需要处理') : '配载规则', rows)
}
function submit() {
  if (study.current) {
    const result = study.dispatch({ type: 'submit' })
    if (result.ended) return
  }
  rules(true)
}
function offer() {
  if (study.current) return
  const app = free.app,
    version = app.revision,
    t = performance.now()
  const worker = new Solver()
  const close = () => worker.terminate()
  present(
    '正在本机试算',
    [el('p', '在 2,000 个状态的预算内寻找最少移动方案。已有布局保持不变。'), button('取消', leave)],
    { close },
  )
  worker.onerror = () => {
    close()
    report(Error('试算无法运行，当前布局未变。'))
  }
  worker.onmessage = ({ data }) => {
    close()
    if (!modal.open || free.app !== app || app.revision !== version || study.current) return
    if (data.error) {
      report(Error(data.error))
      return
    }
    const result = z
      .strictObject({
        status: z.enum(['limit', 'solved', 'infeasible']),
        examined: z.number().int().min(0).max(2000),
        steps: z.array(z.strictObject({ id: z.string(), dest: z.number().int() })).max(12),
        reason: z.string().max(320),
      })
      .parse(data.result)
    const rows: HTMLElement[] = []
    const before = app.spec
    let proof = before
    for (const step of result.steps) proof = stackMove(proof, step.id, step.dest)
    if (result.status === 'solved' && !checkStack(proof).complete) {
      report(Error('候选没有通过重放，未应用。'))
      return
    }
    rows.push(
      el(
        'p',
        result.reason +
          ' · 检查 ' +
          result.examined +
          ' 个状态 · 含启动 ' +
          Math.round(performance.now() - t) +
          ' ms · 0 tokens',
        'text',
      ),
    )
    result.steps.forEach((step, index) => {
      const cargo = cargoName(step.id, before)
      rows.push(
        el('p', index + 1 + '. ' + cargo.id + ' ' + cargo.name + ' → ' + label(step.dest, before)),
      )
    })
    if (result.steps.length) {
      rows.push(
        button(
          '采用第一步',
          () => {
            if (free.app !== app || app.revision !== version || study.current)
              throw Error('摆放已变化，请重新试算')
            leave()
            move(result.steps[0].id, result.steps[0].dest)
          },
          'primary',
        ),
      )
    }
    if (result.status === 'solved' && !result.steps.length)
      rows.push(el('p', '当前布局已满足全部规则。'))
    rows.push(button('保留原布局', leave))
    present(result.status === 'solved' ? '最少移动 ' + result.steps.length + ' 步' : '试算结果', rows)
  }
  worker.postMessage(app.spec)
}
function openSet(title: string, items: HTMLElement[]) {
  present(title, items)
}
function fill(text: string) {
  leave()
  ask.value = text
  resizeInput()
  ask.focus()
}
function examples() {
  openSet('用一句话改造场地', [
    el('p', '沿用这份清单和已有位置。你可以改写示例，核对模型草案后再采用。'),
    entry('货船甲板', brief.prompt, () => fill(brief.prompt), Ship),
    entry(
      '露天堆场',
      '做个露天货场，分两排，每排5格，能放到三层，一格承重36吨。两排必须一样重。先取货物在上层，叠放不比较谁更重。',
      () =>
        fill(
          '做个露天货场，分两排，每排5格，能放到三层，一格承重36吨。两排必须一样重。先取货物在上层，叠放不比较谁更重。',
        ),
      Warehouse,
    ),
    entry(
      '铁路平车',
      '铁路平车装载清单，左右两排，每排4个格位，最高2层，每格载重20吨。两排相差不超4吨。先卸在上，重货在下。',
      () =>
        fill(
          '铁路平车装载清单，左右两排，每排4个格位，最高2层，每格载重20吨。两排相差不超4吨。先卸在上，重货在下。',
        ),
      TramFront,
    ),
  ])
}
function resizeInput() {
  ask.style.height = '0'
  ask.style.height = ask.scrollHeight + 'px'
  $('helper').hidden = ask.offsetHeight > 60
}
function inspectFile(file: File) {
  if (file.size > 2_000_000) throw Error('文件不能超过 2 MB')
  const base = free.app,
    rev = base.revision
  return file.text().then((text) => {
    if (study.current || editor.busy || base !== free.app || base.revision !== rev) return
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw Error('无法读取 JSON 文件')
    }
    const app =
      parsed && typeof parsed === 'object' && 'definition' in parsed
        ? openStackScript(parsed)
        : new StackSession(parseStackSpec(parsed))
    const spec = app.spec
    preview = app
    paint()
    present(
      '检查导入的应用',
      [
        el('p', spec.name + ' · ' + spec.items.length + ' 件货物', 'text'),
        describePlan(spec.plan),
        button(
          '采用导入',
          () => {
            if (base !== free.app || rev !== base.revision || study.current)
              throw Error('场景已变化，请重新导入')
            leave()
            commit({ app, origin: { source: '打开文件', outcome: '已导入' } })
          },
          'primary',
        ),
      ],
      {
        close: () => {
          preview = undefined
          paint()
        },
      },
    )
  })
}
function files() {
  if (study.current) return
  openSet('应用与文件', [
    entry(
      '导出可运行脚本',
      '保存本次应用的规则、货物和位置，稍后可在这里重新打开。',
      () => download('forma-stack.json', free.app.script),
      Download,
    ),
    entry(
      '导入应用或清单',
      '读取本机 SceneScript 或含计划的 StackSpec 文件。',
      () => {
        $<HTMLInputElement>('upload').click()
      },
      FileUp,
    ),
    entry(
      '查看当前声明',
      '查看框架编译出的规则与物件绑定。',
      () =>
        present('应用声明', [
          describePlan(free.app.spec.plan),
          more('应用清单', free.app.spec),
          more('SceneScript', free.app.script),
          button('导出编辑清单', () => download('forma-input.json', free.app.spec), 'primary'),
        ]),
      Braces,
    ),
    entry(
      '恢复最初清单',
      '回到已记录的公开模型草案，不调用模型。',
      () => {
        leave()
        commit(initial())
      },
      RotateCcw,
    ),
    entry('对照记录', '查看本机计时结果，导出逐步记录。', study.list, Timer),
    entry('操作指南', '了解堆叠规则、视角控制、模型和试算范围。', guide, CircleHelp),
  ])
}
function guide() {
  present('配载工作台', [
    el(
      'p',
      '先从清单点一件货，再点一个货位。也可以拖动顶层货物，或将它退回待装区。黄色货位可以放置，红色标注说明现存冲突。',
    ),
    el('p', '拖动空白旋转，按住 Shift 拖动平移，滚轮或双指缩放。在二维视图能查看每一层。'),
    el(
      'p',
      '下方输入需求，模型按场地、格数、层数、限重、差额及叠放规则起草。你可以改规则再采用。原始货单留在本机。',
    ),
    el(
      'p',
      '本演示只检查这几项配载规则，未计算真实稳性、设备承载或法规要求。请勿用于实船或现场指挥。',
      'text',
    ),
    button('开始操作', leave, 'primary'),
  ])
}
function connect() {
  const toolbar: Record<string, IconNode> = {
    mode3: Box,
    mode2: Grid2x2,
    undo: Undo2,
    redo: Redo2,
    files: Ellipsis,
    dismiss: X,
    tags: Tags,
    above: Layers,
    fit: Scan,
    in: Plus,
    out: Minus,
    examples: BookOpenText,
    generate: ArrowUp,
    hint: Route,
    rules: SlidersHorizontal,
  }
  for (const [key, value] of Object.entries(toolbar)) setIcon(key, value)
  setIcon('project', ChevronDown, true)
  const on: Record<string, () => unknown> = {
    mode2: () => switchView('2d'),
    mode3: () => switchView('3d'),
    undo: () => revision(),
    redo: () => revision(true),
    project: files,
    files,
    compare: () => (study.current ? study.quit() : study.launch()),
    rules: () => {
      observe()
      rules()
    },
    delta: () => {
      observe()
      rules()
    },
    submit,
    hint: offer,
    waiting: () => {
      observe()
      range = 'pending'
      paint()
    },
    all: () => {
      observe()
      range = 'all'
      paint()
    },
    tags: () => {
      observe()
      if (surface) {
        surface.markersVisible(!surface.markers)
        control('tags').setAttribute('aria-pressed', String(surface.markers))
      }
    },
    in: () => {
      observe()
      surface?.zoom(1.24)
    },
    out: () => {
      observe()
      surface?.zoom(1 / 1.24)
    },
    fit: () => {
      observe()
      surface?.reset()
    },
    above: () => {
      observe()
      surface?.reset(true)
    },
    examples,
    history: showRecords,
    editRules: editor.adjust,
  }
  for (const [key, action] of Object.entries(on)) control(key).onclick = () => run(action)
  const uploader = $<HTMLInputElement>('upload')
  uploader.onchange = () => {
    const file = uploader.files?.[0]
    uploader.value = ''
    if (file) run(() => inspectFile(file))
  }
  ask.oninput = resizeInput
  ask.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      $('compose').dispatchEvent(new Event('submit', { cancelable: true }))
    }
  }
  $('compose').onsubmit = (e) => {
    e.preventDefault()
    if (!ask.value.trim()) examples()
    else run(() => editor.request(ask.value))
  }
  window.addEventListener('keydown', (e) => {
    if (!open() || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)
      return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      revision(e.shiftKey)
    } else if (e.key === 'Escape') {
      gestures.stop()
      select('')
    }
  })
  window.addEventListener('pagehide', (event) => {
    gestures.stop()
    editor.cancel()
    if (!event.persisted) surface?.dispose()
  })
  window.addEventListener('resize', () => renderRail(current().spec))
}
connect()
paint()
if (query.has('diagnostics'))
  Object.defineProperty(window, '__field', {
    get: () => ({
      mode: usedView,
      spec: current().spec,
      assessment: current().assessment,
      revision: current().revision,
      draws: surface?.draws,
      buffer: surface?.buffer,
      stats: surface?.stats,
      inspection: usedView === '3d' ? surface?.inspection : undefined,
      phase: study.current?.phase ?? 'free',
      task: study.current?.task,
      latest: study.latest,
      record: study.current?.record,
      source: structuredClone(free.origin),
    }),
  })
if (invalidFile) toast('保存的数据无法读取，已保留原文件。当前使用示例。', true)
if (query.has('study')) study.launch()
