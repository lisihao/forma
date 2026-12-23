import sample from '../../examples/workcell.json'
import stations from '../../examples/pair/stations.json'
import board from '../../examples/board/cards.json'
import { mountScript, openScript, fetchAsset, pixelsOf, sampleLens, type Change } from '../spatial'
import type { Mode } from '../spatial/interior'
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const editor = get<HTMLTextAreaElement>('script'),
  status = get('result'),
  host = get('scene')
type App = Awaited<ReturnType<typeof mountScript>>
let sequence = 0,
  app: App | undefined
let mode: Mode = 'room'
const example = JSON.stringify(sample, null, 2)
const error = (e: unknown) => {
  status.textContent = e instanceof Error ? e.message : String(e)
  status.className = 'bad'
}
function refresh() {
  if (!app) return
  const { state, view, stats, revision, canUndo, canRedo } = app.inspect()
  get<HTMLButtonElement>('undo').disabled = !canUndo
  get<HTMLButtonElement>('redo').disabled = !canRedo
  get<HTMLButtonElement>('restore').disabled =
    !view.focus || !state.layout.parts.some((p) => p.id === view.focus?.id)
  get<HTMLButtonElement>('fit').disabled = !view.focus
  get('meter').replaceChildren()
  for (const t of state.tools) {
    const span = document.createElement('span'),
      b = document.createElement('b')
    span.textContent = t.def.title
    b.textContent =
      t.def.action === 'remember'
        ? t.memory.length + ' 个布局'
        : t.reading === undefined
          ? '未触发'
          : Number(t.reading.toFixed(4)) + ' ' + t.def.unit
    span.append(b)
    if (t.previous !== undefined && t.previous !== t.reading) {
      const small = document.createElement('small')
      small.textContent = '上次 ' + Number(t.previous.toFixed(4))
      span.append(small)
    }
    if (t.def.capture === 'placement') {
      const back = document.createElement('button')
      back.textContent = '恢复上次摆位'
      back.onclick = () => action({ op: 'restore', tool: t.id, at: 'different' })
      span.append(back)
    } else if (t.def.action === 'remember')
      t.memory.forEach((entry, at) => {
        const pick = document.createElement('button')
        pick.textContent =
          '恢复 ' +
          (entry.metric === undefined ? at + 1 : Number(entry.metric.toFixed(3)) + ' ' + t.def.unit)
        pick.onclick = () => action({ op: 'restore', tool: t.id, at })
        span.append(pick)
      })
    get('meter').append(span)
  }
  get('chip').textContent = [
    view.focus?.item.name,
    view.clear ? '布局可行' : '存在冲突',
    stats.backend === 'gpu' ? 'GPU' : 'CPU',
    revision + ' 次编辑',
  ]
    .filter(Boolean)
    .join(' · ')
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-mode]'))
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode))
  const selected = view.focus?.object,
    fields = get('fields')
  if (!selected) {
    fields.replaceChildren()
    delete fields.dataset.signature
    return
  }
  const key = JSON.stringify([selected.id, selected.fields])
  if (fields.dataset.signature === key) return
  fields.dataset.signature = key
  fields.replaceChildren()
  for (const [name, value] of Object.entries(selected.fields)) {
    const label = document.createElement('label'),
      input = document.createElement('input'),
      save = document.createElement('button')
    input.type = 'number'
    input.step = 'any'
    input.value = String(value)
    label.textContent = name
    label.append(input)
    save.textContent = '写入读数'
    save.onclick = () => action({ op: 'set', id: selected.id, fields: { [name]: input.valueAsNumber } })
    fields.append(label, save)
  }
}
function action(c: Change) {
  try {
    app?.patch(c)
    refresh()
    status.textContent = '已更新，原始声明保持不变。'
    status.className = ''
  } catch (e) {
    error(e)
  }
}
const photo = fetchAsset('/home/sunroom.png')
  .then((r) => r.blob())
  .then(pixelsOf)
async function run() {
  const epoch = ++sequence
  const layer = document.createElement('div')
  try {
    if (new TextEncoder().encode(editor.value).length > 2097152) throw Error('声明不能超过 2 MiB')
    const value = JSON.parse(editor.value)
    const test = openScript(value)
    if (!test.state.layout.objects.length) throw Error('添加至少一个物件再预览')
    const pixels = await photo
    if (epoch !== sequence) return
    layer.style.visibility = 'hidden'
    host.append(layer)
    const current = await mountScript(layer, value, {
      mode,
      photo: { pixels, lens: sampleLens },
      error: (e) => error(e),
      onChange: refresh,
    })
    if (epoch !== sequence) {
      current.dispose()
      layer.remove()
      return
    }
    app?.dispose()
    app = current
    host.replaceChildren(layer)
    layer.style.visibility = ''
    get('fields').replaceChildren()
    delete get('fields').dataset.signature
    refresh()
    status.className = ''
    status.textContent =
      test.state.layout.objects.length +
      ' 个物件 · ' +
      test.state.tools.length +
      ' 个工具 · 本地运行，无模型调用。'
  } catch (e) {
    layer.remove()
    if (epoch === sequence) error(e)
  }
}
function count() {
  get('size').textContent = new TextEncoder().encode(editor.value).length.toLocaleString('zh-CN') + ' B'
}
editor.oninput = count
get('example').onclick = () => {
  editor.value = example
  mode = 'room'
  count()
  void run()
}
get('board').onclick = () => {
  editor.value = JSON.stringify(board, null, 2)
  count()
  mode = 'plan'
  void run()
}
get('pair').onclick = () => {
  editor.value = JSON.stringify(stations, null, 2)
  count()
  mode = 'plan'
  void run()
}
get('run').onclick = () => void run()
const input = get<HTMLInputElement>('input')
get('open').onclick = () => input.click()
input.onchange = async () => {
  const file = input.files?.[0]
  if (!file) return
  if (file.size > 2097152) return error(Error('声明不能超过 2 MiB'))
  editor.value = await file.text()
  count()
  await run()
}
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-mode]'))
  b.onclick = () => {
    mode = b.dataset.mode as Mode
    app?.switchView(mode)
    refresh()
  }
get('undo').onclick = () => {
  app?.undo()
  refresh()
}
get('redo').onclick = () => {
  app?.redo()
  refresh()
}
get('restore').onclick = () => {
  const id = app?.inspect().view.focus?.id
  if (id) action({ op: 'return', id })
}
get('fit').onclick = () => {
  const id = app?.inspect().view.focus?.id
  if (id) action({ op: 'place', ids: [id], extra: 0 })
}
get('save').onclick = () => {
  if (!app) return
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(
    new Blob([JSON.stringify(app.save(), null, 2)], { type: 'application/json' }),
  )
  anchor.download = 'forma-state.json'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1200)
}
editor.value = example
count()
void run()
