import { ArrowRight, Check, Download, Timer, WandSparkles } from 'lucide'
import cafe from '../../examples/habitat/midnight-cafe.world.json'
import tea from '../../examples/habitat/tea-ceremony.world.json'
import { readBounded } from '../../plugins/forge-sculta/artifact'
import { hasLocalBackend } from '../site-url'
import { plugins } from '../plugins/catalog'
import { btn, button, byId, close, download, el, icon, message, sheet } from '../studio/controls'
import type { StudioSession } from '../composer/studio'
import { assemblePreset, modelBill, reviewWorld, type ModelBill, type WorldResult } from './compiler'
import { parseWorldIR, type WorldIR } from './ir'
import { field, providerFields } from './providers'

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
  if (!local) {
    const status = el('p', '本机运行 npm run dev 可编译新蓝图。')
    const demo = button('茶席倒水', async () => {
      demo.disabled = true
      status.textContent = '正在核对茶具模型…'
      try {
        const res = await fetch('./habitat/tea-models.json', { redirect: 'error' })
        if (!res.ok) throw Error('无法读取预制茶具')
        const packed: unknown = JSON.parse(
          new TextDecoder().decode(await readBounded(res.body, 1_000_000)),
        )
        const result = await assemblePreset(parseWorldIR(tea), packed)
        if (!dialog.open || !demo.isConnected || owner !== current() || revision !== owner.revision)
          return
        enter(result, false)
        close()
      } catch (error) {
        status.textContent = message(error)
        demo.disabled = false
      }
    })
    demo.id = 'world-tea'
    sheet(
      '一句话建世界',
      status,
      ...(!document.getElementById('portable') && location.protocol !== 'file:' ? [demo] : []),
      button('下载示例蓝图', () => download('midnight-cafe.world', cafe), Download),
      button('下载茶席蓝图', () => download('tea-ceremony.world', tea), Download),
    )
    return
  }
  const lifetime = new AbortController(),
    { signal } = lifetime
  const root = el('div', undefined, 'world-builder')
  const left = el('div', undefined, 'world-compose')
  const fields = providerFields(signal, render)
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
    code.value = JSON.stringify(tea, null, 2)
    return run('compile')
  })
  ceremony.id = 'world-tea'
  ceremony.title = '一把壶、五只杯子，直接编译，0 Token'
  examples.prepend(ceremony)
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
  actions.append(generate, demo, fresh)
  const receipt = el('section')
  receipt.id = 'world-receipt'
  const note = el('span', undefined, 'world-hint')
  const status = el('div')
  status.id = 'world-status'
  status.setAttribute('role', 'status')
  const input = field('描述这座世界', prompt)
  left.append(input, examples, fields.root, actions, note, status, receipt)
  const blueprint = el('details', undefined, 'world-blueprint')
  const title = el('summary', 'World IR 蓝图')
  code.id = 'world-ir'
  code.spellcheck = false
  code.wrap = 'off'
  code.setAttribute('aria-label', 'World IR 蓝图 JSON')
  code.placeholder = '在这里粘贴 forma.world.v1 JSON，或先生成一座世界。'
  const compile = button('重编译世界', () => run('compile'))
  compile.id = 'world-compile'
  const save = button('下载', () => download('forma.world', readIR()), Download)
  const operations = el('div', undefined, 'world-actions')
  operations.append(compile, save, el('span', '0 Token'))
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
    code.value = JSON.stringify(initial, null, 2)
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
    generate.disabled = running || !fields.enabled() || !prompt.value.trim()
    prompt.readOnly = code.readOnly = running
    fields.root.inert = examples.inert = running
    compile.disabled = save.disabled = running || !editing
    fresh.disabled = demo.disabled = running
    fresh.hidden = !editing
    demo.hidden = examples.hidden = editing
    note.textContent = editing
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
  async function run(route: 'generate' | 'compile') {
    if (state.phase === 'running' || !valid()) return
    try {
      const currentIR = code.value.trim() ? readIR() : undefined
      const body =
        route === 'compile'
          ? currentIR
          : { ...fields.request(), prompt: prompt.value.trim(), current: currentIR }
      change({ phase: 'running', route })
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
      const images = new Map<string, string>()
      const result = await reviewWorld(data, route === 'compile' ? currentIR : undefined, (id, png) =>
        images.set(id, png),
      )
      if (!valid()) throw Error('空间已更新，请重新打开创世面板。')
      code.value = JSON.stringify(result.ir, null, 2)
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
  blueprint.ontoggle = render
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
  prompt.focus()
}
