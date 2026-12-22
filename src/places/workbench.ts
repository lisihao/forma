import { bytes } from '../engine/runtime'
import type { PlaceApp } from './app'
import { type PlaceSpec, people } from './blueprint'
import { concise } from './storage'
import { btn, downloadJson, el, errorText, group, pretty, row, sizeText, stat } from './ui'

export type Page = 'source' | 'runtime' | 'usage'
const minimal: PlaceSpec = {
  title: '桌边小店',
  sky: 'dusk',
  resident: '小棠',
  state: { orders: 0 },
  items: [
    {
      kind: 'cup',
      name: '青釉杯',
      tone: 'jade',
      metrics: [
        { label: '已订', value: 'orders', unit: '只' },
        { label: '合计', value: 'orders * 68', unit: '元' },
      ],
      actions: [
        { label: '订一只', when: 'orders < 8', set: { orders: 'orders + 1' } },
        { label: '退一只', when: 'orders > 0', set: { orders: 'orders - 1' } },
      ],
    },
  ],
}
export function benchPanel(body: HTMLElement, app: PlaceApp, page: Page, route: (p: Page) => void) {
  const tabs = group('tabs')
  for (const [p, t] of Object.entries({ source: '应用定义', runtime: '渲染实测', usage: '推理用量' })) {
    const b = btn(t, () => route(p as Page), undefined, 'tab', 'dev-' + p)
    b.setAttribute('aria-pressed', String(page === p))
    tabs.append(b)
  }
  body.append(tabs)
  const w = app.snapshot()
  const line = (...nodes: HTMLElement[]) => body.append(group('stats', ...nodes))
  const intro = (s: string) => body.append(el('p', 'note', s))
  const title = (s: string) => body.append(el('h3', 'section', s))
  if (page === 'source') {
    intro('改动下面的 JSON 就能运行另一款应用。空间、物件、数值、动作由同一份定义生成。')
    const src = el('textarea', 'code')
    src.setAttribute('aria-label', '空间 JSON')
    src.spellcheck = false
    src.autocomplete = 'off'
    const catalog = app.catalog.find((q) => q.title === w.title)
    const full = concise(w)
    const state = el('p', 'sourceHint'),
      feedback = el('p', 'warning')
    feedback.setAttribute('role', 'alert')
    const inspect = () => {
      state.textContent =
        pretty(src.value.split('\n').length, 0) +
        ' 行 · ' +
        sizeText(new TextEncoder().encode(src.value).byteLength) +
        ' · JSON'
      feedback.textContent = ''
    }
    const set = (s: PlaceSpec) => {
      src.value = JSON.stringify(s, null, 2)
      src.scrollTop = 0
      inspect()
    }
    set(full)
    src.addEventListener('input', inspect)
    const run = btn(
      '运行',
      async () => {
        run.disabled = true
        try {
          if (src.value.length > 300000) throw Error('文件太大，请检查描述长度')
          const next: unknown = JSON.parse(src.value)
          await app.load(next as PlaceSpec)
        } catch (e) {
          feedback.textContent = errorText(e)
          run.disabled = false
        }
      },
      'Play',
      'fill',
      'run',
    )
    const options = group(
      'choices',
      btn('当前空间', () => set(full), undefined, 'soft', 'current'),
      btn('小店示例', () => set(minimal), undefined, 'soft', 'shop-example'),
    )
    if (catalog)
      options.append(btn('原始定义', () => set(catalog), undefined, 'soft', 'source-example'))
    const file = el('input')
    file.type = 'file'
    file.accept = '.json,application/json'
    file.hidden = true
    file.addEventListener('change', async () => {
      const f = file.files?.[0]
      if (!f) return
      try {
        if (f.size > 300000) throw Error('导入文件不得超过 300 KB')
        src.value = await f.text()
        inspect()
        JSON.parse(src.value)
      } catch (e) {
        feedback.textContent = errorText(e)
      } finally {
        file.value = ''
      }
    })
    const action = row(
      btn('导入', () => file.click(), 'Upload', 'quiet', 'import'),
      btn('导出当前空间', () => downloadJson(w.title, full), 'Download', 'quiet', 'export-world'),
      el('span', 'stretch'),
      run,
    )
    body.append(options, src, state, feedback, action, file)
    title('开发者入口')
    const snippet = el(
      'pre',
      'snippet',
      `import { mountPlace } from './forma.mjs'\n\nconst app = mountPlace(host, definition)\nawait app.ready\napp.patch([['spawn', 'lamp', '夜灯', 'milk']])`,
    )
    body.append(snippet)
    intro(
      '把上面的对象传给 mountPlace。框架负责几何、遮挡、拾取、行走、撤销和可用操作。短表达式只读取已声明的数值。',
    )
  } else if (page === 'runtime') {
    const f = app.frame,
      t = app.timing
    const frames = app.recent.filter((row) => row.phase === 'motion' && row.quality === f?.quality)
    const ms = frames.map((x) => x.ms).sort((a, b) => a - b)
    title('本次打开')
    line(
      stat('首次呈现', t.first ? pretty(t.first) + ' ms' : '等待中'),
      stat('首个清晰帧', t.clear ? pretty(t.clear) + ' ms' : '等待中'),
    )
    if (f) {
      title('最近一帧')
      line(
        stat('渲染尺寸', f.w + ' × ' + f.h),
        stat('合成耗时', pretty(f.ms) + ' ms'),
        stat('工作线程', String(f.workers)),
        stat('几何部件', String(f.solids)),
        stat('人物三角面', pretty(f.triangles, 0)),
        stat('人物合成', pretty(f.meshMs) + ' ms'),
      )
      intro(
        '每帧先投影几何边界，求解距离场和解析曲面，再按同一深度叠加骨骼人物。使用 CPU、WebAssembly 和 Canvas 2D，未创建 WebGL 或 WebGPU 上下文。',
      )
      if (ms.length) {
        title('最近 ' + ms.length + ' 个运动帧 · 同一档位')
        line(
          stat('中位耗时', pretty(ms[Math.floor(ms.length * 0.5)]) + ' ms'),
          stat('P95 耗时', pretty(ms[Math.ceil(ms.length * 0.95) - 1]) + ' ms'),
        )
      }
    }
    const changed = frames.filter((f) => f.reused > 0)
    if (changed.length) {
      const reused = changed.reduce((n, f) => n + f.reused, 0)
      const all = changed.reduce((n, f) => n + f.w * f.h, 0)
      title('固定视角下的局部更新')
      line(
        stat('命中帧数', String(changed.length)),
        stat('命中帧复用像素', pretty((100 * reused) / all) + '%'),
      )
      intro('同时覆盖新旧轮廓、投影和接触阴影。移动视角、改变多件物品或换光源时会完整重绘。')
    }
    title('应用数据')
    line(
      stat('物品', w.items.length + ' 件'),
      stat('人物', String(people(w).length)),
      stat('存档', sizeText(bytes(w))),
      stat('最近操作', app.action),
    )
    const last = app.place.report
    if (last.patch[0]?.[0] !== 'open') body.append(el('pre', 'snippet', JSON.stringify(last.patch)))
    body.append(
      btn(
        '导出帧记录',
        () => downloadJson('Forma 帧记录', { start: t, frames: app.recent }),
        'Download',
        'light wide',
        'export-frames',
      ),
    )
    intro(
      '数据来自此页面的最近 140 帧，切到此页时采样。耗时从派发到画面写入，不含显示器扫描。浏览器界面合成仍由系统决定，此处不估算整机功耗。',
    )
  } else {
    const logs = app.receipts,
      local = logs.filter((r) => r.inference),
      known = local.filter((r) => r.usage)
    const sum = (k: 'input' | 'output' | 'cached') => known.reduce((n, r) => n + r.usage![k], 0)
    title('本次会话 · 最近 ' + logs.length + ' 条记录')
    line(
      stat('推理请求', String(local.length)),
      stat('用量回执', known.length + ' / ' + local.length),
      stat('输入 token', pretty(sum('input'))),
      stat('输出 token', pretty(sum('output'))),
      stat('缓存 token', pretty(sum('cached'))),
      stat('仅框架执行', String(logs.length - local.length)),
    )
    intro(
      '模型只提出空间、回答或功能参数。每帧渲染、拖拽、碰撞检测与公式计算都在本地执行。这里不含开发框架时的编程用量，也不把字节数折算成 token。',
    )
    if (known.length < local.length)
      body.append(el('p', 'warning', '有请求未返回用量，合计仅包含收到的回执。'))
    if (!logs.length) intro('试着选中杯子，给它添加一个喝水记录。完成后再来查看。')
    for (const r of logs.slice(-24).reverse()) {
      const details = r.usage
        ? pretty(r.usage.input) + ' 入 / ' + pretty(r.usage.output) + ' 出 token'
        : r.inference
          ? '无用量回执'
          : '无推理'
      const item = group(
        'receipt',
        row(el('strong', '', r.kind), el('span', 'stretch'), el('span', '', pretty(r.ms) + ' ms')),
        el('p', '', r.source + ' · ' + details),
        el('small', 'muted', '数据 ' + sizeText(r.inputBytes) + ' → ' + sizeText(r.outputBytes)),
      )
      if (r.error) item.append(el('p', 'warning', r.error.slice(0, 90)))
      body.append(item)
    }
    if (logs.length)
      body.append(
        btn(
          '导出用量回执',
          () => downloadJson('Forma 推理记录', logs),
          'Download',
          'light wide',
          'export-log',
        ),
      )
  }
}
