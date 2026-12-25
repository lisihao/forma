import {
  ArrowLeftRight,
  Box,
  Braces,
  Columns2,
  Download,
  Focus,
  Redo2,
  Table2,
  Undo2,
  Volume2,
  VolumeX,
  X,
  ScrollText,
  CloudRain,
  Sun,
  ChevronsUpDown,
} from 'lucide'
import personal from '../../examples/habitat/personal-study.json'
import studio from '../../examples/habitat/studio-ops.json'
import { btn, button, byId, el, feedback, icon, message, report } from '../studio/controls'
import {
  editHabitat,
  changeTask,
  FutureBranchController,
  includeEntry,
  openHabitat,
  saveHabitat,
} from '../composer/habitat-session'
import { readHabitat, type HabitatView } from '../composer/habitat'
import { worldSkins } from '../composer/world-skins'
import { packageHabitatWithResources } from '../composer/portable'
import { habitatRecordings, readWorldResource } from '../composer/world-resources'
import { createHabitatAudio } from '../spatial/habitat-audio'
import { defaultCamera } from '../spatial/camera-profile'
import { money } from './layout'
import { mountHabitat, type HabitatStage } from './stage'
import { createTable } from './table'
import { createInspector } from './inspector'
import { createLawDialog } from './law'

const embedded = document.getElementById('portable')
function embeddedTemplate() {
  // Capture the trusted player before it acquires any user text or transient controls.
  const root = document.documentElement.cloneNode(true) as HTMLElement
  for (const id of ['portable', 'forma-world-resources'])
    root.querySelector('#' + id)!.textContent = 'null'
  root.querySelector('#close')!.replaceChildren()
  return '<!doctype html>\n' + root.outerHTML
}
const offline = embedded ? embeddedTemplate() : undefined
const initial = openHabitat(embedded ? JSON.parse(embedded.textContent ?? 'null') : personal)
const slot = readHabitat(initial.session.current).spec.meta.id === studio.meta.id ? 1 : 0
const examples = [personal, studio]
const worlds = examples.map((v, i) => {
  const opened = i === slot ? initial : openHabitat(v)
  return { ...opened, defaultSkin: readHabitat(opened.session.current).spec.meta.skin }
})
let domain = slot
let future: { fork: FutureBranchController; index: number } | undefined
const world = () => worlds[domain]
const current = () => (future ? future.fork.branches[future.index].session : world().session)
const skinInView = () =>
  view.spec.meta.skin !== world().defaultSkin ? view.spec.meta.skin : world().skin
const audio = createHabitatAudio({
  async recordings() {
    const [rain, birds, wind] = await Promise.all([
      readWorldResource(habitatRecordings.rain),
      readWorldResource(habitatRecordings.birds),
      readWorldResource(habitatRecordings.wind),
    ])
    return { rain, birds, wind }
  },
})
let stage: HabitatStage | undefined,
  mode: 'space' | 'table' = 'space',
  sound = false
let view: HabitatView, integrity: number | undefined
const canvas = byId<HTMLCanvasElement>('scene')
const table = createTable(current, refresh)
const inspector = createInspector(current, refresh, () => stage?.metrics())
const law = createLawDialog(refresh)

function on(id: string, run: () => unknown) {
  btn(id).onclick = () => {
    hover()
    try {
      const result = run()
      if (result instanceof Promise) result.catch(report)
    } catch (e) {
      report(e)
    }
  }
}
function audioScene() {
  const { rain, birds, wind } = view.environment,
    skin = skinInView()
  audio.set({ enabled: sound, skin, rain, birds, wind: wind || worldSkins[skin].air })
  btn('audio').setAttribute('aria-pressed', String(sound))
  btn('audio').replaceChildren(icon(sound ? Volume2 : VolumeX))
  btn('audio').title = sound ? '关闭空间音频' : '开启空间音频'
}
let audioIntent = 0
async function toggleAudio() {
  const intent = ++audioIntent
  sound = !sound
  audioScene()
  if (sound) {
    try {
      await audio.unlock()
    } catch (e) {
      if (intent !== audioIntent) return
      sound = false
      audioScene()
      throw e
    }
  }
}
function renderFutures() {
  byId('normal').hidden = !!future
  byId('futures').hidden = !future
  if (!future) return
  const choices = byId('choices')
  const buttons = future.fork.inspect().map((f, i) => {
    const b = button('', () => {
      if (!future) return
      future.index = i
      refresh()
      byId('choices').querySelectorAll('button')[i]?.focus()
    })
    b.setAttribute('aria-pressed', String(future?.index === i))
    b.append(
      el('strong', f.title),
      el('span', '结余 ' + money(f.surplus) + '　' + (f.over ? '超支 ' + money(f.over) : '预算内')),
      el(
        'span',
        (f.weather ? '晴天' : '雨天') + '，柿子 ' + f.fruitCount + ' 颗，待办 ' + f.pending + ' 项',
      ),
    )
    return b
  })
  choices.replaceChildren(...buttons)
}
function renderView() {
  hover()
  const space = mode === 'space'
  btn('table').setAttribute('aria-pressed', String(!space))
  btn('space').setAttribute('aria-pressed', String(space))
  byId('ledger').hidden = space
  byId('room').hidden = !space
  btn('toggle-view').hidden = !space
  if (space) stage?.show(view, skinInView())
  else table(view)
}
function refresh() {
  const session = current(),
    ready = session.status === 'idle'
  const previous = view
  view = readHabitat(session.shown)
  const { spec, guide, line, facts, environment } = view
  // Only an explicit change of the declaration's default replaces a live skin choice.
  if (ready && spec.meta.skin !== world().defaultSkin) {
    world().defaultSkin = spec.meta.skin
    world().skin = spec.meta.skin
  }
  const skin = skinInView()
  const name = worldSkins[skin].title
  const camera = spec.meta.camera ?? defaultCamera
  const available = !stage || stage.opticsAvailable
  btn('camera').disabled = !ready || !available
  btn('camera').textContent =
    camera === 'clean' || !available ? '标准 3D' : camera === 'cinema' ? '电影镜头' : '实拍镜头'
  btn('camera').title = available
    ? camera === 'clean'
      ? '切换到实拍镜头'
      : '切换到标准 3D'
    : '当前设备不支持浮点镜头，使用标准 3D'
  btn('camera').setAttribute('aria-pressed', String(available && camera !== 'clean'))
  btn('domain').querySelector('span')!.textContent = spec.meta.title
  btn('domain').title = '切换到' + readHabitat(worlds[1 - domain].session.current).spec.meta.title
  btn('undo').disabled = !ready || !session.canUndo
  btn('redo').disabled = !ready || !session.canRedo
  for (const id of ['domain', 'law', 'compare', 'export']) btn(id).disabled = !ready || !!future
  btn('inspect').disabled = !!future
  for (const id of ['skin', 'table', 'space', 'enter', 'toggle-view']) btn(id).disabled = !ready
  byId('ledger').inert = !ready
  btn('skin').title =
    '换世到' + worldSkins[skin === 'jiangnan-study' ? 'modern-studio' : 'jiangnan-study'].title
  btn('skin').replaceChildren(
    icon(environment.weather ? Sun : CloudRain, 17),
    el('span', name),
    icon(ArrowLeftRight, 15),
  )
  btn('speak').textContent = guide.name
  btn('speak').title = guide.role ?? guide.name
  byId('line').textContent = line
  const balance = el(
    'span',
    facts.over ? '超支 ' + money(facts.over) : '预算可用 ' + money(facts.budget - facts.spent),
    facts.over ? 'negative' : '',
  )
  byId('numbers').replaceChildren(
    el('span', '支出 ' + money(facts.spent)),
    balance,
    el('span', '结余 ' + money(facts.surplus)),
    el('span', '待办 ' + facts.pending),
  )
  audioScene()
  renderFutures()
  renderView()
  inspector.render(view)
  if (previous && line !== previous.line && mode === 'space') stage?.speak()
}
function showMode(next: typeof mode) {
  mode = next
  renderView()
  if (mode === 'space') canvas.focus({ preventScroll: true })
}
function switchDomain() {
  if (future || current().status !== 'idle') return
  domain = 1 - domain
  stage?.home()
  integrity = undefined
  byId('integrity').textContent = ''
  refresh()
}
function changeSkin() {
  const session = current()
  const before = JSON.stringify(session.workspaceSnapshot())
  const app = JSON.stringify(session.save())
  const old = world().skin
  world().skin = old === 'jiangnan-study' ? 'modern-studio' : 'jiangnan-study'
  refresh()
  if (
    before !== JSON.stringify(session.workspaceSnapshot()) ||
    app !== JSON.stringify(session.save())
  ) {
    world().skin = old
    refresh()
    throw Error('换世时数据发生变化')
  }
  integrity = new TextEncoder().encode(before).length
  byId('integrity').textContent =
    '上次换世核对 ' + integrity.toLocaleString() + ' 字节的工作区快照，差异 0 字节。'
}
async function exportApp() {
  const s = current(),
    rev = s.revision,
    skin = world().skin,
    snapshot = saveHabitat(s, skin)
  const name = view.spec.meta.title.replace(/[\\/:*?"<>|]/g, '_')
  const target = btn('export')
  if (target.hasAttribute('aria-busy')) return
  target.setAttribute('aria-busy', 'true')
  try {
    let template = offline
    if (template === undefined) {
      const r = await fetch('./forma-habitat-runtime.html', { redirect: 'error' })
      if (!r.ok) throw Error('无法读取离线播放器')
      template = await r.text()
    }
    const html = await packageHabitatWithResources(snapshot, template)
    if (current() !== s || s.revision !== rev || skin !== world().skin || s.status !== 'idle')
      throw Error('数据已更改，请重新导出')
    const a = el('a'),
      blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    a.href = URL.createObjectURL(blob)
    a.download = name + '.html'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1500)
    feedback('已打包离线 HTML，共 ' + blob.size.toLocaleString() + ' 字节')
  } finally {
    target.removeAttribute('aria-busy')
  }
}
let hintTimer: ReturnType<typeof setTimeout> | undefined
function hover(key?: string, mode?: 'focus' | 'peek') {
  if (hintTimer !== undefined) clearTimeout(hintTimer)
  hintTimer = undefined
  const tip = byId('hint')
  const id = key?.split('/')[1]
  const entry = view.ledger.find((t) => 'entry/' + t.id === key)
  const task = key?.startsWith('task/') ? view.tasks.find((t) => t.id === id) : undefined
  tip.classList.toggle('touch-focus', !!mode)
  if (mode) {
    const title = entry?.name ?? task?.name ?? (key === 'budget' ? '预算' : '')
    const detail = entry
      ? money(entry.amount) + ' · ' + (entry.included ? '已计入支出' : '未计入支出')
      : task
        ? (task.tags.length ? task.tags.join('、') : '无标签') +
          ' · 紧急度 ' +
          task.urgency +
          ' · ' +
          (task.done ? '已归架' : '在桌上')
        : key === 'budget'
          ? money(view.facts.budget)
          : ''
    tip.hidden = !title
    tip.replaceChildren(el('strong', title), el('span', detail))
    if (mode === 'peek') tip.append(el('span', '滑动查看，松手不修改'))
    else if (title) hintTimer = setTimeout(() => hover(), 3200)
    return
  }
  const text = entry
    ? entry.name + ' ' + money(entry.amount) + (entry.included ? '，点击移出' : '，点击计入')
    : task
      ? task.name + (task.done ? '，点击放回桌上' : '，点击归架')
      : key === 'player'
        ? btn('audio').title
        : key === 'host'
          ? view.guide.name
          : key === 'budget'
            ? '预算 ' + money(view.facts.budget)
            : ''
  tip.hidden = !text
  tip.textContent = text
}

function drop(key: string, point?: boolean | [number, number]) {
  hover()
  if (key === 'player') {
    void toggleAudio().catch(report)
    return
  }
  if (key === 'host') return
  const [type, id] = key.split('/')
  if (type === 'entry' && typeof point === 'boolean') includeEntry(current(), id, point)
  else if (type === 'task' && point !== undefined) changeTask(current(), id, point)
  else return
  audio.impact(type === 'entry' ? -0.48 : 0.48)
  refresh()
}
function bind() {
  const symbols = {
    undo: Undo2,
    redo: Redo2,
    space: Box,
    table: Table2,
    inspect: Braces,
    hide: X,
    export: Download,
    law: ScrollText,
    compare: Columns2,
    home: Focus,
    'toggle-view': Table2,
    enter: Box,
  }
  for (const [id, symbol] of Object.entries(symbols)) btn(id).prepend(icon(symbol))
  btn('domain').append(icon(ChevronsUpDown, 15))
  on('domain', switchDomain)
  on('example', switchDomain)
  on('undo', () => {
    current().undo()
    refresh()
  })
  on('redo', () => {
    current().redo()
    refresh()
  })
  for (const id of ['space', 'enter']) on(id, () => showMode('space'))
  for (const id of ['table', 'toggle-view']) on(id, () => showMode('table'))
  on('home', () => stage?.home())
  on('skin', changeSkin)
  on('isp', () => btn('camera').click())
  on('camera', () => {
    editHabitat(current(), (d) => {
      d.meta.camera = d.meta.camera === 'clean' ? 'handheld-real' : 'clean'
    })
    refresh()
  })
  on('audio', toggleAudio)
  on('speak', () => stage?.speak())
  on('law', () => {
    if (inspector.open()) btn('hide').click()
    law.open(current())
  })
  on('compare', () => {
    if (inspector.open()) btn('hide').click()
    const fork = new FutureBranchController(current())
    const same = fork.inspect().findIndex((f) => f.spent === view.facts.spent)
    future = { fork, index: Math.max(0, same) }
    mode = 'space'
    refresh()
  })
  on('back', () => {
    future?.fork.close()
    future = undefined
    refresh()
  })
  on('live', () => {
    if (future) {
      future.fork.commit(future.index)
      future = undefined
      refresh()
    }
  })
  on('export', exportApp)
  document.addEventListener('keydown', (e) => {
    if (byId<HTMLDialogElement>('sheet').open) return
    if (e.key === 'Escape' && inspector.open()) btn('hide').click()
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      btn(e.shiftKey ? 'redo' : 'undo').click()
    }
  })
}
async function start() {
  bind()
  refresh()
  stage = await mountHabitat(canvas, {
    frame: () => {
      byId('loading').hidden = true
      inspector.update()
    },
    error: report,
    orient: audio.orient,
    hover,
    drop,
    canEdit: () => current().status === 'idle',
  })
  stage.show(view, world().skin)
  refresh()
  if (new URLSearchParams(location.search).has('diagnostics')) {
    Object.defineProperty(window, '__habitat', {
      get: () => {
        const s = current(),
          live = readHabitat(s.current)
        return {
          mode,
          domain,
          integrity,
          status: s.status,
          revision: s.revision,
          shown: view.spec,
          spec: live.spec,
          facts: live.facts,
          line: live.line,
          links: live.links,
          environment: live.environment,
          audio: audio.diagnostics(),
          ...law.diagnostics(),
          stage: stage?.diagnostics(),
          futures: future?.fork.inspect(),
          workspace: s.workspaceSnapshot(),
          archive: s.save(),
          reality: world().session.save(),
        }
      },
    })
  }
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      stage?.dispose()
      audio.dispose()
    }
  })
}
start().catch((e) => {
  byId('loading').textContent = '无法打开三维房间。请检查 WebGL 2 或切换到表格。' + message(e)
  report(e)
})
