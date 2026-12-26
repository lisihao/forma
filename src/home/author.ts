import { hasLocalBackend } from '../site-url'
import { z } from 'zod'
import { compileTool, parseTool, type Tool } from '../spatial/program'
import { readToolIntent, reviewToolIntent } from '../spatial/tool-intent'
import { splitExamples, checkReadout } from '../spatial/readout-proof'
import readout from '../../examples/readout.json'
import { customUnits, type Installed, type Layout } from '../spatial/space-contract'
import { corners } from '../spatial/floor'
import { worldParts } from '../spatial/footprint'
import { bytes, cm, round, type Receipt, type UI } from './context'
import {
  $,
  button,
  close,
  content,
  details,
  el,
  errorText,
  field,
  group,
  help,
  notice,
  open,
  panel,
  para,
  report,
  row,
  sub,
  svg,
} from './ui'
import { yuan } from './selection'

const events = {
  move: '移动或旋转家具后',
  drop: '移动部件后',
  basket: '购物篮变化后',
  change: '每次场景变更后',
  click: '点击物件后',
  tick: '定时触发后',
}
const anchors = { wall: '墙上', floor: '地上', object: '物件旁' }
const operations = {
  remember: '保存不同布局',
  propose: '建议可行位置',
  show: '显示计算结果',
  deny: '阻止不符合条件的操作',
  set: '更新物件字段',
  state: '更新命名状态',
}
export const samples = [
  '每次移动家具后，如果通道通畅，把最近三个不同布局保存在墙上，点击可恢复',
  '移动后如果挡路，在地上建议额外让出10厘米的最近位置',
  '购物篮变化时，在墙上显示总价打八五折后的金额（元）',
  '每次移动部件后，如果通道通畅，在物件旁显示占地面积',
  readout.prompt + readout.checks,
]
const usage = z
  .strictObject({
    input: z.number().int().nonnegative(),
    output: z.number().int().nonnegative(),
    cached: z.number().int().nonnegative(),
  })
  .refine((u) => u.cached <= u.input)
const envelope = z.strictObject({
  available: z.boolean(),
  error: z.string().max(1500).optional(),
  usage: usage.optional(),
  tool: z.unknown().optional(),
})
const fmt = (n: number, t: Tool) =>
  t.unit === '元' ? yuan(n) : round(n) + (t.unit ? ' ' + t.unit : '')
const describe = (tool: Tool) => [
  row('触发', events[tool.event]),
  row(
    '条件',
    tool.when === '1'
      ? '总是'
      : tool.when === 'clear == 1'
        ? '布局合规'
        : tool.when === 'clear == 0'
          ? '布局冲突'
          : tool.when,
  ),
  row('运行', operations[tool.action]),
  row('显示在', anchors[tool.anchor]),
  tool.action === 'remember'
    ? row('保留上限', tool.limit + ' 个不同布局')
    : tool.action === 'deny'
      ? row('拒绝原因', tool.reason!)
      : row('计算', tool.value + ' ' + tool.unit),
]
function metadata(receipt: Receipt) {
  const u = receipt.usage
  return help(
    receipt.source +
      ' · ' +
      round(receipt.ms) +
      ' ms · ' +
      (u
        ? '输入 ' + u.input + ' / 输出 ' + u.output + ' tokens，缓存 ' + u.cached
        : receipt.source.startsWith('本机模型')
          ? '未收到用量回执'
          : '无推理调用') +
      ' · 草案 ' +
      receipt.bytes +
      ' B' +
      (receipt.verification
        ? ' · 本地验算 ' +
          receipt.verification.examples +
          ' 组，' +
          round(receipt.verification.ms) +
          ' ms'
        : ''),
  )
}
export function toolPanel(ui: UI, initial = '') {
  const text = el('textarea')
  text.rows = 4
  text.maxLength = 500
  text.value = initial || samples[0]
  text.id = 'brief'
  const fixed = button('用规则解析', () => author(ui, text.value, 'rule'), 'action', 'CodeXml')
  const local = button('用本机模型生成', () => author(ui, text.value, 'model'), 'primary', 'Sparkles')
  local.disabled = !hasLocalBackend()
  open(
    '为客厅做个工具',
    field('描述触发条件、计算和显示位置', text),
    group(fixed, local),
    help(
      local.disabled
        ? '单文件版可使用规则和 JSON。本机模型需要回到服务版。'
        : '只把要求和字段说明交给模型。可在末尾附上验算数据，留给框架独立核对。',
    ),
    sub('换一条需求'),
    ...samples.map((s) =>
      button(
        s,
        () => {
          text.value = s
          text.focus()
          panel.scrollTop = 0
        },
        'choice',
      ),
    ),
    button(
      '重放一次算错的模型草案',
      () => author(ui, readout.prompt + readout.checks, 'replay'),
      'choice',
      'RefreshCcw',
    ),
    button('编辑声明式程序', () => editor(ui), 'choice', 'FileCode'),
    ...(ui.session.world.state.tools.length
      ? [
          sub('房间中的工具'),
          ...ui.session.world.state.tools.map((t) =>
            button(t.def.title, () => manageTool(ui, t), 'choice'),
          ),
        ]
      : []),
  )
}
function editor(ui: UI, t: Tool = readToolIntent(samples[0])) {
  const text = el('textarea')
  text.rows = 12
  text.spellcheck = false
  text.value = JSON.stringify(t, null, 2)
  open(
    '工具声明',
    field('只允许受限表达式和本地操作', text),
    button('检查并预演', () => author(ui, text.value, 'data'), 'primary'),
    details(
      '可引用的变量',
      para(
        'clear 是整个布局的合规标记。margin 是单侧净余量，width、depth、x 和 z 均为厘米。price、total 与 budget 分别是单价、购物篮金额和单件预算，以元计算。count 是购物篮件数，items 是房间物件数。previous 是这个工具上次的读数，初始为零。',
      ),
    ),
    help('读数可组合加减乘除、比较、min、max、round、floor、ceil 和 abs。支持最多八个工具。'),
  )
}
let active: AbortController | undefined
export async function author(ui: UI, prompt: string, source: 'rule' | 'model' | 'data' | 'replay') {
  const text = prompt.trim()
  if (!text) throw Error('请输入一条需求')
  const demand = source === 'data' ? { prompt: text, check: undefined } : splitExamples(text)
  active?.abort()
  const controller = new AbortController()
  active = controller
  const { world } = ui.session
  const revision = world.revision
  const t0 = performance.now()
  const receipt: Receipt = {
    source:
      source === 'model'
        ? '本机模型 · Apple'
        : source === 'rule'
          ? '离线规则'
          : source === 'replay'
            ? '历史草案重放'
            : '开发者 JSON',
    bytes: 0,
    ms: 0,
    result: '未确认',
  }
  const stop = () => controller.abort()
  if (source === 'model') {
    open(
      '正在生成工具',
      para(text),
      help('只在本机处理。模型返回后，框架会核对字段、单位和触发条件。'),
      button('取消生成', close),
    )
    panel.addEventListener('close', stop, { once: true })
  }
  try {
    let result: unknown
    if (source === 'model') {
      if (!hasLocalBackend()) throw Error('本机服务不可用')
      const r = await fetch('/api/models/author', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'tool', prompt: demand.prompt }),
        signal: controller.signal,
      })
      if (!r.headers.get('content-type')?.includes('application/json'))
        throw Error('未找到本机模型服务')
      const raw = envelope.safeParse(await r.json())
      if (!raw.success) throw Error('模型回执格式无效')
      receipt.usage = raw.data.usage
      if (!r.ok || !raw.data.available || raw.data.error)
        throw Error(raw.data.error || '这台设备未启用本机模型')
      if (!receipt.usage) throw Error('没有收到本机模型的用量回执')
      result = raw.data.tool
    } else if (source === 'rule') result = readToolIntent(demand.prompt)
    else if (source === 'replay') result = readout.candidate
    else result = JSON.parse(text)
    if (controller.signal.aborted || active !== controller) return
    if (world !== ui.session.world || world.revision !== revision) throw Error('场景已更新，请重新生成')
    const original = parseTool(result, customUnits(world.definition))
    receipt.bytes = bytes(JSON.stringify(original))
    let audit =
      source === 'data'
        ? { kind: 'direct', reason: '直接使用你提交的声明' }
        : reviewToolIntent(demand.prompt, original)
    if (audit.kind === 'conflict') throw Error(audit.reason)
    const checkStart = performance.now()
    const proof = demand.check ? checkReadout(original, demand.check) : undefined
    const tool = proof?.tool ?? original
    if (proof) {
      if (proof.repaired && audit.kind === 'checked')
        throw Error('算例与已识别的明确需求冲突，请检查数字')
      receipt.verification = {
        original: original.value,
        approved: tool.value,
        examined: proof.examined,
        examples: proof.after.length,
        ms: performance.now() - checkStart,
      }
      audit = {
        kind: 'examples',
        reason: '通过 ' + proof.after.length + ' 组独立算例。仅核验这些输入，请检查其他情况和公式。',
      }
    }
    const preview = world.preview({ op: 'install', tool })
    const program = compileTool(tool)
    const example = program.evaluate(world.kernel.facts(world.state))
    receipt.ms = performance.now() - t0
    const outcome =
      example === undefined
        ? '当前条件未触发'
        : tool.action === 'show'
          ? fmt(example, tool)
          : tool.action === 'remember'
            ? '下一次匹配时记录'
            : tool.action === 'deny'
              ? tool.reason!
              : '额外预留 ' + example + ' cm'
    const approve = button(
      '安装到房间',
      () => {
        if (world !== ui.session.world) throw Error('这个房间已切换，请重新预演')
        ui.commit(preview)
        receipt.result = '已安装 · ' + tool.title
        close()
        notice(
          tool.action === 'remember'
            ? '移动家具试试，符合条件的布局会留下缩影'
            : '工具已安装到' + anchors[tool.anchor],
        )
      },
      'primary',
    )
    approve.id = 'installTool'
    if (audit.kind === 'unverified') approve.disabled = true
    open(
      '预演 · ' + tool.title,
      ...(source === 'data' ? [] : [para(demand.prompt)]),
      ...(source === 'replay' ? [help('历史草案重放。本次没有调用模型。')] : []),
      ...(proof?.repaired
        ? [
            el('p', '原式未通过验算', 'error'),
            row('原式', original.value),
            help('仅重排原有运算和数字，检查了 ' + proof.examined + ' 种写法。请确认下面的修正。'),
          ]
        : []),
      ...describe(tool),
      ...(proof
        ? [
            details(
              '查看独立算例',
              ...proof.after.map((r, i) =>
                row(
                  '输入 ' + r.x + ' · 预期 ' + r.expected,
                  (proof.repaired ? '原式 ' + round(proof.before[i].actual) + ' → ' : '') +
                    round(r.actual),
                ),
              ),
            ),
          ]
        : []),
      row('现场试算', outcome),
      el('p', audit.reason, audit.kind === 'unverified' ? 'error' : 'good'),
      metadata(receipt),
      approve,
      group(
        button('编辑公式', () => editor(ui, tool)),
        button('重新描述', () => toolPanel(ui, source === 'data' ? '' : text)),
      ),
      details('完整程序', el('pre', JSON.stringify(tool, null, 2))),
      help('工具只会记录局部状态或提出建议，没有商家下单权限。'),
    )
    if (audit.kind === 'unverified') receipt.result = '需人工复核'
  } catch (e) {
    const reason = errorText(e)
    receipt.result = controller.signal.aborted ? '已取消' : '拒绝 · ' + reason
    if (!controller.signal.aborted && active === controller) {
      open(
        '未安装工具',
        el('p', reason, 'error'),
        metadata({ ...receipt, ms: performance.now() - t0 }),
        button('修改要求', () => toolPanel(ui, source === 'data' ? '' : text), 'primary'),
        ...(source === 'model' ? [button('改用离线规则', () => author(ui, text, 'rule'))] : []),
      )
    }
  } finally {
    if (!receipt.ms) receipt.ms = performance.now() - t0
    panel.removeEventListener('close', stop)
    if (active === controller) active = undefined
    ui.ledger.push(receipt)
  }
}
function thumbnail(ui: UI, layout: Layout) {
  const room = ui.view.room
  const map = svg('svg', { viewBox: '0 0 ' + room.w + ' ' + room.d, 'aria-hidden': 'true' })
  map.append(svg('rect', { x: 0, y: 0, width: room.w, height: room.d, fill: '#e6dac8' }))
  map.append(
    svg('polyline', {
      points: room.route.map((p) => p.x + ',' + (room.d - p.z)).join(' '),
      stroke: '#c4d5bf',
      'stroke-width': room.clearance,
      fill: 'none',
    }),
  )
  for (const o of layout.objects) {
    const model = ui.session.world.kernel.model(o.key)
    for (const part of worldParts(model.shape, o.pose)) {
      map.append(
        svg('polygon', {
          points: corners(part)
            .map((p) => p.x + ',' + (room.d - p.z))
            .join(' '),
          fill: '#' + (model.specs?.color ?? model.pieces[0].color).toString(16).padStart(6, '0'),
          stroke: '#39352b',
          'stroke-width': 0.045,
        }),
      )
    }
  }
  return map
}
export function toolsOnStage(ui: UI) {
  const root = $('tools')
  root.replaceChildren()
  if (ui.mode === 'face' || ui.mode === 'inspect' || ui.mode === 'list') return
  for (const inst of ui.session.world.state.tools) {
    const t = inst.def,
      node = el('div', undefined, 'pinBoard')
    node.dataset.anchor = t.anchor
    node.dataset.subject = inst.subject ?? ''
    const title = button(t.title, () => manageTool(ui, inst), 'toolTitle')
    title.title = '查看条件或移除工具'
    node.append(title)
    if (t.action === 'remember') {
      if (!inst.memory.length) node.append(help('等待第一次触发'))
      inst.memory.forEach((layout, at) => {
        const b = button(
          '',
          () => ui.confirm(ui.session.world.preview({ op: 'restore', tool: inst.id, at })),
          'memory',
        )
        b.title = '预览并恢复第 ' + (at + 1) + ' 个布局'
        b.setAttribute('aria-label', b.title)
        b.append(thumbnail(ui, layout))
        node.append(b)
      })
    } else if (t.action === 'deny') node.append(help(t.reason!))
    else if (inst.reading !== undefined) {
      if (t.action === 'propose' && inst.subject) {
        node.append(
          button(
            '看建议',
            () =>
              ui.confirm(
                ui.session.world.preview({
                  op: 'place',
                  ids: [inst.subject!],
                  extra: inst.reading! / 100,
                }),
              ),
            'primary',
          ),
        )
      } else node.append(el('strong', fmt(inst.reading, t)))
    } else node.append(help('条件未触发'))
    root.append(node)
  }
}
export function manageTool(ui: UI, inst: Installed) {
  open(
    inst.def.title,
    ...describe(inst.def),
    el('pre', JSON.stringify(inst.def, null, 2)),
    button('基于此工具创建', () => editor(ui, inst.def)),
    button(
      '移除工具与记录',
      () => {
        ui.commit({ op: 'forget', tool: inst.id })
        close()
      },
      'action',
      'Trash2',
    ),
  )
}
export function ledger(ui: UI) {
  const { world, source, home } = ui.session,
    s = ui.stage,
    stats = s.stats
  const u = ui.ledger.reduce(
    (a, b) => ({
      input: a.input + (b.usage?.input ?? 0),
      output: a.output + (b.usage?.output ?? 0),
      cached: a.cached + (b.usage?.cached ?? 0),
    }),
    { input: 0, output: 0, cached: 0 },
  )
  const items = ui.ledger.map((r) =>
    details(
      r.result,
      metadata(r),
      ...(r.verification
        ? [
            row('原式', r.verification.original),
            row('候选公式', r.verification.approved),
            row('检查写法', String(r.verification.examined)),
          ]
        : []),
    ),
  )
  const observed = ui.ledger.filter((r) => r.usage).length
  const jump = el('a', '打开开发台，试跑独立的空间应用 ↗')
  jump.href = './workshop.html'
  jump.target = '_blank'
  jump.rel = 'noopener'
  const studio = el('a', '用一句话创建新的三维应用 ↗')
  studio.href = './studio.html'
  studio.target = '_blank'
  studio.rel = 'noopener'
  open(
    '框架与开销',
    el('p', stats.backend === 'gpu' ? 'WebGL 2 · SDF' : 'CPU / Wasm · SDF', 'lead'),
    ...(location.protocol === 'file:'
      ? [help('开发体验包提供独立的空间应用开发台。')]
      : [studio, jump]),
    help('这次打开页面以来的实际记录。移动、选取、换垫、求解和已安装工具都在框架里执行。'),
    row('房间首帧', round(ui.ready - ui.start) + ' ms'),
    row('最近一帧', round(stats.latestMs ?? 0) + ' ms'),
    row('内部画布', s.frame ? s.frame.width + ' × ' + s.frame.height : '准备中'),
    row('场景图元', String(s.frame?.parts ?? 0)),
    row('室内 / 人物绘制', stats.frames + ' / ' + stats.figureFrames + ' 帧'),
    row(
      '导购姿态与提交',
      stats.figureFrames ? round(stats.figureMs / stats.figureFrames) + ' ms / 帧' : '未加载',
    ),
    help('渲染时间是浏览器提交与同步读取的墙钟时间。人物层另计，不代表整机功耗或屏幕帧率。'),
    ...(stats.reason ? [para(stats.reason)] : []),
    sub('运行时生成'),
    row('带用量的模型回执', observed + ' 次'),
    row('输入 / 输出', u.input + ' / ' + u.output + ' tokens'),
    row('其中缓存输入', u.cached + ' tokens'),
    ...items.slice(-10).reverse(),
    button('现场做一个工具', () => toolPanel(ui), 'primary', 'Sparkles'),
    sub('来源与推断'),
    row(
      '商品来源',
      source.name +
        ' · ' +
        (source.kind === 'snapshot' ? '快照' : source.kind === 'html' ? '本地导入' : '本次读取'),
    ),
    row('识别 / 页面总计', source.entries.length + ' / ' + (source.total ?? '未知')),
    ...(source.stats
      ? [
          row(
            '读取 / 解析',
            round(source.stats.elapsedMs) + ' / ' + round(source.stats.parseMs) + ' ms',
          ),
          row('请求 / 载荷', source.stats.requests + ' 次 · ' + source.stats.bytes + ' B'),
        ]
      : []),
    row('房间', home.label + ' · 预留 ' + cm(home.error) + ' cm'),
    row('存档', ui.storage.status),
    details(
      '人物构成',
      para(
        '林岚是原创成年角色。人体身份、骨架、面部与手部网格来自 GNM Body 4.0，离线求出六组表情。Forma 负责服装、头发、视线、寻路和坐姿。',
      ),
      ...(s.assets
        ? [
            row('角色顶点 / 三角形', s.assets.vertices + ' / ' + s.assets.triangles),
            row('控制关节 / 表情', s.assets.names.length + ' / ' + s.assets.expressions.length),
          ]
        : []),
      para('表情按对话节奏驱动，没有声音输入或真人动作捕捉。姿势与家具接触经过简化。'),
    ),
    details(
      '一次性准备',
      para(
        '客厅示例和面部纹理由图像模型生成。示例照片手动标定，商品尺寸来源于网页，外观是参数化近似。开发和素材准备时的推理开销不在运行时计数里。',
      ),
    ),
    details('当前场景声明', el('pre', JSON.stringify(world.state.layout, null, 2))),
    button('删除本机存档', () =>
      open(
        '删除本机存档',
        para(
          '删除这个浏览器保存的房间、照片、工具与购物篮。当前页面仍可继续使用，下一次编辑将重新保存。',
        ),
        button(
          '确认删除',
          async () => {
            try {
              await ui.storage.clear()
              close()
              notice('本机存档已清除')
            } catch (e) {
              report(e)
            }
          },
          'primary',
        ),
      ),
    ),
  )
  content.dataset.panel = 'ledger'
}
