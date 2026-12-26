import { plugins } from '../../src/plugins/runtime'
import type { HabitatMeasure } from '../../src/composer/habitat'
import type { WidgetEditorContext } from '../../src/plugins/types'
import { generated, readBounded, type Config, type Library } from './artifact'
import {
  endpointModel,
  forgeModels,
  generateRequest,
  validSettings,
  verifyRule,
  type ForgeApp,
  type ForgeReceipt,
} from './proposal'

export const composer = `
  <div class="forge-title">
    <h3><label for="forge-prompt">一句话造新物</label></h3>
    <span data-forge="engine">检查本机能力…</span>
  </div>
  <textarea id="forge-prompt" rows="2" maxlength="500" autocomplete="off" readonly
    placeholder="描述造型、材质和触发条件，例如超支时倾斜并亮起琥珀光"></textarea>
  <div class="forge-plan" hidden>
    <select data-forge="model" aria-label="规划模型"></select>
    <button type="button" data-forge="generate">生成并验算</button>
    <button type="button" data-forge="cancel" hidden>停止生成</button>
  </div>
  <details data-forge="connection" hidden>
    <summary>配置模型端点</summary>
    <div data-forge="settings" class="forge-settings"></div>
  </details>
  <div class="forge-designs" role="group" aria-label="示范作品">
    <button type="button" data-forge="replay">回放 Apple 实录</button>
  </div>`

const actions = { lift: '升起', tilt: '倾斜', spin: '转动', glow: '亮灯', turn: '旋转 45°' }
// Page-local, scoped to this plugin registration. Never retain a key, and
// never serialize an endpoint to a project, storage, receipt or export.
type Endpoint = { provider: string; baseUrl: string; model: string; timeoutMs: string }
const recent = new WeakMap<Library, Endpoint[]>()
const color = { amber: '琥珀光', warm: '暖光', mint: '薄荷绿光', blue: '蓝光' }
const step = {
  model: '模型调用',
  draft: '草案格式',
  geometry: '几何检查',
  materials: '材质核对',
  rule: '规则验算',
  preview: '预览核验',
  budget: '用量上限',
  verified: '通过',
}
const duration = (ms: number) => (ms < 1000 ? ms.toFixed(1) + ' ms' : (ms / 1000).toFixed(2) + ' s')
function element(tag: string, text: string) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

export function showRule(root: HTMLElement, app?: ForgeApp, labels?: HabitatMeasure) {
  root.hidden = !app
  root.replaceChildren()
  if (!app) return
  const { rule } = app
  const effects = rule.actions
    .map((a) => (a === 'glow' ? '亮起' + color[rule.color] : actions[a]))
    .join('、')
  const title = element('div', '')
  title.className = 'forge-title'
  title.append(element('strong', '公式通过 3 组验算'), element('span', '点击时' + actions[app.click]))
  const formula = element('p', '')
  const metric = {
    spent: labels?.amount ?? '支出',
    over: labels?.over ?? '超支',
    surplus: labels?.surplus ?? '结余',
    pending: '未完成数',
    completed: '已完成数',
  }[rule.metric]
  const comparison = { '>': '大于', '<': '小于', '>=': '至少', '<=': '至多', '==': '等于' }[rule.op]
  const unit = ['pending', 'completed'].includes(rule.metric) ? '项' : (labels?.unit ?? '')
  const threshold = ['¥', '$', '€', '£'].includes(unit)
    ? unit + rule.threshold
    : rule.threshold + ' ' + unit
  formula.append(
    metric + comparison + ' ' + threshold + ' 时' + effects + '　',
    element('code', rule.when),
  )
  const cases = element('div', '')
  cases.className = 'forge-cases'
  for (const { value, observed } of verifyRule(rule).checks) {
    const row = element('div', '')
    row.dataset.active = String(observed)
    row.append(element('b', String(value)), element('span', observed ? '触发' : '不触发'))
    cases.append(row)
  }
  root.append(title, formula, cases)
  if (rule.message) root.append(element('p', '管家说「' + rule.message + '」'))
}

export function showBill(root: HTMLElement, receipt?: ForgeReceipt) {
  root.hidden = !receipt
  root.replaceChildren()
  if (!receipt) return
  const { attempts, model } = receipt
  const known = attempts.flatMap((a) => (a.usage ? [a.usage] : []))
  const input = known.reduce((sum, u) => sum + u.input, 0)
  const output = known.reduce((sum, u) => sum + u.output, 0)
  const heading = element('div', '')
  heading.className = 'forge-title'
  heading.append(element('strong', model), element('span', duration(receipt.elapsedMs)))
  const total = known.length ? '已知输入 ' + input + ' / 输出 ' + output + ' Token' : 'Token 用量未知'
  root.append(
    heading,
    element('p', total + (known.length && known.length < attempts.length ? '，另有未报告用量' : '')),
  )
  for (const [i, a] of attempts.entries()) {
    const details = document.createElement('details')
    const token = a.usage ? a.usage.input + ' / ' + a.usage.output : '用量未知'
    const summary = element('summary', '')
    summary.append(
      element('span', (i ? '修复 ' + i : '初稿') + '　' + step[a.stage] + (a.error ? '未通过' : '')),
      element('span', token + '　' + duration(a.elapsedMs)),
    )
    details.append(
      summary,
      element(
        'p',
        (a.repair === 'rule'
          ? '仅重写规则。'
          : a.repair === 'geometry'
            ? '仅重写造型和材质。'
            : a.repair === 'materials'
              ? '仅重写材质。'
              : a.repair === 'assembly'
                ? '重新设计装配和规则。'
                : '') +
          '模型 ' +
          duration(a.modelMs) +
          (a.compileMs !== undefined ? '，严格编译 ' + duration(a.compileMs) : ''),
      ),
    )
    if (a.error) {
      const message = element('pre', a.error)
      details.append(message)
      details.open = true
    }
    root.append(details)
  }
}

export function aiPanel(ctx: WidgetEditorContext<Config>, library: Library) {
  const { root } = ctx
  const prompt = root.querySelector<HTMLTextAreaElement>('#forge-prompt')!
  const plan = root.querySelector<HTMLElement>('.forge-plan')!
  const model = root.querySelector<HTMLSelectElement>('[data-forge=model]')!
  const submit = root.querySelector<HTMLButtonElement>('[data-forge=generate]')!
  const cancel = root.querySelector<HTMLButtonElement>('[data-forge=cancel]')!
  const settings = root.querySelector<HTMLElement>('[data-forge=settings]')!
  const connection = root.querySelector<HTMLDetailsElement>('[data-forge=connection]')!
  const fields = new Map<string, HTMLInputElement>()
  // The live client owns the selected model lifetime. Inference itself uses
  // the same S0 provider on loopback so a local server never needs browser CORS.
  const providers = forgeModels(plugins.models.list())
  function choices() {
    model.replaceChildren()
    for (const provider of providers)
      model.add(new Option(provider.title + (endpointModel(provider) ? '（推荐）' : ''), provider.id))
    for (const [i, entry] of (recent.get(library) ?? []).entries())
      if (providers.some((p) => p.id === entry.provider))
        model.add(new Option(entry.model + ' / ' + new URL(entry.baseUrl).host, 'recent-' + i))
  }
  choices()
  const preset = () =>
    model.value.startsWith('recent-') ? recent.get(library)?.[Number(model.value.slice(7))] : undefined
  function configure() {
    for (const field of fields.values()) field.value = ''
    fields.clear()
    settings.replaceChildren()
    const entry = preset()
    const provider = providers.find((p) => p.id === (entry?.provider ?? model.value))
    connection.hidden = !provider?.settings?.length
    connection.open = !connection.hidden
    if (provider && endpointModel(provider))
      settings.append(
        element('p', '推荐 Qwen4-35B 及以上。可接 Ollama、MLX 或 DeepSeek 的 OpenAI 兼容端点。'),
      )
    for (const field of provider?.settings ?? []) {
      const label = element('label', field.title)
      const input = document.createElement('input')
      input.type = field.secret ? 'password' : 'text'
      input.maxLength = field.secret ? 2048 : field.key === 'baseUrl' ? 512 : 120
      input.autocomplete = 'off'
      input.spellcheck = false
      input.placeholder = field.placeholder ?? ''
      input.dataset.setting = field.key
      if (entry && Object.hasOwn(entry, field.key) && !field.secret)
        input.value = entry[field.key as keyof Endpoint]
      fields.set(field.key, input)
      label.append(input)
      settings.append(label)
    }
    if (fields.size)
      settings.append(
        element('p', '需求和字段名称将发送到所选端点，最多请求 3 次。密钥只在本次编辑中使用。'),
      )
  }
  model.onchange = configure
  configure()

  async function generate(signal: AbortSignal) {
    const labels = ctx.measure?.()
    if (!labels) throw Error('当前空间没有提供字段信息')
    const { unit, amount, surplus, over, tasks } = labels
    const request = generateRequest.safeParse({
      prompt: prompt.value.trim().replace(/[\r\n]+/g, ' '),
      provider: preset()?.provider ?? model.value,
      workspace: { unit, amount, surplus, over, tasks },
      ...(fields.size
        ? { settings: Object.fromEntries([...fields].map(([k, v]) => [k, v.value.trim()])) }
        : {}),
    })
    const provider = providers.find((p) => p.id === request.data?.provider)
    if (!request.success || !provider || !validSettings(provider, request.data.settings)) {
      if (fields.size) connection.open = true
      throw Error('请检查一句话需求、API 地址和模型名称。')
    }
    const payload = request.data
    connection.open = false
    const result = await plugins.models.run(payload.provider, async (_, lifetime) => {
      const owner = AbortSignal.any([signal, lifetime, AbortSignal.timeout(425_000)])
      try {
        const response = await fetch('/api/forma/sculta/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          signal: owner,
        })
        const data = JSON.parse(
          new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(response.body, 2_000_000)),
        )
        owner.throwIfAborted()
        if (!response.ok)
          throw Error(typeof data?.error === 'string' ? data.error : '本机生成服务不可用')
        return generated.parse(data)
      } catch (error) {
        if (signal.aborted) return
        throw error
      }
    })
    signal.throwIfAborted()
    if (!result) throw Error('本次生成已取消')
    const receipt = result.ok ? result.app.receipt : result.receipt
    if (
      receipt.prompt !== payload.prompt ||
      receipt.provider !== payload.provider ||
      (endpointModel(provider) && receipt.model !== payload.settings?.model)
    )
      throw Error('造物回执与原请求不符')
    const review = await accept(result)
    signal.throwIfAborted()
    if (endpointModel(provider) && payload.settings && URL.canParse(payload.settings.baseUrl)) {
      const { baseUrl, model: name, timeoutMs = '' } = payload.settings
      const old = recent.get(library) ?? []
      recent.set(
        library,
        [
          { provider: provider.id, baseUrl, model: name, timeoutMs },
          ...old.filter((x) => x.provider !== provider.id || x.baseUrl !== baseUrl || x.model !== name),
        ].slice(0, 4),
      )
      choices()
      model.value = 'recent-0'
    }
    return review
  }
  async function accept(result: ReturnType<typeof generated.parse>) {
    if (!result.ok) throw Object.assign(Error(result.error), { receipt: result.receipt })
    return library.verify(result)
  }
  return {
    prompt,
    submit,
    cancel,
    generate,
    replay: async () => accept(await library.recording()),
    update(enabled: boolean, generating: boolean) {
      const live = enabled && !!providers.length
      plan.hidden = !live
      connection.hidden = !live || !fields.size
      prompt.readOnly = !live || generating
      model.disabled = generating
      submit.hidden = generating
      submit.disabled = !prompt.value.trim() || generating
      cancel.hidden = !generating
      for (const field of fields.values()) field.disabled = generating
    },
    dispose() {
      for (const field of fields.values()) field.value = ''
      fields.clear()
    },
  }
}
