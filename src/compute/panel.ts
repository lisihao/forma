import {
  Activity,
  ArrowRight,
  Box,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  HardDrive,
  LockKeyhole,
  RadioTower,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  type IconNode,
} from 'lucide'
import { button, el, icon, message } from '../studio/controls'
import { ask, settings } from './client'
import { readReference, submitJob, type Draft, type Room } from './jobs'
import {
  canUse,
  usesKey,
  methodNames,
  operations,
  projection,
  providerNames,
  routeNames,
  tools,
  toolNames,
  uses,
  vendors,
  type PanelState,
  type Vendor,
  type LocalTool,
  type Primitive,
  type Purpose,
} from './contract'
export type { Draft } from './jobs'
import './settings.css'

type Tab = 'models' | 'gpu' | 'tools' | 'usage'
const tabs: [Tab, string, IconNode][] = [
  ['models', '模型与路由', RadioTower],
  ['gpu', 'Colab GPU', Cpu],
  ['tools', '本机工具', HardDrive],
  ['usage', '用量记录', Activity],
]
const hints: Record<LocalTool, string> = {
  humanoit:
    '请按 Humanoit 官方说明，在仓库外为我配置 HUMANOIT_PREVIEW_HOME 和本机 MCP 工作台。不要代我接受许可，也不要下载受限资产。用工作台当前来源测试回环连接。',
  lumen:
    '请在仓库外私有目录安装 Lumen CLI 0.9.0 及本机匹配的渲染后端，确认 Metal 支持，告知我包含 node_modules 的目录。不要把二进制、OIDN 或渲染文件提交到 Git。',
  blender:
    '请从 Blender 官网核对适合这台电脑的稳定版，安装前征得我同意。在仓库外安装并验证可执行文件，告诉我应填入 Forma 的绝对路径。',
  angelo:
    '请先和我确认所用 Angelo 项目的官方来源、版本与许可证。在仓库外单独安装并检查 CLI，告诉我应填入 Forma 的可执行路径。',
}
function action(id: string, text: string, on: () => unknown, svg?: IconNode, css = '') {
  const node = button(text, on, svg, css)
  node.id = 'compute-' + id
  return node
}
function field(label: string, control: HTMLElement) {
  const node = el('label', undefined, 'cp-field')
  node.append(el('span', label), control)
  return node
}
function input(id: string, v = '', hint = '', type = 'text') {
  const f = el('input')
  f.id = 'compute-' + id
  f.type = type
  f.value = v
  f.placeholder = hint
  f.spellcheck = false
  f.autocomplete = 'off'
  f.setAttribute('autocapitalize', 'off')
  return f
}
function item(title: string, detail: string) {
  const body = el('div', undefined, 'cp-copy')
  body.append(el('strong', title), el('small', detail))
  return body
}
function bar(...children: (Node | string)[]) {
  const node = el('div', undefined, 'cp-actions')
  node.append(...children)
  return node
}
function mark(on: boolean, label: string) {
  const b = el('span', label, 'cp-mark')
  b.dataset.live = String(on)
  return b
}
function disclosure(id: string, title: string, hint: string, on: boolean, label: string) {
  const block = el('details', undefined, 'cp-entry')
  block.id = 'compute-row-' + id
  const summary = el('summary')
  summary.append(item(title, hint), mark(on, label), icon(ChevronDown, 16))
  block.append(summary)
  return block
}
const guide = (id: LocalTool) =>
  id === 'lumen'
    ? '安装目录，内含 node_modules'
    : id === 'humanoit'
      ? '私有资产根目录，自动读取环境变量'
      : '可执行文件的绝对路径'
function callback(id: Vendor) {
  if (id === 'agy') return '沿用 agy 登录，无需 API Key。支持规划、造物和看图，调用前确认发送范围。'
  return id === 'codex'
    ? '沿用本机 CLI 登录。调用前单独确认。'
    : id === 'apple'
      ? '通过系统检测，图文在本机处理。'
      : id === 'local'
        ? '可使用 Ollama 或 MLX Server，限本机回环。'
        : '测试只读取模型目录。更换地址后需重新输入密钥。'
}
export async function openCompute(room: Room, draft?: Draft) {
  if (document.getElementById('compute-dialog')) return
  let selected: Tab = draft ? 'gpu' : 'models'
  let state: PanelState
  let job: AbortController | undefined
  const root = el('dialog', undefined, 'compute-panel')
  root.id = 'compute-dialog'
  root.setAttribute('aria-label', 'AI 与算力')
  const lifetime = new AbortController()
  const header = el('div', undefined, 'cp-header'),
    nav = el('nav'),
    stage = el('div', undefined, 'cp-content'),
    status = el('div', undefined, 'cp-status')
  const content = el('div', undefined, 'cp-body')
  const bottom = el('div', undefined, 'cp-footer')
  const close = action('close', '', () => root.close(), X)
  close.setAttribute('aria-label', '关闭配置')
  const lock = el('span', '只保存在此电脑')
  lock.prepend(icon(LockKeyhole, 14))
  header.append(el('h2', 'AI 与算力'), lock, close)
  const view = el('div', undefined, 'cp-layout')
  nav.setAttribute('aria-label', '配置分类')
  for (const [key, title, glyph] of tabs) {
    const b = action(
      'tab-' + key,
      title,
      () => {
        if (!job) {
          selected = key
          draft = undefined
          draw()
        }
      },
      glyph,
    )
    b.dataset.tab = key
    nav.append(b)
  }
  const reset = action(
    'clear',
    '清空配置',
    async () => {
      if (
        !(await ask(
          '清空本机配置？',
          '撤销模型与 GPU 授权，并删除本配置的密钥、工具路径、节点备注和用量记录。已入库的作品会保留。',
          '清空并撤权',
        ))
      )
        return
      job?.abort()
      await run(async (s) => {
        state = await settings({ op: 'clear' }, s)
        draw()
        notice('配置已清空，所有授权已撤销。')
      })
    },
    Trash2,
    'cp-danger',
  )
  const detect = action('refresh', '重新检测', () => load(true), RefreshCw)
  status.setAttribute('role', 'status')
  bottom.append(reset, status, detect)
  stage.append(content)
  view.append(nav, stage)
  root.append(header, view, bottom)
  document.body.append(root)
  function notice(text: string, error = false) {
    status.classList.toggle('cp-error', error)
    status.textContent = text
  }
  function busy(value: boolean) {
    content.setAttribute('aria-busy', String(value))
    for (const b of [
      ...content.querySelectorAll('button'),
      ...nav.querySelectorAll('button'),
      detect,
    ]) {
      if (b.dataset.live === 'true') continue
      if (value) {
        if (!b.disabled) {
          b.dataset.busy = '1'
          b.disabled = true
        }
      } else if (b.dataset.busy) {
        delete b.dataset.busy
        b.disabled = false
      }
    }
  }
  async function run(f: (s: AbortSignal) => Promise<void>) {
    if (job && !job.signal.aborted) return
    const op = (job = new AbortController())
    busy(true)
    notice('正在处理…')
    try {
      await f(AbortSignal.any([op.signal, lifetime.signal]))
    } catch (e) {
      if (!op.signal.aborted) notice(message(e), true)
    } finally {
      if (op === job) {
        job = undefined
        busy(false)
      }
    }
  }
  function load(force = false) {
    return run(async (s) => {
      state = await settings({ op: 'read', refresh: force }, s)
      draw()
      if (force) notice('本机检测完成。')
    })
  }
  async function change(payload: object, text: string, s: AbortSignal) {
    state = await settings({ ...payload, revision: state.revision }, s)
    draw()
    notice(text)
  }
  function draw() {
    notice('')
    content.replaceChildren()
    stage.scrollTop = 0
    for (const b of nav.querySelectorAll('button'))
      b.setAttribute('aria-current', String(b.dataset.tab === selected))
    if (selected === 'models') models()
    if (selected === 'gpu') gpu()
    if (selected === 'tools') localTools()
    if (selected === 'usage') ledger()
  }
  function heading(title: string, copy: string) {
    content.append(el('h3', title), el('p', copy, 'cp-sub'))
  }
  function section(text: string) {
    content.append(el('h4', text))
  }
  function models() {
    heading('按任务选择模型', '常用任务优先在本机完成。外部模型每次发送前都会请你确认。')
    const active = projection(state)
    const routes = el('div', undefined, 'cp-routes')
    const controls = {} as Record<Purpose, HTMLSelectElement>
    for (const k of uses) {
      const f = el('select')
      controls[k] = f
      f.id = 'compute-route-' + k
      f.add(new Option('暂不使用', ''))
      for (const id of active.models.filter((v) => canUse(v, k)))
        f.add(new Option(providerNames[id], id))
      f.value = active.routes[k] ?? ''
      f.onchange = () =>
        void run(async (s) =>
          change(
            {
              op: 'routes',
              routes: Object.fromEntries(uses.map((u) => [u, controls[u].value || null])),
            },
            '模型分工已保存。',
            s,
          ),
        )
      routes.append(field(routeNames[k], f))
    }
    content.append(routes)
    section('模型服务')
    for (const id of vendors) {
      const c = state.models[id],
        r = state.checks[id],
        builtin = !usesKey(id)
      const row = disclosure(
        id,
        providerNames[id],
        c.enabled || builtin ? r.detail : c.model || callback(id),
        c.enabled && r.ready,
        !c.enabled ? '停用' : r.ready ? '就绪' : '待检测',
      )
      const group = el('div', undefined, 'cp-fields')
      const base = input('base-' + id, c.base, 'https://…', 'url')
      const model =
        id === 'agy'
          ? el('select')
          : input('model-' + id, c.model, id === 'codex' ? '留空使用 CLI 默认模型' : '填写完整模型名')
      if (model instanceof HTMLSelectElement) {
        model.id = 'compute-model-agy'
        const populate = (check: PanelState['checks']['agy']) => {
          model.replaceChildren(new Option('沿用 CLI 默认模型', ''))
          for (const o of check.options ?? []) model.add(new Option(o.title, o.id))
          if (c.model && !(check.options ?? []).some((o) => o.id === c.model))
            model.add(new Option(c.model + ' · 当前不可用', c.model))
          model.value = c.model
          row.querySelector('small')!.textContent = check.detail
        }
        populate(r)
        row.ontoggle = () => {
          if (!row.open || state.checks.agy.options?.length) return
          void run(async (s) => {
            notice('正在通过 agy 读取本机账号可用的模型…')
            const latest = await settings({ op: 'agy-models' }, s)
            if (latest.revision !== state.revision) {
              state = latest
              draw()
              return
            }
            state = latest
            populate(state.checks.agy)
            notice(state.checks.agy.detail, !state.checks.agy.ready)
          })
        }
      }
      const budget = input('budget-' + id, String(c.budget), '', 'number')
      budget.min = '128'
      budget.max = '1000000'
      const key = input(
        'key-' + id,
        '',
        state.keyStorage === 'keychain'
          ? r.hasKey
            ? '•••••••• · 已存入钥匙串'
            : '验证通过后存入 macOS 钥匙串'
          : r.hasKey
            ? '•••••••• · 仅本次服务有效'
            : '密钥仅保留在内存',
        'password',
      )
      if (!builtin) group.append(field('Base URL', base))
      if (id !== 'apple') group.append(field('模型名', model))
      if (!builtin) group.append(field('API Key' + (id === 'local' ? '（可选）' : ''), key))
      group.append(field('单次预算提醒 · tokens', budget))
      const save = action(
        'enable-' + id,
        builtin ? (c.enabled ? '检测并保存' : '启用并检测') : '测试连通性并启用',
        () =>
          run(async (s) => {
            const entry = {
              enabled: true,
              base: base.value.trim(),
              model: model.value.trim(),
              budget: Number(budget.value),
            }
            const value = key.value.trim()
            key.value = ''
            const result = await settings(
              { op: 'model', revision: state.revision, entry, id, key: value || undefined },
              s,
            )
            state = result
            draw()
            notice(providerNames[id] + ' · ' + result.checks[id].detail, !result.checks[id].ready)
          }),
        Check,
        'cp-primary',
      )
      const actions = bar(save)
      if (c.enabled)
        actions.prepend(
          action('disable-' + id, '停用并撤权', () =>
            run((s) =>
              change({ op: 'model', id, entry: { ...c, enabled: false } }, '已从候选模型中移除。', s),
            ),
          ),
        )
      const retention = builtin
        ? ''
        : state.keyStorage === 'keychain'
          ? ' 验证后由 macOS 钥匙串保管，停用即删除。'
          : ' 密钥只保留至服务重启。'
      row.append(group, el('p', callback(id) + retention + ' 预算仅作提醒。', 'cp-note'), actions)
      content.append(row)
    }
  }
  function gpu() {
    const w = state.worker,
      live = !!w && w.expires > Date.now()
    heading('Colab GPU', '用 Notebook 启动节点，再填入服务地址和一次性配对码。无需在这里登录 Google。')
    if (live) {
      const { caps } = w!
      const conn = el('div', undefined, 'cp-connection')
      conn.append(
        icon(Cpu, 24),
        item(
          caps.gpu + (caps.memoryMiB ? ' · ' + (caps.memoryMiB / 1024).toFixed(1) + ' GiB' : ''),
          (state.gpu?.note || '已配对') +
            ' · ' +
            new Date(w!.expires).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) +
            ' 到期',
        ),
        mark(true, caps.simulated ? '协议演示' : '已连接'),
      )
      content.append(conn)
      const caption = el(
        'p',
        new URL(state.gpu!.base).host + ' · ' + caps.primitives.join(' / '),
        'cp-note',
      )
      content.append(caption)
      const disconnect = action('disconnect', '断开并撤权', () => {
        job?.abort()
        return run((s) => change({ op: 'disconnect' }, '节点已断开，授权已撤销。', s))
      })
      disconnect.dataset.live = 'true'
      if (!caps.primitives.length) {
        content.append(el('p', '节点未声明任务，请注册模型后重新配对。'), disconnect)
        return
      }
      section('新建三维任务')
      const op = el('select')
      op.id = 'compute-primitive'
      for (const p of caps.primitives) op.add(new Option(methodNames[operations[p]] + ' · ' + p, p))
      if (draft && caps.primitives.includes(draft.primitive)) op.value = draft.primitive
      const text = el('textarea')
      text.rows = 2
      text.maxLength = 650
      text.id = 'compute-description'
      text.placeholder = '描述想放在桌上的物件'
      text.value = draft?.description ?? (caps.simulated ? '生成一个几何校准样件' : '')
      const image = input('image', '', '', 'file')
      image.accept = 'image/jpeg,image/png,image/webp,.glb'
      const preview = el('small', '只读取你选中的文件，最大 8 MiB。')
      image.onchange = () => {
        const file = image.files?.[0]
        preview.textContent = file
          ? file.name + ' · ' + Math.ceil(file.size / 1024) + ' KB'
          : '未选择附件'
      }
      const read = action('read-image', '看图起草', () =>
        run(async (s) => {
          const file = image.files?.[0]
          if (!file) throw Error('请先选择一张图片。')
          const a = await readReference(state, file, text.value, s)
          s.throwIfAborted()
          text.value = a.description
          notice('已写入草稿，仍需确认提交。')
        }),
      )
      const progress = el('progress')
      progress.hidden = true
      progress.max = 100
      const stop = action('cancel', '取消任务', () => {
        job?.abort()
        progress.hidden = stop.hidden = true
        notice('已取消，不会放入房间。')
      })
      stop.dataset.live = 'true'
      stop.hidden = true
      const submit = action(
        'submit',
        '提交并放到桌面',
        () =>
          run(async (s) => {
            stop.hidden = false
            const primitive = op.value as Primitive
            try {
              const result = await submitJob(
                room,
                state,
                { method: operations[primitive], primitive, description: text.value.trim() },
                image.files?.[0],
                s,
                (v, n) => {
                  progress.hidden = false
                  progress.value = n
                  notice(v)
                },
              )
              s.throwIfAborted()
              notice(result.text)
              if (result.uri) {
                const done = el('div', undefined, 'cp-complete')
                done.id = 'compute-complete'
                done.dataset.asset = result.uri
                done.append(
                  icon(Check),
                  item('资产库已更新', result.text),
                  action('done', '回到房间', () => root.close(), ArrowRight, 'cp-primary'),
                )
                content.querySelector('.cp-complete')?.remove()
                content.prepend(done)
                stage.scrollTop = 0
              }
              if (result.pose) {
                const a = el('a', '下载本机姿态 JSON')
                a.href =
                  'data:application/json;charset=utf-8,' +
                  encodeURIComponent(JSON.stringify(result.pose))
                a.download = 'pose.json'
                content.append(a)
              }
            } finally {
              stop.hidden = progress.hidden = true
            }
          }),
        Box,
        'cp-primary',
      )
      op.onchange = () => {
        submit.lastChild!.textContent =
          operations[op.value as Primitive] === 'gpu3d.extract_body_pose'
            ? '提取姿态数据'
            : '提交并放到桌面'
      }
      op.onchange(new Event('change'))
      content.append(
        field('节点任务', op),
        field('要求', text),
        field('参考图或 GLB', image),
        preview,
        bar(disconnect, stop, read, submit),
        progress,
      )
      if (caps.simulated)
        content.append(el('p', '当前节点仅返回自制几何样件，不做模型推理。', 'cp-note'))
    } else {
      const base = input('endpoint', state.gpu?.base || '', 'https://worker.example.org', 'url')
      const code = input('token', '', '输入一次性 Bearer Token', 'password')
      const note = input('note', state.gpu?.note || '', '例如个人 A100 额度')
      note.maxLength = 72
      const go = action(
        'pair',
        '测试连通性',
        () =>
          run(async (s) => {
            const token = code.value.trim()
            code.value = ''
            if (!base.value.trim() || !token) throw Error('请填写节点地址和一次性配对码。')
            await change(
              { op: 'pair', code: token, entry: { base: base.value.trim(), note: note.value } },
              '已读取节点清单。未上传文件。',
              s,
            )
          }),
        RadioTower,
        'cp-primary',
      )
      const link = el('a', '下载 Notebook')
      link.href = '/tools/colab/forma-gpu-worker.ipynb'
      link.download = 'forma-gpu-worker.ipynb'
      const copy = el('div', undefined, 'cp-note')
      copy.append(
        icon(ShieldCheck, 16),
        '仅支持本机回环或已获准的 HTTPS 服务。令牌只用一次，授权最长 15 分钟。',
      )
      content.append(
        field('Worker Endpoint', base),
        field('一次性配对码', code),
        field('账号或额度备注（可选，仅本机）', note),
        copy,
        bar(link, go),
      )
      if (state.gpu)
        content.append(el('p', '会话已过期或已重启，请从 Notebook 获取新配对码。', 'cp-note'))
    }
  }
  function localTools() {
    heading('本机工具', '自动检查已知安装位置。也可以指定路径，检测不会启动应用或安装软件。')
    for (const id of tools) {
      const c = state.tools[id],
        r = state.installed[id]
      const row = disclosure(
        id,
        toolNames[id],
        r.detail,
        r.ready && c.enabled,
        !c.enabled ? '停用' : r.ready ? '就绪' : '待配置',
      )
      const path = input('path-' + id, c.path, guide(id))
      const check = action(
        'check-' + id,
        '检测并启用',
        () =>
          run((s) =>
            change(
              { op: 'tool', id, entry: { path: path.value.trim(), enabled: true } },
              '已更新本机工具。',
              s,
            ),
          ),
        Check,
        'cp-primary',
      )
      const group = bar(check)
      if (c.enabled)
        group.prepend(
          action('off-' + id, '停用', () =>
            run((s) => change({ op: 'tool', id, entry: { ...c, enabled: false } }, '已停用。', s)),
          ),
        )
      row.append(field(guide(id), path), group)
      content.append(row)
      if (!r.ready) {
        const copy = action(
          'guide-' + id,
          '复制给 AI 的配置指引',
          async () => {
            try {
              await navigator.clipboard.writeText(hints[id])
              notice('已复制 ' + toolNames[id] + ' 配置指引。')
            } catch {
              notice('无法访问剪贴板，可展开后手动复制。')
              row.open = true
              row.append(el('p', hints[id]))
            }
          },
          Copy,
          'cp-link',
        )
        content.append(copy)
      }
    }
  }
  function ledger() {
    heading('本机用量', '最近 100 次成功返回的调用。未提供用量的服务单独标记，不计入已知总数。')
    const sum = state.usage.reduce((n, r) => n + (r.tokens ? r.tokens.input + r.tokens.output : 0), 0)
    content.append(
      item(
        sum.toLocaleString() + ' tokens',
        state.usage.length +
          ' 次调用 · 含 ' +
          state.usage.filter((r) => !r.tokens).length +
          ' 次用量未知',
      ),
    )
    if (!state.usage.length)
      content.append(el('p', '使用规划、造物或看图后，记录会显示在这里。', 'cp-note'))
    for (const r of state.usage) {
      const row = el('div', undefined, 'cp-ledger')
      const over = r.tokens && r.tokens.input + r.tokens.output > state.models[r.id].budget
      const detail = [
        new Date(r.at).toLocaleString('zh-CN'),
        providerNames[r.id],
        (r.ms / 1000).toFixed(1) + ' 秒',
        ...(over ? ['超过当前预算'] : []),
      ].join(' · ')
      row.append(
        item(routeNames[r.use], detail),
        el('span', r.tokens ? '入 ' + r.tokens.input + ' / 出 ' + r.tokens.output : '用量未知'),
      )
      content.append(row)
    }
  }
  root.addEventListener(
    'close',
    () => {
      lifetime.abort()
      job?.abort()
      root.remove()
    },
    { once: true },
  )
  window.addEventListener(
    'forma-compute-invalidated',
    () => {
      job?.abort()
      void load()
    },
    { signal: lifetime.signal },
  )
  root.showModal()
  await load()
}
