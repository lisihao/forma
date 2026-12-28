import { restoreModels, separateModels } from '../assets-hub/uri'
import { btn, byId, message } from '../studio/controls'
import { measureOf, habitatSource, readHabitat, type HabitatView } from '../composer/habitat'
import { previewHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import type { FrameMetrics } from '../spatial/demand-view'
import { amountText } from './layout'

export function createInspector(
  owner: () => StudioSession,
  refresh: () => void,
  metrics: () => FrameMetrics | undefined,
) {
  const panel = byId('inspector'),
    editor = byId<HTMLTextAreaElement>('source')
  const changes = byId('changes')
  type Base = { session: StudioSession; revision: number; text: string }
  const drafts = new WeakMap<StudioSession, { base: Base; text: string }>()
  let base: Base | undefined,
    timer = 0
  function count() {
    byId('lines').textContent = editor.value.split('\n').length + ' 行'
  }
  function load() {
    const s = owner()
    drafts.delete(s)
    base = { session: s, revision: s.revision, text: habitatSource(readHabitat(s.current).spec, true) }
    editor.value = base.text
    changes.hidden = true
    count()
  }
  const show = (text: string) => {
    changes.hidden = false
    changes.textContent = text
  }
  editor.oninput = () => {
    count()
    changes.hidden = true
  }
  function render(v: HabitatView) {
    if (panel.hidden) return
    const s = owner(),
      preview = s.status === 'preview'
    if (base?.session !== s) {
      if (base && editor.value !== base.text) drafts.set(base.session, { base, text: editor.value })
      const saved = drafts.get(s)
      if (saved) {
        base = saved.base
        editor.value = saved.text
        drafts.delete(s)
        changes.hidden = true
        count()
      } else load()
    }
    if (base && base.revision !== s.revision) {
      if (editor.value !== base.text) show('当前数据已更改。请先复制修改，再还原到最新声明。')
      else load()
    }
    editor.readOnly = preview
    btn('preview').hidden = preview
    btn('adopt').hidden = !preview
    btn('revert').textContent = preview ? '取消' : '还原'
    if (preview) {
      const old = readHabitat(s.current)
      show(
        '预览中　' +
          measureOf(v.spec).budget +
          ' ' +
          amountText(old, old.facts.budget) +
          ' → ' +
          amountText(v, v.facts.budget) +
          '，' +
          measureOf(v.spec).surplus +
          ' ' +
          amountText(v, v.facts.surplus) +
          '，' +
          v.facts.pending +
          ' 项待办',
      )
    }
    update()
  }
  // Only an open inspector schedules a final DOM reading. Never submit a GPU frame to measure one.
  function update() {
    clearTimeout(timer)
    if (panel.hidden) return
    const m = metrics()
    if (!m) return
    byId('renderer').textContent = m.renderer
    const isp = btn('isp')
    isp.textContent = 'ISP  ' + m.camera
    isp.disabled = btn('camera').disabled || m.viewport === '0 × 0'
    isp.setAttribute('aria-pressed', String(m.camera !== 'clean'))
    const state = {
      off: '已关闭',
      unavailable: '不可用',
      metering: '测光中',
      adapting: '调节中',
      locked: '已锁定',
    }[m.ae.state]
    byId('ae').textContent =
      'AE ' +
      state +
      (m.ae.state === 'off' || m.ae.state === 'unavailable'
        ? ''
        : '  ' + (m.ae.ev >= 0 ? '+' : '') + m.ae.ev.toFixed(2) + ' EV')
    byId('ae').title =
      m.ae.error ??
      '最近一帧实际绘制 ' +
        m.totalCalls +
        ' 次，含溢光预采样 ' +
        m.scatterDraws +
        ' 次、测光 ' +
        m.meterDraws +
        ' 次和阴影 ' +
        m.shadowDraws +
        ' 次'
    byId('calls').textContent = String(m.sceneCalls)
    byId('primitive-label').textContent = m.sceneLines === undefined ? 'Triangles' : 'Lines'
    byId('triangles').textContent = (m.sceneLines ?? m.sceneTriangles).toLocaleString('en-US')
    byId('shadows').textContent = String(m.shadowUpdates)
    byId('idle').textContent = m.idleRedraws === null || m.queued ? '测量中' : String(m.idleRedraws)
    byId('viewport').textContent = m.dpr + ' / ' + window.innerWidth + ' × ' + window.innerHeight
    byId('pixels').textContent = m.viewport === '0 × 0' ? '表格视图' : m.pixels
    if (!m.queued && m.idleRedraws !== 0) timer = window.setTimeout(update, 1010)
  }
  function toggle() {
    panel.hidden = !panel.hidden
    btn('inspect').setAttribute('aria-expanded', String(!panel.hidden))
    if (panel.hidden) {
      clearTimeout(timer)
      if (owner().approval) owner().cancel()
      btn('inspect').focus()
    }
    refresh()
  }
  btn('hide').onclick = btn('inspect').onclick = toggle
  btn('preview').onclick = () => {
    const s = owner()
    try {
      if (base?.session !== s || base.revision !== s.revision)
        throw Error('当前数据已更新，请还原到最新声明后再改。')
      const next: unknown = JSON.parse(editor.value)
      restoreModels(next, separateModels(readHabitat(s.current).spec, true))
      previewHabitat(s, s.begin(), next)
      refresh()
    } catch (e) {
      show(message(e))
    }
  }
  btn('revert').onclick = () => {
    const s = owner()
    if (s.approval) {
      s.cancel()
      changes.hidden = true
    } else load()
    refresh()
  }
  btn('adopt').onclick = () => {
    const s = owner()
    if (!s.approval) return
    s.adopt(s.approval)
    load()
    refresh()
  }
  return { render, update, open: () => !panel.hidden }
}
