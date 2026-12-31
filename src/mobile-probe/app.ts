import { measure } from './measure'
import {
  ids,
  issues,
  markdown,
  receipt,
  scenes,
  sources,
  values,
  type Mode,
  type Results,
  type Scene,
  type Source,
} from './receipt'

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => byId<HTMLButtonElement>(id)
const source = byId<HTMLSelectElement>('source'),
  mode = byId<HTMLSelectElement>('mode')
const dialog = byId<HTMLDialogElement>('test')
const output = byId<HTMLTextAreaElement>('output')
const results: Results = {}
let active: AbortController | undefined
for (const [value, title] of Object.entries(sources)) source.add(new Option(title, value))

function dimensions() {
  byId('device').textContent = innerWidth + ' × ' + innerHeight + '　DPR ' + devicePixelRatio
}
dimensions()
window.addEventListener('resize', dimensions)
byId('connection').hidden = !!window.crypto?.subtle

function render(current?: Scene) {
  const rows = byId('scenes')
  const headings = document.querySelectorAll('.columns span')
  rows.replaceChildren()
  for (const id of ids) {
    const m = results[id]
    const item = document.createElement('li')
    item.dataset.scene = id
    item.dataset.outcome = m?.outcome ?? 'pending'
    const row = document.createElement('div')
    row.className = 'entry'
    const link = document.createElement('a')
    link.href = './habitat.html#' + id
    link.target = '_blank'
    link.rel = 'noopener'
    const slug = document.createElement('small')
    slug.textContent = '#' + id
    link.append(scenes[id], slug)
    row.append(link)
    const flags = [
      m?.viewport?.overflow,
      m && (!m.webgl.available || m.webgl.lostEvents),
      m?.interaction && m.interaction.samples < 5,
      m?.idle && !m.idle.zeroRaf,
      m?.targets?.small.length,
    ]
    for (const [i, text] of values(m).entries()) {
      const cell = document.createElement('span')
      const caption = document.createElement('span')
      caption.className = 'caption'
      caption.textContent = headings[i + 1].textContent
      cell.setAttribute('role', 'group')
      cell.setAttribute('aria-label', caption.textContent ?? '')
      caption.setAttribute('aria-hidden', 'true')
      cell.append(caption, text)
      if (!m) cell.className = 'pending'
      else if (flags[i]) cell.className = 'caution'
      row.append(cell)
    }
    const single = document.createElement('button')
    single.type = 'button'
    single.disabled = !!active
    single.textContent = id === current ? '检测中' : m ? '重测' : '检测'
    single.setAttribute('aria-label', single.textContent + scenes[id])
    single.onclick = () => run([id])
    row.append(single)
    item.append(row)
    if (m) {
      const reason = document.createElement('details')
      const summary = document.createElement('summary')
      const notes = issues(m)
      const method =
        m.mode === 'wheel' ? '自动缩放' : m.interaction?.input === 'touch' ? '触屏拖动' : '手动拖动'
      reason.className = 'reason'
      summary.textContent = [sources[m.source], method, '查看详情'].join('，')
      reason.append(summary)
      const line = (text: string) => {
        const p = document.createElement('p')
        p.textContent = text
        reason.append(p)
      }
      if (m.error) {
        const error = document.createElement('p')
        error.className = 'reason caution'
        error.textContent = m.error
        item.append(error)
      } else line(notes.join('、') || '本次无异常')
      const { viewport: v, idle, targets, webgl, interaction } = m
      if (v)
        line(
          '内容宽 ' +
            v.scrollWidth +
            ' px，设备 DPR ' +
            v.devicePixelRatio +
            '，渲染 DPR ' +
            (m.rendererDpr ?? '—'),
        )
      if (interaction)
        line(
          '采集 ' + interaction.samples + ' 个帧间隔，实际渲染 ' + interaction.renderedFrames + ' 帧',
        )
      if (interaction?.initialWindow)
        line(
          '原始 ' +
            interaction.initialWindow.durationMs +
            ' ms：' +
            interaction.initialWindow.samples +
            ' 个间隔、' +
            interaction.initialWindow.renderedFrames +
            ' 帧；已继续采样',
        )
      if (idle)
        line(
          '静止 ' +
            idle.durationMs +
            ' ms，回调 ' +
            idle.callbacks +
            ' 次，渲染 ' +
            idle.renderedFrames +
            ' 帧',
        )
      if (targets?.small.length)
        line(
          '小于 44 CSS px 的控件　' +
            targets.small.map((t) => t.id + ' ' + t.width + ' × ' + t.height).join('、'),
        )
      line('上下文丢失 ' + webgl.lostEvents + ' 次，恢复 ' + webgl.restoredEvents + ' 次')
      if (webgl.extensions) line('WebGL2 扩展　' + (webgl.extensions.join('、') || '无'))
      item.append(reason)
    }
    rows.append(item)
  }
  const report = receipt(results)
  const count = report.measured
  byId('progress').textContent = '已测 ' + count + ' / ' + ids.length
  mode.disabled = source.disabled = button('run').disabled = !!active
  button('json').disabled = button('markdown').disabled = !!active || !report.scenes.length
}

async function run(selected: Scene[]) {
  if (active) return
  active = new AbortController()
  const { signal } = active
  // An interrupted batch must never inherit results for unvisited scenes.
  for (const scene of selected) delete results[scene]
  output.hidden = true
  output.value = ''
  byId('copy-status').textContent = ''
  dialog.showModal()
  try {
    for (const scene of selected) {
      render(scene)
      results[scene] = await measure(scene, source.value as Source, mode.value as Mode, dialog, signal)
      if (signal.aborted) break
    }
  } finally {
    active = undefined
    dialog.close()
    render()
    if (signal.aborted) byId('progress').append('，已停止')
  }
}

function stop(message: string) {
  active?.abort(new Error(message))
}
button('stop').onclick = () => stop('已手动停止')
dialog.oncancel = (event) => {
  event.preventDefault()
  stop('已手动停止')
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop('检测期间切换到后台，请重测')
})
button('run').onclick = () => run(ids)

async function copy(format: 'json' | 'markdown') {
  const report = receipt(results)
  const text = format === 'json' ? JSON.stringify(report, null, 2) : markdown(report)
  output.value = text
  const status = byId('copy-status')
  try {
    if (!navigator.clipboard) throw Error('没有剪贴板权限')
    await navigator.clipboard.writeText(text)
    if (output.value !== text) return
    output.hidden = true
    status.textContent = '已复制 ' + (format === 'json' ? 'JSON' : 'Markdown') + ' 回执'
  } catch {
    if (output.value !== text) return
    // Plain HTTP over LAN may not expose the async Clipboard API.
    output.hidden = false
    output.focus()
    output.select()
    let copied = false
    try {
      copied = document.execCommand('copy')
    } catch {
      /* keep the selection */
    }
    status.textContent = copied ? '已复制回执' : '浏览器限制自动复制，请长按下方文本全选并复制。'
  }
}
button('json').onclick = () => copy('json')
button('markdown').onclick = () => copy('markdown')
render()
