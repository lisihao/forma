import { z } from 'zod'
import { plugins } from '../plugins/catalog'
import { el, message } from '../studio/controls'

const provider = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  title: z.string().max(2048),
  mode: z.enum(['http', 'cli', 'device']),
  model: z.string().max(2048).optional(),
  baseUrl: z.string().max(2048).optional(),
  hasKey: z.boolean(),
  cliAvailable: z.boolean(),
})
const locals = { Ollama: 11434, 'LM Studio': 1234, MLX: 8080, vLLM: 8000 }

export function field(caption: string, input: HTMLElement) {
  const label = el('label', caption)
  label.append(input)
  return label
}

// This form has the same lifetime as the open dialog. No settings are part of
// the IR, StudioSession, browser storage or the portable template.
export function providerFields(signal: AbortSignal, update: () => void) {
  const root = el('div', undefined, 'world-model')
  const choice = el('select'),
    mode = el('select'),
    url = el('input'),
    name = el('input'),
    key = el('input')
  choice.id = 'world-provider'
  mode.id = 'world-mode'
  url.id = 'world-url'
  name.id = 'world-model'
  key.id = 'world-key'
  key.type = 'password'
  url.type = 'url'
  for (const input of [url, name, key]) input.autocomplete = 'off'
  mode.add(new Option('HTTP', 'http'))
  mode.add(new Option('CLI', 'cli'))
  const details = el('details'),
    summary = el('summary', '模型设置')
  const hint = el('span', '读取本机预设…', 'world-hint')
  const family = el('select')
  family.setAttribute('aria-label', '本地服务地址')
  family.add(new Option('本地服务地址', ''))
  for (const [label, port] of Object.entries(locals))
    family.add(new Option(label, 'http://127.0.0.1:' + port + '/v1'))
  const address = field('API 地址', url)
  const secret = field('API Key（可选，仅本次）', key)
  const form = el('div', undefined, 'world-fields')
  form.append(family, address, field('模型', name), secret)
  details.append(summary, form)
  const selects = el('div', undefined, 'world-selects')
  selects.append(field('AI 提供方', choice), field('调用方式', mode))
  root.append(selects, details, hint)
  let items: z.infer<typeof provider>[] = []
  const selected = () => items.find((p) => p.id === choice.value)
  function enabled() {
    const item = selected()
    return (
      !!item &&
      !!name.value.trim() &&
      (mode.value === 'cli'
        ? item.cliAvailable
        : !!url.value.trim() && !!plugins.models.get('openai-compat'))
    )
  }
  function render() {
    const item = selected()
    if (!item) return
    const cli = mode.value === 'cli'
    address.hidden = secret.hidden = cli
    family.hidden = cli || item.id !== 'local'
    key.placeholder = item.hasKey && url.value === item.baseUrl ? '使用本机配置' : '留空则不提供'
    hint.textContent = cli
      ? item.cliAvailable
        ? name.value + '，使用本机命令'
        : '未检测到 CLI，请检查本机命令或切换到 HTTP。'
      : !plugins.models.get('openai-compat')
        ? '请先启用 OpenAI 兼容模型插件。'
        : [
            name.value || '请填写模型名',
            item.id === 'codex' && item.cliAvailable && '可切换到免 Key CLI',
          ]
            .filter(Boolean)
            .join('，')
    update()
  }
  choice.onchange = () => {
    const item = selected()!
    key.value = ''
    mode.value = item.mode
    name.value = item.model ?? ''
    url.value = item.baseUrl ?? ''
    family.value = url.value
    details.open = !name.value || (!url.value && item.mode === 'http')
    render()
  }
  family.onchange = () => {
    if (family.value) {
      url.value = family.value
      key.value = ''
      render()
    }
  }
  url.oninput = () => {
    key.value = ''
    family.value = url.value
    render()
  }
  mode.onchange = () => {
    key.value = ''
    render()
  }
  name.oninput = render
  signal.addEventListener(
    'abort',
    () => {
      key.value = ''
    },
    { once: true },
  )
  choice.disabled = mode.disabled = true
  void fetch('/api/forma/world/providers', { signal, redirect: 'error', cache: 'no-store' })
    .then(async (r) => {
      const data = await r.json()
      if (signal.aborted) return
      if (!r.ok) throw Error(data.error || '本机服务不可用')
      items = z.array(provider).parse(data)
      for (const item of items) {
        const option = new Option(
          item.title + (item.mode === 'device' ? '（仅单件与规则）' : ''),
          item.id,
        )
        option.disabled = item.mode === 'device'
        choice.add(option)
      }
      choice.disabled = mode.disabled = false
      choice.dispatchEvent(new Event('change'))
    })
    .catch((e) => {
      if (!signal.aborted) hint.textContent = message(e)
    })
  return {
    root,
    enabled,
    request() {
      if (!enabled()) throw Error('请检查模型设置')
      return {
        provider: choice.value,
        settings: {
          mode: mode.value,
          model: name.value.trim(),
          ...(mode.value === 'http' ? { baseUrl: url.value.trim(), apiKey: key.value } : {}),
        },
      }
    },
  }
}
