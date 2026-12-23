import {
  clockCard,
  clockProblem,
  galleryProblem,
  galleryCard,
  pendulumInputs,
  pendulumPose,
  type Pair,
  type Values,
} from '../modeling'
import { trailProblem } from '../../examples/trail/check'
import trailCard from '../../examples/trail/verified.json'
import firstTrail from '../../examples/trail/first.json'
import {
  createGallery,
  compareResponse,
  meter,
  originalDemand,
  power,
  type Curve,
  type Plan,
} from './gallery'
import { calculator } from './calculator'
import { art, wood, createSpace, place, type Backend, type Stats } from './space'
import {
  clockLens,
  clockParts,
  fixtures,
  galleryEye,
  galleryLens,
  galleryParts,
  home,
  paintings,
} from './scenes'
import { lightingIntent, clockIntent, trailIntent, deviceBridge } from './intent'
import { trailView } from './trail'
import { instrumentFace } from './dial'
import { fieldSection } from './section'
import { meterEditor, showDesk, type Meter } from './work'
import {
  byId,
  btn,
  input,
  button,
  element as el,
  fill,
  group,
  init,
  open,
  panel,
  pair,
  numeric,
  reason,
  row,
  icon,
  toast,
  choices,
  fmt,
  folded,
} from './ui'
import type { Eye } from '../places/camera'
import type { Vec, Solid } from '../places/solid'

type Scene = 'gallery' | 'clock' | 'trail'
type Playback = { kind: 'still' } | { kind: 'playing'; start: number; scene: 'clock' | 'trail' }
const param = new URLSearchParams(location.search)
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
const $stage = byId('stage'),
  $labels = byId('labels'),
  $surface = byId('surface'),
  $overlay = byId<HTMLCanvasElement>('overlay')
const prompt = input('prompt')
const gallery = createGallery()
const clock = calculator(clockProblem, clockCard, pendulumInputs(120, 60))
const trail = calculator(trailProblem, trailCard, {
  lapMeters: 1200,
  pace: 12,
  daylight: 85,
  carried: 1500,
  reserve: 300,
  consumption: 200,
})
const device = deviceBridge()
const origins: Record<Scene, string> = {
  gallery: 'Astra 解析式回放',
  clock: '八阶近似回放',
  trail: '独立出题 · 修订稿回放',
}
const apps = { gallery, clock, trail }
const names = { gallery: '画廊', clock: '摆钟', trail: '步道' }
let scene: Scene = 'gallery'
let backend: Backend =
  param.get('backend') === 'cpu' ? 'cpu' : param.get('backend') === 'gpu' ? 'gpu' : 'auto'
let demand = originalDemand()
let plan: Plan | { kind: 'rejected'; reason: string; report?: undefined } | undefined =
  gallery.preview(demand)
let clockSeconds = 0
let playback: Playback = { kind: 'still' }
let view = home(),
  stats: Stats | undefined,
  activeMeter: Meter | undefined
let loading = 0,
  worldRevision = 0,
  editRevision = 0,
  animation = 0,
  theta = clock.state.a,
  progress = 0
let deviceAvailable = false,
  useDevice = false,
  authoring = false
let woodMap: Awaited<ReturnType<typeof wood>> | undefined
let dial: { dial: ReturnType<typeof instrumentFace> } | undefined
let textures: Awaited<ReturnType<typeof art>> | undefined
let terrain: ReturnType<typeof trailView> | undefined
let latest: { eye: Eye; aspect: number } | undefined
let parts: Solid[] = [],
  partRevision = -1
const space = createSpace($surface, frame, toast)
function rigNow() {
  return gallery.context.rig
}
const angle = () => (clock.state.a * 180) / Math.PI
function controlPair(): Pair {
  return plan?.kind === 'ready' ? plan.next.controls : gallery.world.controls
}
function measures() {
  const rig = rigNow(),
    controls = controlPair(),
    [left, right] = meter(rig, controls)
  return { power: power(rig, controls), left, right }
}
function frame(f: Stats, eye: Eye, aspect: number) {
  stats = f
  latest = { eye, aspect }
  byId('busy').hidden = true
  $stage.dataset.frames = String(f.frames)
  $stage.dataset.phase = f.phase
  $stage.dataset.renderer = f.kind
  fill(
    'lensInfo',
    (f.kind === 'gpu' ? 'WebGL2' : 'CPU') +
      ' · ' +
      (scene === 'trail' ? f.count.toLocaleString('zh-CN') + ' 个采样点' : f.count + ' 个部件'),
  )
  anchors(eye, aspect)
}
function draw(motion = false) {
  if (document.hidden || !$surface.clientHeight) return
  const aspect = $surface.clientWidth / $surface.clientHeight
  if (scene === 'trail') {
    terrain?.draw(view, motion, progress)
    return
  }
  if (scene === 'gallery') {
    if (!textures) return
    const rig = rigNow()
    if (partRevision !== rig.revision) {
      parts = galleryParts(rig)
      partRevision = rig.revision
    }
    space.show(
      {
        ...textures,
        lens: galleryLens(galleryEye(view, aspect), rig, meter(rig, controlPair())),
        parts,
        worldRevision,
      },
      motion,
    )
  } else {
    const length = clock.result.output!.length
    space.show(
      {
        lens: clockLens(view, aspect),
        parts: clockParts(length, theta),
        prints: (dial ??= { dial: instrumentFace() }),
        wood: woodMap,
        worldRevision,
      },
      motion,
    )
  }
}
function mark(
  key: string,
  point: Vec,
  title: string,
  value: string,
  eye: Eye,
  aspect: number,
  alert = false,
) {
  let n = byId<HTMLButtonElement>('handle-' + key)
  const lamp = key.startsWith('lamp')
  if (!n) {
    n = el('button')
    n.id = 'handle-' + key
    n.dataset.control = key
    const pair = el('span')
    if (lamp) pair.append(el('span'))
    else pair.append(el('small'), el('b'))
    n.append(icon(lamp ? 'ArrowLeftRight' : 'ArrowUpDown'), pair)
    n.addEventListener('keydown', (e) => {
      if (!['ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowRight'].includes(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      const step =
        { lamp0: 0.1, lamp1: 0.1, art0: 5, art1: 5, tempo: 1, amplitude: 1, sun: 5, bottle: 50 }[key] ??
        1
      adjust(key, valueOf(key) + step * (['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 1))
    })
    n.addEventListener('click', (e) => {
      if (e.detail === 0) conditions(key)
    })
    $labels.append(n)
  }
  n.className = 'anchor' + (alert ? ' alert' : '') + (scene !== 'gallery' ? ' floating' : '')
  if (lamp) n.querySelector('span')!.textContent = title + ' ' + value
  else {
    n.querySelector('small')!.textContent = title
    n.querySelector('b')!.textContent = value
  }
  n.setAttribute(
    'aria-label',
    title + ' ' + value + '，' + (lamp ? '左右拖动移灯' : '上下拖动调整') + '，点击编辑',
  )
  n.title = n.getAttribute('aria-label')!
  place(n, eye, point, aspect)
}
function anchors(eye: Eye, aspect: number) {
  if ($labels.hidden) return
  if (scene === 'gallery') {
    const rig = rigNow(),
      controls = controlPair(),
      reading = meter(rig, controls)
    const lamps = fixtures(rig)
    for (const i of [0, 1]) {
      const short = plan?.report?.kind === 'infeasible' ? plan.report.shortfall[i] : 0
      const title = short > 0 ? '全开还差 ' + fmt(short) + ' lx' : i ? '鸢尾花' : '麦田与柏树'
      const val = plan?.kind === 'blocked' ? '目标 ' + fmt(demand.targets[i]) : fmt(reading[i])
      mark(
        'art' + i,
        [paintings[i], aspect < 1 ? 0.49 : 0.66, 0.163],
        title,
        val + ' lx',
        eye,
        aspect,
        short > 0,
      )
      mark(
        'lamp' + i,
        [lamps[i][0], 2.67, 1.25],
        i ? '右灯' : '左灯',
        fmt(controls[i] * 100, 1) + '%',
        eye,
        aspect,
      )
    }
  } else if (scene === 'clock') {
    mark('tempo', [-0.61, 0.74, 0.14], '目标节拍', fmt(clock.state.bpm) + ' BPM', eye, aspect)
    mark('amplitude', [0.61, 0.74, 0.14], '释放角', fmt(angle()) + '°', eye, aspect)
  } else {
    mark(
      'sun',
      aspect < 1 ? [-1.24, 0.95, -0.65] : [-1.62, 1.11, -0.85],
      '可用日照',
      fmt(trail.state.daylight) + ' 分钟',
      eye,
      aspect,
    )
    mark(
      'bottle',
      aspect < 1 ? [1.56, 0.25, 1.39] : [2.48, 0.67, 1.05],
      '携带饮水',
      fmt(trail.state.carried) + ' mL',
      eye,
      aspect,
    )
  }
}
function summary(
  state: string,
  reading: string,
  unit: string,
  caption: string,
  detail: string,
  action: string,
  enabled = true,
  danger = false,
) {
  fill('state', state)
  fill('reading', reading)
  fill('measure', unit)
  fill('caption', caption)
  fill('detail', detail)
  fill('action', action)
  btn('action').disabled = !enabled
  byId('key').parentElement!.classList.toggle('danger', danger)
}
function describeGallery() {
  const cal = gallery.calibration
  const data = measures()
  const mr = '左画 ' + fmt(data.left) + ' lx · 右画 ' + fmt(data.right) + ' lx'
  let indicator = ''
  if (activeMeter)
    try {
      indicator =
        ' · ' +
        (activeMeter.verified ? '' : '未核实 ') +
        activeMeter.definition.label +
        ' ' +
        fmt(activeMeter.read(data), 4) +
        ' ' +
        activeMeter.definition.unit
    } catch {
      indicator = ' · 指标试算失败'
    }
  if (cal.kind === 'missing') {
    summary(
      '实际功率',
      data.power.toFixed(2),
      'W',
      '原标定已失效，灯光保持上次设置',
      mr + ' · ' + cal.purpose,
      '重新测量',
      true,
      true,
    )
  } else if (cal.kind === 'rejected') {
    const i = Math.abs(cal.expected[0] - cal.observed[0]) > 0.001 ? 0 : 1
    summary(
      '偏差',
      fmt(cal.maxError),
      'lx',
      cal.reason,
      '预测 ' + fmt(cal.expected[i]) + ' lx，测得 ' + fmt(cal.observed[i]) + ' lx。已停止应用。',
      '恢复线性响应',
      true,
      true,
    )
  } else if (plan?.kind === 'rejected') {
    summary('本次验算', '未通过', '', '已保留上次调光值。' + mr, plan.reason, '检查模型', true, true)
  } else if (plan?.report?.kind === 'infeasible') {
    const { shortfall } = plan.report
    const why = shortfall
      .map((v, i) => (v > 0 ? (i ? '右' : '左') + '画还差 ' + fmt(v) + ' lx' : ''))
      .filter(Boolean)
      .join('，')
    summary(
      '两灯全开',
      '不足',
      '',
      '目标超出可达范围，' + why,
      '保持现场读数。' + mr,
      '调整目标',
      true,
      true,
    )
  } else if (plan?.kind === 'ready' && plan.report.kind === 'optimal') {
    const c = plan.report
    const mode =
      c.method === 'grid'
        ? fmt(100 / demand.steps) + '% 档位复核'
        : c.method === 'program'
          ? '公式与对偶下界一致'
          : '重新标定后按边界求解'
    const hint =
      demand.reserve[0] > 0
        ? '已预留 ' + demand.reserve[0] + ' lx'
        : c.margin.some((v) => v > 0.01)
          ? '最低要求 ' + demand.targets.join(' / ') + ' lx，上方为实际预测值'
          : '上下拖画调亮度，左右拖灯换位置'
    summary(
      '最低功率',
      c.cost.toFixed(2),
      'W',
      '预览 · ' + mr + indicator,
      mode + ' · ' + hint,
      '应用灯光',
    )
  } else {
    summary(
      '当前功率',
      data.power.toFixed(2),
      'W',
      mr + indicator,
      { current: '已复核', stale: '恢复了旧灯值，需重新试算', unverified: '初始灯值，尚未按目标试算' }[
        gallery.evidence
      ] +
        ' · 左灯 ' +
        fmt(gallery.world.controls[0] * 100) +
        '% · 右灯 ' +
        fmt(gallery.world.controls[1] * 100) +
        '%',
      '重新试算',
    )
  }
}
function describeScene() {
  btn('undo').disabled = !apps[scene].canUndo
  btn('redo').disabled = !apps[scene].canRedo
  const live = playback.kind === 'playing'
  btn('device').hidden = scene !== 'gallery'
  btn('device').textContent = useDevice ? '本机模型' : '本地指令'
  btn('device').setAttribute('aria-pressed', String(useDevice))
  btn('send').disabled = authoring
  if (scene === 'gallery') describeGallery()
  else if (scene === 'clock') {
    const { output, check } = clock.result
    summary(
      '摆长',
      fmt(output!.length * 100, 3),
      'cm',
      fmt(clock.state.bpm) + ' BPM · ' + fmt(angle()) + '° 释放 · 每半周期一拍',
      '独立积分误差 ' + fmt(check.evidence!.errorBpm, 6) + ' BPM · 拖动摆球改变释放角',
      live ? '暂停' : '开始摆动',
    )
  } else {
    const { output } = trail.result
    if (!output)
      summary(
        '携水',
        '不足',
        '',
        '携水量低于出发储备',
        '还差 ' + fmt(trail.state.reserve - trail.state.carried) + ' mL。',
        '调整携水',
        true,
        true,
      )
    else
      summary(
        '可走',
        fmt(output.laps, 0),
        '圈',
        '全程 ' +
          fmt(output.distance, 2) +
          ' km · 剩余 ' +
          fmt(output.waterLeft) +
          ' mL 水和 ' +
          fmt(output.daylightLeft) +
          ' 分钟日照',
        '示意路线 · 每圈 ' + fmt(trail.state.lapMeters / 1000, 3) + ' km · 拖动日照或饮水试算',
        live ? '暂停演示' : output.laps ? '演示一圈' : '调整行程',
      )
  }
}
function stop() {
  cancelAnimationFrame(animation)
  playback = { kind: 'still' }
}
function animate(now: number) {
  if (playback.kind !== 'playing' || document.hidden) return
  const t = (now - playback.start) / 1000
  if (playback.scene === 'clock') {
    const { a, bpm } = clock.state
    clockSeconds = t
    theta = pendulumPose({ a, bpm }, clock.result.output!.length, t)
    draw(true)
  } else {
    progress = Math.min(1, t / 6)
    terrain?.trace(progress)
    if (progress === 1) {
      stop()
      describeScene()
      return
    }
  }
  animation = requestAnimationFrame(animate)
}
function toggle() {
  if (playback.kind === 'playing') {
    stop()
    if (scene === 'clock') draw(false)
  } else if (scene !== 'gallery') {
    if (scene === 'trail' && progress >= 1) progress = 0
    playback = {
      kind: 'playing',
      scene,
      start: performance.now() - (scene === 'trail' ? 6000 * progress : 1000 * clockSeconds),
    }
    animation = requestAnimationFrame(animate)
  }
  describeScene()
}
function refresh(motion = false) {
  editRevision++
  worldRevision++
  describeScene()
  draw(motion)
}
function recompute(motion = false) {
  // A previous receipt is about a different request or calibration.
  byId('toast').hidden = true
  plan = undefined
  if (gallery.calibration.kind === 'supported') {
    try {
      plan = gallery.preview(demand)
    } catch (e) {
      plan = { kind: 'rejected', reason: reason(e) }
    }
  }
  refresh(motion)
}
function updateClock(bpm: number, degrees: number, motion = false) {
  if (
    !Number.isFinite(bpm) ||
    bpm < 60 ||
    bpm > 200 ||
    !Number.isFinite(degrees) ||
    degrees < 1 ||
    degrees > 60
  )
    throw Error('节拍应在 60 到 200 BPM 之间，释放角应在 1° 到 60° 之间')
  const next = pendulumInputs(bpm, degrees)
  clock.apply(next, motion && gesture.kind === 'drag')
  stop()
  theta = next.a
  clockSeconds = 0
  refresh(motion)
}
function updateTrail(changes: Values, motion = false) {
  trail.apply({ ...trail.state, ...changes }, motion && gesture.kind === 'drag')
  stop()
  progress = 0
  refresh(motion)
}
function remeasure() {
  const c = gallery.remeasure()
  recompute()
  if (c.kind === 'supported' && plan?.kind === 'ready')
    toast(c.samples + ' 组模拟读数通过，已复核新方案')
}
function action() {
  if (scene === 'gallery') {
    const cal = gallery.calibration
    if (cal.kind === 'missing') return remeasure()
    if (cal.kind === 'rejected') {
      gallery.change({ curve: 'linear' })
      return remeasure()
    }
    if (plan?.kind === 'rejected') return desk()
    if (plan?.kind === 'blocked') return conditions()
    if (!plan) return recompute()
    gallery.adopt(plan)
    plan = undefined
    refresh()
    toast('已应用灯光，可撤销')
  } else if (scene === 'trail' && !trail.result.output?.laps) conditions()
  else toggle()
}
function editMetric() {
  meterEditor(device, deviceAvailable, measures(), activeMeter, (metric) => {
    activeMeter = metric
    describeScene()
    toast(metric ? '新指标会随灯光一起变化' : '已移除指标')
  })
}
function changeBackend(mode: Backend) {
  backend = mode
  void switchScene(scene, true)
}
function desk() {
  const facts: HTMLElement[] = []
  let sample: Values, exception: unknown
  const { rig, readings } = gallery.context
  if (scene === 'gallery') {
    sample = {
      p: Math.max(0, demand.targets[0] + demand.reserve[0] - 20),
      q: Math.max(0, demand.targets[1] + demand.reserve[1] - 20),
    }
    const cal = gallery.calibration,
      report = plan?.report
    facts.push(
      row('本页求解与检查', gallery.usage.solves + ' 次 · ' + fmt(gallery.usage.ms, 3) + ' ms'),
    )
    if (report) {
      const method = {
        program: '模型表达式 + 对偶下界',
        vertices: '顶点枚举 + 对偶下界',
        grid: '离散枚举 + 独立二分',
      }[report.method]
      facts.push(row('本次路径', method), row('本次求解与复核', fmt(report.elapsedMs, 3) + ' ms'))
      if (report.kind === 'optimal')
        facts.push(
          row('功率 / 数值下界', fmt(report.cost, 5) + ' / ' + fmt(report.lowerBound, 5) + ' W'),
          row('扣除预留后的余量', report.margin.map((x) => fmt(x, 3) + ' lx').join(' / ')),
        )
      else facts.push(row('可达上限', report.capacity.map((x) => fmt(x) + ' lx').join(' / ')))
    }
    if (cal.kind !== 'supported' || (report && report.method !== 'program'))
      facts.push(el('p', '下方解析式只适用于原始标定和连续调光。当前条件不使用这份公式。'))
    const probes = readings.map((r) =>
      row(
        r.at.map((v) => fmt(v * 100) + '%').join(' / '),
        r.value.map((v) => fmt(v, 2) + ' lx').join(' / '),
      ),
    )
    const proposed = readings.length >= 3 ? compareResponse(readings) : undefined
    const note =
      proposed?.kind === 'request'
        ? '开关两档无法区分线性和平方响应。比较 21 个允许档位后，选择左灯 ' +
          fmt(100 * proposed.at.level) +
          '%，两种预测分别为 ' +
          proposed.predictions.map((x) => fmt(x) + ' lx').join(' 和 ') +
          '。'
        : '读数不足，先测背景及两路满档。'
    facts.push(
      folded(
        '模拟标定 · ' + readings.length + ' 个测点',
        el('p', note + ' 模拟读数与画面颜色分开。'),
        row('观测版本', String(rig.revision)),
        row('单灯功率', rig.cost.join(' / ') + ' W'),
        ...probes,
      ),
    )
    exception = structuredClone(galleryCard)
    ;(exception as typeof galleryCard).program.outputs.x = '1'
  } else if (scene === 'clock') {
    sample = clock.state
    const { evidence } = clock.result.check
    const simple = (9.81 * 3600) / (Math.PI ** 2 * clock.state.bpm ** 2)
    facts.push(
      row('椭圆积分复核', fmt(evidence!.actualBpm, 6) + ' BPM'),
      row('忽略振幅时的摆长', fmt(simple * 100, 3) + ' cm'),
      row('当前摆长', fmt(clock.result.output!.length * 100, 3) + ' cm'),
      el('p', '三维摆角使用非线性运动方程积分，动画不参与摆长验算。'),
    )
    const card = structuredClone(clockCard)
    card.program.outputs.length = '9.81*3600/(3.14159265*3.14159265*bpm*bpm)'
    exception = card
  } else {
    sample = trail.state
    exception = firstTrail
    facts.push(fieldSection())
    facts.push(
      row('本次约束检查', trail.result.check.reason),
      el(
        'p',
        '首稿通过 170 组未见输入后，在 0.3 分钟的边界漏算了一圈。第二稿和原验算器又在 65.1 分钟共同漏算一圈。现按十进制读数复核两项约束。',
      ),
    )
  }
  const app = apps[scene]
  const problem = { gallery: galleryProblem, clock: clockProblem, trail: trailProblem }[scene]
  showDesk({
    scene,
    problem,
    model: app.model,
    sample,
    stats,
    backend,
    device,
    origin: origins[scene],
    facts,
    change: changeBackend,
    exception,
    editMetric: scene === 'gallery' ? editMetric : undefined,
    install: (raw) => {
      app.install(raw)
      origins[scene] = '本页导入的程序'
      if (scene === 'gallery') recompute()
      else {
        stop()
        theta = clock.state.a
        clockSeconds = 0
        progress = 0
        refresh()
      }
      toast('已替换模型，之后的运算仍会逐次验算')
    },
  })
}
function conditions(key?: string) {
  const body = open(
    { gallery: '灯光与测量', clock: '摆钟参数', trail: '环线条件' }[scene],
    'conditions',
  )
  const fault = el('p', undefined, 'result fail')
  fault.hidden = true
  const apply = (label: string, run: () => void) =>
    button(
      label,
      () => {
        try {
          run()
          panel.close()
        } catch (e) {
          fault.hidden = false
          fault.textContent = reason(e)
        }
      },
      'primary',
    )
  let focus: HTMLInputElement | undefined
  if (scene === 'gallery') {
    const rig = rigNow()
    const a = numeric('左画目标（lx）', demand.targets[0], 0, 800),
      b = numeric('右画目标（lx）', demand.targets[1], 0, 800)
    const extra = numeric('两画各预留（lx）', demand.reserve[0], 0, 50)
    const choice = el('label', '调光精度'),
      steps = el('select')
    for (const [title, v] of [
      ['连续', '0'],
      ['1% 一档', '100'],
      ['5% 一档', '20'],
    ]) {
      const o = el('option', title)
      o.value = v
      steps.append(o)
    }
    steps.value = String(demand.steps)
    choice.append(steps)
    const r = numeric('左灯额定功率（W）', rig.cost[0], 1, 100),
      s = numeric('右灯额定功率（W）', rig.cost[1], 1, 100)
    const m = numeric('左灯相对位移（%）', Math.round(rig.offsets[0] * 100), -100, 100),
      n = numeric('右灯相对位移（%）', Math.round(rig.offsets[1] * 100), -100, 100)
    const curve = el('select')
    curve.setAttribute('aria-label', '模拟灯光响应')
    for (const [label, v] of [
      ['线性叠加', 'linear'],
      ['平方响应', 'square'],
      ['两路互相影响', 'mixed'],
    ]) {
      const o = el('option', label)
      o.value = v
      curve.append(o)
    }
    curve.value = rig.curve
    const more = folded(
      '灯位、额定功率及响应',
      pair(m.label, n.label),
      pair(r.label, s.label),
      curve,
      el('p', '灯位或响应发生变化后，原标定会失效。额定功率改变只需重新求解。'),
    )
    body.append(
      pair(a.label, b.label),
      pair(extra.label, choice),
      more,
      group(
        button('恢复初始条件', () => {
          gallery.change({ cost: [12, 8], offsets: [0, 0], curve: 'linear' })
          demand = originalDemand()
          gallery.remeasure()
          panel.close()
          recompute()
        }),
        apply('生成预览', () => {
          const req = {
            targets: [a.value, b.value] as Pair,
            reserve: [extra.value, extra.value] as Pair,
            steps: Number(steps.value),
          }
          gallery.change({
            cost: [r.value, s.value],
            offsets: [m.value / 100, n.value / 100],
            curve: curve.value as Curve,
          })
          demand = req
          recompute()
        }),
      ),
    )
    if (key?.startsWith('lamp')) more.open = true
    focus = key === 'lamp0' ? m.field : key === 'lamp1' ? n.field : key === 'art1' ? b.field : a.field
  } else if (scene === 'clock') {
    const bpm = numeric('目标节拍（BPM）', clock.state.bpm, 60, 200)
    const a = numeric('释放角（°）', Number(fmt(angle(), 5)), 1, 60)
    body.append(
      pair(bpm.label, a.label),
      el('p', '理想无阻尼单摆。允许 60 到 200 BPM，释放角 1° 到 60°。'),
      group(apply('重新计算', () => updateClock(bpm.value, a.value))),
    )
    focus = key === 'amplitude' ? a.field : bpm.field
  } else {
    const params = Object.entries(trailProblem.spec.inputs)
    const items = params.map(([k, p]) =>
      numeric(p.label + '（' + p.unit + '）', trail.state[k], p.min, p.max),
    )
    for (let i = 0; i < items.length; i += 2) body.append(pair(items[i].label, items[i + 1].label))
    body.append(
      el('p', '简化的恒定配速和耗水算例，地形为示意。未考虑海拔、天气或实际补给。'),
      group(
        apply('重新计算', () =>
          updateTrail(Object.fromEntries(params.map(([k], i) => [k, items[i].value]))),
        ),
      ),
    )
    focus = items[key === 'bottle' ? 3 : 2].field
  }
  body.append(fault)
  focus?.focus()
}
function examples() {
  const body = open('试一试', 'samples')
  const choice = (title: string, f: () => void): [string, () => void] => [
    title,
    () => {
      panel.close()
      f()
    },
  ]
  if (scene === 'gallery') {
    const scenario = (targets: Pair, reserve = 0, steps = 0) => {
      gallery.change({ cost: [12, 8], offsets: [0, 0], curve: 'linear' })
      gallery.remeasure()
      demand = { targets, reserve: [reserve, reserve], steps }
      recompute()
    }
    body.append(
      ...choices([
        choice('画廊开场 · 左画 300，右画 260 lx', () => scenario([300, 260])),
        choice('让左画达到 500 lx，观察左灯上限', () => scenario([500, 260])),
        choice('每幅多留 5 lx，灯光按 1% 调节', () => scenario([300, 260], 5, 100)),
        choice('将左灯移到轨道边缘，重新测量', () => {
          scenario([300, 260])
          gallery.change({ offsets: [1, 0] })
          recompute()
        }),
        choice('左画要求 521 lx，两灯全开能否达到', () => scenario([521, 260])),
        choice('改成平方响应，检验线性假设', () => {
          scenario([300, 260])
          gallery.change({ curve: 'square' })
          remeasure()
        }),
        choice('两盏灯互相影响，检查混合测点', () => {
          scenario([300, 260])
          gallery.change({ curve: 'mixed' })
          remeasure()
        }),
        choice('现场生成电费或其他指标', editMetric),
      ]),
    )
  } else if (scene === 'clock') {
    body.append(
      ...choices([
        choice('120 BPM · 60° 大幅摆动', () => updateClock(120, 60)),
        choice('同样节拍，换成 5°', () => updateClock(120, 5)),
        choice('每分钟 90 拍，释放角 30°', () => updateClock(90, 30)),
      ]),
    )
  } else
    body.append(
      ...choices([
        choice('日照 85 分钟，带水 1500 毫升', () =>
          updateTrail({ daylight: 85, carried: 1500, reserve: 300 }),
        ),
        choice('出发时已不足储备量', () => updateTrail({ carried: 200, reserve: 300 })),
        choice('临界情况 · 0.3 分钟恰好一圈', () =>
          updateTrail({
            daylight: 0.3,
            lapMeters: 100,
            pace: 3,
            carried: 2200,
            reserve: 200,
            consumption: 145,
          }),
        ),
        choice('浮点反例 · 65.1 分钟应为 217 圈', () =>
          updateTrail({
            daylight: 65.1,
            lapMeters: 100,
            pace: 3,
            carried: 3000,
            reserve: 0,
            consumption: 50,
          }),
        ),
      ]),
    )
}
function help() {
  const body = open('怎样操作', 'help')
  body.append(
    el('h3', '在场景里直接操作'),
    el('p', '左右拖动空白处环看，滚轮或双指缩放。点击标注精确编辑，也能用方向键微调。'),
    el('h3', '画廊'),
    el(
      'p',
      '点画作近看，上下拖动画作或读数改变照度。左右拖灯后，先重新测量，再应用。底部输入“左画 380，右画 220”也能生成预览。',
    ),
    el('h3', '摆钟与步道'),
    el('p', '拖动摆球改变初始角。步道上，拖动饮水或日照标签，看完整圈数怎么变化。两者是数学演示。'),
    el('h3', '检查模型'),
    el('p', '打开建模台，可以导出任务、粘贴候选程序并试验错误公式。画廊还支持现场生成只读指标。'),
    el('p', '画作来自大都会艺术博物馆开放馆藏。照度由虚拟测点提供，屏幕亮度只用于展示。'),
  )
}
async function send() {
  const text = prompt.value.trim()
  if (!text) {
    examples()
    return
  }
  if (authoring) return
  const at = editRevision
  try {
    if (scene === 'gallery') {
      authoring = useDevice
      describeScene()
      if (useDevice) toast('正在本机理解目标…')
      const targets = useDevice
        ? await device.targets(text, demand.targets)
        : lightingIntent(text, demand.targets)
      if (editRevision !== at || prompt.value.trim() !== text) {
        toast('输入或现场已经变化，丢弃旧回复')
        return
      }
      demand = { ...demand, targets }
      recompute()
      if (useDevice) toast('本机模型已生成草稿，请检查两处目标')
    } else if (scene === 'clock') {
      const c = clockIntent(text, clock.state.bpm, Number(fmt(angle(), 6)))
      updateClock(c.bpm, c.angle)
    } else updateTrail(trailIntent(text, trail.state))
    prompt.value = ''
  } catch (e) {
    if (at === editRevision) toast(reason(e))
  } finally {
    authoring = false
    describeScene()
  }
}
function changeHistory(redo: boolean) {
  stop()
  byId('toast').hidden = true
  const app = apps[scene]
  try {
    if (redo) app.redo()
    else app.undo()
  } catch (e) {
    toast(reason(e))
    return
  }
  if (scene === 'gallery') {
    plan = undefined
    demand = gallery.world.demand
  }
  if (scene === 'clock') {
    theta = clock.state.a
    clockSeconds = 0
  }
  progress = 0
  refresh()
}
function valueOf(key: string): number {
  const i = Number(key.slice(-1))
  if (key.startsWith('art')) return demand.targets[i]
  if (key.startsWith('lamp')) return rigNow().offsets[i]
  return (
    {
      tempo: clock.state.bpm,
      amplitude: angle(),
      sun: trail.state.daylight,
      bottle: trail.state.carried,
    } as Values
  )[key]
}
function adjust(key: string, value: number) {
  const i = Number(key.slice(-1))
  if (key.startsWith('art')) {
    demand.targets[i] = clamp(Math.round(value), 0, 800)
    recompute(true)
  } else if (key.startsWith('lamp')) {
    const offsets = rigNow().offsets
    offsets[i] = clamp(Math.round(value * 100) / 100, -1, 1)
    if (offsets[i] === rigNow().offsets[i]) return
    gallery.change({ offsets })
    recompute(true)
  } else if (key === 'tempo')
    updateClock(clamp(Math.round(value), 60, 200), Number(fmt(angle(), 5)), true)
  else if (key === 'amplitude') updateClock(clock.state.bpm, clamp(Math.round(value), 1, 60), true)
  else if (key === 'sun') updateTrail({ daylight: clamp(Math.round(value), 0, 300) }, true)
  else if (key === 'bottle') updateTrail({ carried: clamp(Math.round(value / 10) * 10, 0, 3000) }, true)
}
function zoom(by: number) {
  view.zoom = clamp(view.zoom * by, 0.8, scene === 'gallery' ? 4.3 : scene === 'trail' ? 2.25 : 1.85)
  draw(true)
}
function turn(by: number) {
  view.yaw = scene === 'gallery' ? clamp(view.yaw + by, -0.66, 0.66) : view.yaw + by
  draw(true)
}
function focus(i: number) {
  if (view.zoom > 1.5 && view.focus === paintings[i]) view = home()
  else
    view = {
      yaw: 0,
      zoom: Math.min(2.3, 1.8 + Math.max(0, 1 - $stage.clientWidth / $stage.clientHeight)),
      focus: paintings[i],
      tilt: 0.02,
    }
  draw(true)
}
type Pointer = { x: number; y: number }
type Gesture =
  | {
      kind: 'drag'
      id: number
      control: string
      value: number
      start: Pointer
      before: typeof view
      touchingTag: boolean
      moved: boolean
    }
  | { kind: 'pinch'; distance: number; zoom: number }
  | { kind: 'idle' }
let gesture: Gesture = { kind: 'idle' }
const pointers = new Map<number, Pointer>()
function spacing() {
  const [a, b] = [...pointers.values()]
  return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
}
$stage.onpointerdown = (e) => {
  if (e.button !== 0 || (e.target as HTMLElement).closest('.stage-group')) return
  const marker = (e.target as HTMLElement).closest<HTMLElement>('[data-control]')
  if (!marker) e.preventDefault()
  $stage.setPointerCapture(e.pointerId)
  const start = { x: e.clientX, y: e.clientY }
  pointers.set(e.pointerId, start)
  if (pointers.size >= 2) {
    gesture = { kind: 'pinch', distance: spacing(), zoom: view.zoom }
    return
  }
  const r = $stage.getBoundingClientRect()
  let control = marker?.dataset.control ?? ''
  if (!control && scene !== 'trail') {
    const hit = space.hit({ x: (start.x - r.left) / r.width, y: (start.y - r.top) / r.height })
    if (hit?.worldRevision === worldRevision && /^(lamp[01]|art[01]|bob)$/.test(hit.id))
      control = hit.id === 'bob' ? 'amplitude' : hit.id
  }
  gesture = {
    kind: 'drag',
    id: e.pointerId,
    start,
    control,
    value: control ? valueOf(control) : 0,
    before: { ...view },
    touchingTag: !!marker,
    moved: false,
  }
  $stage.classList.add('moving')
}
$stage.onpointermove = (e) => {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  const g = gesture
  if (g.kind === 'pinch' && pointers.size > 1) {
    zoom((g.zoom * spacing()) / g.distance / view.zoom)
    return
  }
  if (g.kind !== 'drag' || g.id !== e.pointerId) return
  const dx = e.clientX - g.start.x,
    dy = e.clientY - g.start.y
  if (!g.moved && Math.hypot(dx, dy) < 4) return
  g.moved = true
  if (g.control) {
    const k = g.control
    let delta = k.startsWith('lamp')
      ? dx / Math.max(60, $stage.clientWidth * 0.105)
      : -dy *
        (k.startsWith('art') ? 1.25 : k === 'bottle' ? 8 : k === 'sun' ? 1 : k === 'tempo' ? 0.65 : 0.4)
    if (k === 'amplitude' && !g.touchingTag) delta = dx * 0.33
    try {
      adjust(k, g.value + delta)
    } catch (error) {
      toast(reason(error))
    }
  } else {
    view.yaw = g.before.yaw - dx * 0.0044
    if (scene === 'gallery') view.yaw = clamp(view.yaw, -0.66, 0.66)
    view.tilt = clamp(g.before.tilt + dy * 0.0022, -0.45, 0.45)
    draw(true)
  }
}
function endDrag(e: PointerEvent) {
  const g = gesture
  if (!pointers.delete(e.pointerId)) return
  if ($stage.hasPointerCapture(e.pointerId)) $stage.releasePointerCapture(e.pointerId)
  if (g.kind === 'drag' && g.id === e.pointerId && e.type === 'pointerup' && !g.moved) {
    if (g.control.startsWith('art') && !g.touchingTag) focus(Number(g.control.at(-1)))
    else if (g.control) conditions(g.control)
  }
  if (!pointers.size) {
    if (scene !== 'gallery') {
      if (e.type === 'pointerup') apps[scene].commit()
      else {
        apps[scene].cancel()
        theta = clock.state.a
        draw()
      }
      describeScene()
    }
    gesture = { kind: 'idle' }
    $stage.classList.remove('moving')
  }
}
$stage.onpointerup = endDrag
$stage.onpointercancel = endDrag
$stage.onlostpointercapture = endDrag
$stage.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    zoom(Math.exp(-clamp(e.deltaY, -120, 120) * 0.002))
  },
  { passive: false },
)
$stage.onkeydown = (e) => {
  if (e.target !== $stage) return
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') turn(e.key === 'ArrowRight' ? 0.12 : -0.12)
  else if (e.key === '+' || e.key === '-') zoom(e.key === '+' ? 1.18 : 1 / 1.18)
  else if (e.key === 'Home') {
    view = home()
    draw(true)
  }
}
function bindCameraAndHistory() {
  btn('undo').onclick = () => changeHistory(false)
  btn('redo').onclick = () => changeHistory(true)
  btn('tags').onclick = () => {
    $labels.hidden = !$labels.hidden
    btn('tags').setAttribute('aria-pressed', String(!$labels.hidden))
    if (latest) anchors(latest.eye, latest.aspect)
  }
  btn('plus').onclick = () => zoom(1.25)
  btn('minus').onclick = () => zoom(0.8)
  btn('reset').onclick = () => {
    view = home()
    draw(true)
  }
  btn('turnLeft').onclick = () => turn(-0.19)
  btn('turnRight').onclick = () => turn(0.19)
}
async function switchScene(next: Scene, keep = false) {
  const at = ++loading
  editRevision++
  stop()
  if (scene !== 'gallery') apps[scene].cancel()
  gesture = { kind: 'idle' }
  pointers.clear()
  terrain?.dispose()
  terrain = undefined
  space.clear()
  if (!keep) {
    view = home()
    progress = 0
    theta = clock.state.a
    clockSeconds = 0
    prompt.value = ''
  }
  $labels.replaceChildren()
  latest = undefined
  stats = undefined
  scene = next
  byId('toast').hidden = true
  $stage.dataset.scene = scene
  $stage.classList.toggle('trail', scene === 'trail')
  delete $stage.dataset.phase
  byId('busy').hidden = false
  fill('busy', '正在布置' + names[scene] + '…')
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-scene].tab'))
    b.setAttribute('aria-pressed', String(b.dataset.scene === scene))
  prompt.placeholder = {
    gallery: '左画 380，右画 220',
    clock: '每分钟 90 拍，摆角 30 度',
    trail: '携水 900 毫升，日照 60 分钟',
  }[scene]
  describeScene()
  try {
    if (scene === 'trail') {
      $overlay.hidden = false
      const setup = (mode: Backend) => {
        const canvas = space.canvas()
        const layer = trailView(canvas, $overlay, mode, frame)
        canvas.addEventListener('webglcontextlost', (event) => {
          event.preventDefault()
          if (at === loading && terrain === layer) {
            toast('图形上下文丢失，已切换 CPU')
            changeBackend('cpu')
          }
        })
        return layer
      }
      try {
        terrain = setup(backend)
      } catch (e) {
        if (backend === 'cpu') throw e
        terrain = setup('cpu')
        toast('图形加速不可用，已切换 CPU')
      }
    } else {
      const loadArt = scene === 'gallery' && !textures
      const [, data, grain] = await Promise.all([
        space.mount(backend),
        loadArt ? art() : Promise.resolve(textures),
        wood(),
      ])
      if (at !== loading) return
      if (data) textures = data
      woodMap = grain
    }
    refresh()
  } catch (e) {
    if (at === loading) fill('busy', '场景加载失败。' + reason(e))
  }
}
init()
bindCameraAndHistory()
for (const b of document.querySelectorAll<HTMLButtonElement>('nav button[data-scene]')) {
  b.classList.add('tab')
  b.onclick = () => {
    if (scene !== b.dataset.scene) void switchScene(b.dataset.scene as Scene)
  }
}
btn('action').onclick = () => {
  try {
    action()
  } catch (e) {
    toast(reason(e))
  }
}
btn('conditions').onclick = () => conditions()
btn('openDesk').onclick = desk
btn('help').onclick = help
btn('samples').onclick = examples
btn('send').onclick = () => void send()
btn('device').onclick = async () => {
  if (!deviceAvailable) {
    const at = editRevision
    deviceAvailable = await device.status()
    if (at !== editRevision) return
  }
  if (!deviceAvailable) {
    toast('当前无法使用本机模型。可用本地指令或在建模台编辑公式。')
    return
  }
  useDevice = !useDevice
  editRevision++
  describeScene()
  toast(useDevice ? '使用 Apple 本机模型理解照度目标。请核对预览。' : '只使用本地指令，不请求模型。')
}
prompt.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing) void send()
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stop()
    describeScene()
  } else draw()
})
const observer = new ResizeObserver(() => {
  if (!byId('busy').hidden) return
  draw(true)
})
observer.observe($stage)
const initial = param.get('scene')
void switchScene(initial === 'clock' || initial === 'trail' ? initial : 'gallery').then(() => {
  if (scene === 'trail' && param.get('explain') === 'field') {
    desk()
    const demo = byId('slope').closest('details')!
    demo.open = true
    demo.scrollIntoView({ block: 'start' })
  }
})
void device.status().then((available) => {
  deviceAvailable = available
  btn('device').title = available ? '可切换到 Apple 本机模型' : '当前使用本地指令'
})
