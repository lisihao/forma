import { ArrowRight, Check, Download, Maximize2, Timer, WandSparkles } from 'lucide'
import cafe from '../../examples/habitat/midnight-cafe.world.json'
import island from '../../examples/habitat/island-beacon.world.json'
import { readBounded } from '../../plugins/forge-sculta/artifact'
import { hasLocalBackend } from '../site-url'
import { plugins } from '../plugins/catalog'
import { btn, button, byId, close, download, el, icon, message, sheet } from '../studio/controls'
import type { StudioSession } from '../composer/studio'
import { assembleAssets, modelBill, reviewWorld, type ModelBill, type WorldResult } from './compiler'
import { parseWorldIR, type WorldIR } from './ir'
import { field, providerFields } from './providers'

// Start the tea party without either beacon. The user can install a light,
// or open the complete blueprint as a self-contained example.
const tea = {
  ...island,
  world: { ...island.world, id: 'tea-ceremony' },
  laws: island.laws.filter((b) => b.target !== 'lampGlow'),
  objects: island.objects.filter((o) => o.id !== 'beacon'),
}

function formatIR(ir: WorldIR) {
  if (!ir.objects.every((o) => o.kind === 'asset')) return JSON.stringify(ir, null, 2)
  const lines = (items: unknown[]) => items.map((v) => '    ' + JSON.stringify(v)).join(',\n')
  return [
    '{',
    '  "version": "' + ir.version + '",',
    '  "world": ' + JSON.stringify(ir.world) + ',',
    '  "domain": ' + JSON.stringify(ir.domain) + ',',
    '  "laws": [',
    lines(ir.laws),
    '  ],',
    '  "objects": [',
    lines(ir.objects),
    '  ]',
    '}',
  ].join('\n')
}

const example =
  '建一间深夜海边咖啡馆，用电影镜头拍下黄铜手冲壶、预算航标灯和专注表盘。原料支出达到 800 元就点亮灯罩，灵感卡积到两张时让壶升起倾斜。'
const ms = (value: number) =>
  value < 1000 ? Math.round(value) + ' ms' : (value / 1000).toFixed(2) + ' s'
function usage(ai: ModelBill | null) {
  if (!ai) return '直接编译，0 Token'
  const calls = ai.calls
  const known = calls.flatMap((call) => (call.usage ? [call.usage] : []))
  const units = known.reduce((n, c) => n + c.input + c.output, 0)
  const bill =
    known.length === calls.length ? units.toLocaleString() + ' Token' : 'Token 用量未完整报告'
  return [ai.provider + ' / ' + ai.model, calls.length + ' 次请求', bill].join('，')
}

function showReceipt(root: HTMLElement, { receipt, spec }: WorldResult, images: Map<string, string>) {
  const heading = el('div', undefined, 'world-line')
  heading.append(el('h3', spec.meta.title), el('span', ms(receipt.elapsedMs)))
  const summary = [
    plugins.worlds.get(spec.meta.skin)?.title,
    plugins.lenses.get(spec.meta.camera!)?.title,
    spec.character.name,
  ]
  root.replaceChildren(
    heading,
    el('div', summary.join(' / '), 'world-hint'),
    el('span', usage(receipt.ai), 'world-hint'),
  )
  for (const item of receipt.objects) {
    const row = el('div', undefined, 'world-object')
    const name = el('div', undefined, 'world-line')
    const proof = el('div')
    const thumb = el('div', undefined, 'world-thumb')
    name.append(el('strong', item.title))
    proof.append(name)
    if (item.kind === 'sculta') {
      const img = el('img')
      img.src = images.get(item.id)!
      img.alt = item.title + '的 Sculta 几何预览'
      thumb.append(img)
      const repaired = receipt.ai?.calls.some((c) => c.repair === item.id)
      name.append(
        el(
          'span',
          receipt.reused.includes(item.id)
            ? '复用几何'
            : (repaired ? '已修复，' : '') + ms(item.compileMs),
        ),
      )
      proof.title = [
        item.rule.when,
        item.materials.recipes.join(' / '),
        ...item.materials.emitters,
      ].join(' · ')
      proof.append(
        el('span', item.parts + ' 个水密部件，' + item.triangles.toLocaleString('zh-CN') + ' 个三角面'),
        el(
          'span',
          'Matsynth × ' +
            item.materials.recipes.length +
            (item.materials.emitters.length ? '，独立发光 × ' + item.materials.emitters.length : '') +
            '，' +
            item.rule.checks.length +
            ' 组验算通过',
        ),
      )
    } else if (item.kind === 'asset') {
      const png = images.get(item.id)
      if (png) {
        const img = el('img')
        img.src = png
        img.alt = item.title
        thumb.append(img)
      } else thumb.append(icon(Timer, 24))
      proof.append(
        el('span', item.uri),
        el(
          'span',
          item.rule ? item.rule.when + '，' + item.rule.checks.length + ' 组验算通过' : item.type,
        ),
      )
    } else {
      thumb.append(icon(Timer, 24))
      proof.append(el('span', item.type + '，S0 配置通过'))
    }
    row.append(thumb, proof)
    root.append(row)
  }
  const note = el('div', undefined, 'world-validated')
  note.append(icon(Check, 16), el('span', receipt.laws.length + ' 条环境法则通过验算'))
  root.append(note)
}

type State =
  | { phase: 'edit' }
  | { phase: 'running'; route: 'generate' | 'compile' }
  | { phase: 'error'; text: string }
  | { phase: 'review'; result: WorldResult }

export function openWorldPanel(
  current: () => StudioSession,
  initial: WorldIR | undefined,
  enter: (result: WorldResult, revise: boolean) => void,
) {
  const dialog = byId<HTMLDialogElement>('sheet')
  if (dialog.open || btn('world-open').disabled) return
  const local =
    hasLocalBackend() &&
    !document.getElementById('portable') &&
    ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  const owner = current(),
    revision = owner.revision
  if (document.getElementById('portable') || location.protocol === 'file:') {
    sheet(
      '一句话建世界',
      el('p', '离线作品可直接操作。要编译新蓝图，请在 Forma 里打开。'),
      button('下载海岛航标蓝图', () => download('island-beacon.world', island), Download),
      button('下载咖啡馆蓝图', () => download('midnight-cafe.world', cafe), Download),
    )
    return
  }
  const lifetime = new AbortController(),
    { signal } = lifetime
  const root = el('div', undefined, 'world-builder')
  const left = el('div', undefined, 'world-compose')
  const fields = local ? providerFields(signal, render) : undefined
  const prompt = el('textarea'),
    code = el('textarea')
  prompt.id = 'world-prompt'
  prompt.rows = 3
  prompt.maxLength = 2000
  prompt.placeholder = '写下想要的空间、物件和联动规则'
  const examples = el('div', undefined, 'world-examples')
  for (const [title, body] of [
    ['海边咖啡馆', example],
    [
      '研发监控台',
      '做一个白天的研发监控台，用工时作单位。剩余工时不足 8 小时，红铜火箭离开底座；任务完成两项，点亮信号塔。',
    ],
    [
      '雨季书房',
      '在江南书房做一座带专注表盘的阅读角。用青瓷书灯提示待办，读完一本书，庭院多结一颗果。',
    ],
  ])
    examples.append(
      button(title, () => {
        prompt.value = body
        prompt.focus()
        render()
      }),
    )
  const ceremony = button('茶席倒水', () => {
    code.value = formatIR(parseWorldIR(tea))
    return run('compile')
  })
  ceremony.id = 'world-tea'
  ceremony.title = '一把壶、五只杯子，直接编译，0 Token'
  const lighthouse = button('海岛航标', () => {
    code.value = formatIR(parseWorldIR(island))
    return run('compile')
  })
  lighthouse.id = 'world-island'
  if (!local) examples.replaceChildren()
  examples.prepend(ceremony, lighthouse)
  const generate = button('生成并编译', () => run('generate'), WandSparkles, 'primary')
  generate.id = 'world-generate'
  const demo = button('直接编译示例', () => {
    code.value = JSON.stringify(cafe, null, 2)
    return run('compile')
  })
  demo.id = 'world-demo'
  demo.title = '编译潮汐咖啡馆预设，无需 AI'
  const actions = el('div', undefined, 'world-actions')
  const fresh = button('另建世界', () => {
    revise = false
    code.value = prompt.value = ''
    blueprint.open = false
    change({ phase: 'edit' })
    prompt.placeholder = '写下想要的空间、物件和联动规则'
    prompt.focus()
  })
  if (local) actions.append(generate, demo)
  actions.append(fresh)
  const receipt = el('section')
  receipt.id = 'world-receipt'
  const note = el('span', undefined, 'world-hint')
  const status = el('div')
  status.id = 'world-status'
  status.setAttribute('role', 'status')
  const input = field('描述这座世界', prompt)
  if (fields) left.append(input)
  left.append(examples)
  if (fields) left.append(fields.root)
  left.append(actions, note, status, receipt)
  const blueprint = el('details', undefined, 'world-blueprint')
  const title = el('summary', 'World IR 蓝图')
  code.id = 'world-ir'
  code.spellcheck = false
  code.wrap = 'soft'
  code.setAttribute('aria-label', 'World IR 蓝图 JSON')
  code.placeholder = '在这里粘贴 forma.world.v1 JSON，或先生成一座世界。'
  const compile = button('重编译世界', () => run('compile'))
  compile.id = 'world-compile'
  const save = button('下载', () => download('forma.world', readIR()), Download)
  const operations = el('div', undefined, 'world-actions')
  const expand = button(
    '展开蓝图',
    () => {
      const wide = root.classList.toggle('world-expanded')
      expand.lastChild!.textContent = wide ? '还原布局' : '展开蓝图'
      expand.setAttribute('aria-pressed', String(wide))
    },
    Maximize2,
  )
  expand.id = 'world-expand'
  operations.append(compile, save, expand, el('span', '0 Token'))
  blueprint.append(title, code, operations)
  const approve = button(
    '进入这座世界',
    () => {
      if (state.phase !== 'review' || !valid()) throw Error('空间已更新，请重新编译。')
      enter(state.result, revise)
      close()
    },
    undefined,
    'primary',
  )
  approve.id = 'world-enter'
  approve.append(icon(ArrowRight))
  const footer = el('div', undefined, 'world-footer')
  footer.append(el('span', '可一步撤销，回到原世界'), approve)
  root.append(left, blueprint, footer)
  let state: State = { phase: 'edit' }
  let revise = !!initial
  if (initial) {
    code.value = formatIR(initial)
    blueprint.open = true
  }
  const valid = () =>
    !signal.aborted &&
    dialog.open &&
    root.isConnected &&
    current() === owner &&
    owner.status === 'idle' &&
    owner.revision === revision
  function readIR() {
    try {
      return parseWorldIR(JSON.parse(code.value))
    } catch (e) {
      if (e instanceof SyntaxError) throw Error('请检查蓝图 JSON 语法。' + e.message)
      throw e
    }
  }
  function render() {
    const running = state.phase === 'running',
      reviewed = state.phase === 'review'
    const editing = !!code.value.trim()
    root.dataset.phase = state.phase
    root.classList.toggle('has-ir', blueprint.open)
    input.firstChild!.textContent = editing ? '继续修改' : '描述这座世界'
    generate.lastChild!.textContent = editing ? '追问修改' : '生成并编译'
    generate.classList.toggle('primary', !reviewed)
    generate.disabled = running || !fields?.enabled() || !prompt.value.trim()
    prompt.readOnly = code.readOnly = running
    if (fields) fields.root.inert = running
    examples.inert = running
    compile.disabled = save.disabled = running || !editing
    fresh.disabled = demo.disabled = running
    fresh.hidden = !editing
    demo.hidden = examples.hidden = editing
    note.textContent = !local
      ? '可直接编译资产蓝图。使用本机服务可生成新造物。'
      : editing
        ? '追问会把当前蓝图发给所选模型。仅改 JSON 可直接重编译。'
        : '生成会请求所选模型。茶席倒水与直接编译示例均消耗 0 Token。'
    approve.disabled = !reviewed || !!prompt.value.trim()
    footer.hidden = receipt.hidden = !reviewed
    status.classList.toggle('hot', state.phase === 'error')
    status.textContent =
      state.phase === 'error'
        ? state.text
        : state.phase === 'running'
          ? state.route === 'generate'
            ? '正在生成世界蓝图并逐件编译…'
            : '正在检查法则、装配和材质…'
          : ''
  }
  function change(next: State) {
    state = next
    render()
  }
  async function remote(
    route: 'generate' | 'compile',
    currentIR: WorldIR | undefined,
    thumbnail: (id: string, png: string) => void,
  ) {
    if (!fields) throw Error('现场造物需要本机 Sculta 服务')
    const body =
      route === 'compile'
        ? currentIR
        : { ...fields.request(), prompt: prompt.value.trim(), current: currentIR }
    const response = await fetch('/api/forma/world/' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
      redirect: 'error',
      cache: 'no-store',
    })
    const data = JSON.parse(new TextDecoder().decode(await readBounded(response.body, 7_000_000)))
    if (!response.ok) {
      const ai = modelBill.safeParse(data.ai)
      throw Error((data.error ?? '编译失败') + (ai.success ? '　' + usage(ai.data) : ''))
    }
    return reviewWorld(data, route === 'compile' ? currentIR : undefined, thumbnail)
  }
  async function run(route: 'generate' | 'compile') {
    if (state.phase === 'running' || !valid()) return
    try {
      const currentIR = code.value.trim() ? readIR() : undefined
      change({ phase: 'running', route })
      const images = new Map<string, string>()
      const thumbnail = (id: string, png: string) => images.set(id, png)
      const result =
        route === 'compile' && currentIR && !currentIR.objects.some((o) => o.kind === 'sculta')
          ? await assembleAssets(currentIR, undefined, thumbnail)
          : await remote(route, currentIR, thumbnail)
      if (!valid()) throw Error('空间已更新，请重新打开创世面板。')
      code.value = formatIR(result.ir)
      code.scrollTop = code.scrollLeft = 0
      blueprint.open = true
      prompt.value = ''
      prompt.placeholder = '例如，把灯罩改成薄荷色，其他保持不变'
      showReceipt(receipt, result, images)
      change({ phase: 'review', result })
    } catch (e) {
      if (!signal.aborted) change({ phase: 'error', text: message(e) })
    }
  }
  code.oninput = () => change({ phase: 'edit' })
  prompt.oninput = render
  blueprint.ontoggle = () => {
    if (!blueprint.open && root.classList.contains('world-expanded')) expand.click()
    render()
  }
  dialog.addEventListener(
    'close',
    () => {
      lifetime.abort()
      root.remove()
    },
    { once: true },
  )
  sheet('一句话建世界', root)
  render()
  if (local) prompt.focus()
  else ceremony.focus()
}
