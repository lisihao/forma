import '@fontsource-variable/geist'
import { importGlb, type GlbAsset } from '../spatial/glb'
import { AssetSession, type AssetBinding, type AssetPreview } from '../spatial/asset-session'
import { mountAssetView } from '../spatial/asset-view'
import type { Change } from '../spatial/space-contract'
import type { SceneScript } from '../spatial/script'

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => el<HTMLButtonElement>(id)
const text = (id: string, value: string) => {
  el(id).textContent = value
}
const status = (message: string) => {
  text('status', message)
  text('feedback', /文件|预演|版本|新建|读取|不兼容|身份|价格/.test(message) ? message : '')
}
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))
const binding = (asset: GlbAsset): AssetBinding => ({
  digest: asset.digest,
  parts: asset.parts.map(({ key, proxy }) => ({ key, proxy })),
})
const byDigest = new Map<string, { asset: GlbAsset; name: string }>()
const fixture = new Map<number, GlbAsset>()
let session: AssetSession
let selected: { id: string; key: string } | undefined
let local: { asset: GlbAsset; name: string } | undefined
let fileOnly: { bytes: Uint8Array; name: string } | undefined
let isolatedScene = false
let mode:
  | { kind: 'ready' }
  | { kind: 'loading'; token: number }
  | { kind: 'preview'; preview: AssetPreview; asset: GlbAsset; name: string } = { kind: 'ready' }
let token = 0,
  sample = true
let stage: ReturnType<typeof mountAssetView> | undefined
const viewport = el('viewport')
const indexOf = (asset: GlbAsset, key: string) => asset.parts.findIndex((part) => part.key === key)
function script(asset: GlbAsset, priceFen: number, two: boolean): SceneScript {
  const width = two
    ? 4
    : Math.min(24, Math.max(4, ...asset.parts.map((p) => (Math.abs(p.proxy.x) * 2 + p.proxy.w) * 1.2)))
  const depth = two
    ? 3
    : Math.min(24, Math.max(3, ...asset.parts.map((p) => (Math.abs(p.proxy.z) * 2 + p.proxy.d) * 1.2)))
  const changes: Change[] = [
    { op: 'add', key: 'object', pose: { x: two ? 1.25 : width / 2, z: two ? 1.4 : depth / 2, yaw: 0 } },
    { op: 'basket', id: 'i1', include: true },
  ]
  if (two)
    changes.push(
      { op: 'add', key: 'object', pose: { x: 2.75, z: 1.4, yaw: 0 } },
      { op: 'basket', id: 'i2', include: true },
    )
  return {
    version: 1,
    definition: {
      space: '资产装配',
      room: { w: width, d: depth, obstacles: [], route: [], clearance: 0 },
      uncertainty: 0,
      budgetFen: 100000000000,
      catalogue: [
        {
          key: 'object',
          name: two ? '唱机组合' : '本地资产',
          priceFen,
          parts: asset.parts.map((p) => p.proxy),
        },
      ],
    },
    changes,
  }
}
function label(id: string) {
  const index = session.workspace.state.layout.objects.findIndex((o) => o.id === id)
  return sample ? (['甲', '乙'][index] ?? `第 ${index + 1} 件`) : `第 ${index + 1} 件`
}
function partName(key: string, asset: GlbAsset) {
  const part = asset.parts.find((p) => p.key === key)
  return (
    (
      {
        'speaker-left': '左音箱',
        'speaker-right': '右音箱',
        deck: '唱机底座',
        record: '唱片',
        tonearm: '唱臂',
        feet: '支脚',
      } as Record<string, string>
    )[key] ??
    part?.name ??
    '部件'
  )
}
function currentAsset() {
  const digest = mode.kind === 'preview' ? mode.preview.digest : session.bindings.object.digest
  const record = byDigest.get(digest)
  if (!record) throw Error('当前资源内容不可用')
  return record.asset
}
// Mark each instance on the geometry that carries it, including during a live drag.
const instanceLabels = new Map<string, HTMLElement>()
function syncLabels(ids: string[]) {
  const active = new Set(ids)
  for (const [key, node] of instanceLabels)
    if (!active.has(key)) {
      node.remove()
      instanceLabels.delete(key)
    }
  for (const id of active) {
    let node = instanceLabels.get(id)
    if (!node) {
      node = document.createElement('span')
      node.dataset.object = id
      instanceLabels.set(id, node)
      el('instances').append(node)
    }
    node.textContent = label(id)
  }
}
function positionTag() {
  if (!stage || !session) return
  const parts = currentAsset().parts,
    frame =
      parts.find((p) => p.proxy.role === 'platform') ?? parts.find((p) => p.proxy.role === 'frame')
  for (const [id, node] of instanceLabels) {
    const at =
      frame &&
      stage.projectPart(
        id,
        frame.key,
        frame.proxy.x,
        frame.proxy.y - frame.proxy.h / 2,
        frame.proxy.z + frame.proxy.d / 2,
      )
    const show =
      at &&
      at.visible &&
      at.x > 14 &&
      at.x < viewport.clientWidth - 14 &&
      at.y > 0 &&
      at.y < viewport.clientHeight - 44
    node.hidden = !show
    if (show) {
      node.style.left = at.x + 'px'
      node.style.top = at.y + 'px'
    }
  }
  if (!selected) {
    el('tag').hidden = true
    return
  }
  const asset = currentAsset(),
    part = asset.parts.find((p) => p.key === selected!.key)
  if (!part) {
    el('tag').hidden = true
    return
  }
  const at = stage.projectPart(
    selected.id,
    selected.key,
    part.proxy.x,
    part.proxy.y + part.proxy.h / 2,
    part.proxy.z,
  )
  if (!at?.visible) {
    el('tag').hidden = true
    return
  }
  const tag = el('tag')
  tag.hidden = false
  tag.style.left = `${at.x}px`
  tag.style.top = `${at.y}px`
  tag.textContent = `${label(selected.id)} · ${partName(selected.key, asset)}`
}
function refresh() {
  const previewing = mode.kind === 'preview'
  const busy = mode.kind !== 'ready'
  const asset = currentAsset()
  const w = mode.kind === 'preview' ? session.previewWorkspace(mode.preview) : session.workspace
  const source = byDigest.get(asset.digest)!
  syncLabels(w.state.layout.objects.length > 1 ? w.state.layout.objects.map((o) => o.id) : [])
  stage?.show(w.project(), { object: asset }, session.revision)
  text('assetName', sample ? '唱机组合' : '本地资产')
  text('priceCaption', sample ? '两台唱机 · 演示价格' : '一件资产 · 自填单价')
  text(
    'total',
    `¥${(w.project().totalFen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`,
  )
  text('version', previewing ? '预演中' : source.name)
  text('source', source.name)
  text(
    'sourceDesc',
    sample
      ? '版本 2 重排了节点与材质，稳定身份保持不变。'
      : isolatedScene
        ? '身份只属于此文件，此场景不支持版本更新。'
        : '本地文件仅在当前页面内使用。',
  )
  el('preview').hidden = !previewing
  for (const id of [
    'undo',
    'redo',
    'clearSlot',
    'transfer',
    'moveHost',
    'previewVersion',
    'updateFile',
    'newFile',
    'newFileOnly',
  ])
    button(id).disabled = busy
  button('undo').disabled ||= !session.canUndo
  button('redo').disabled ||= !session.canRedo
  button('previewVersion').disabled ||= !sample || asset.digest === fixture.get(2)?.digest
  button('updateFile').disabled ||= !local || isolatedScene
  button('newFile').disabled ||= !local
  el('amount').closest('label')!.hidden = !fileOnly && !local
  button('newFileOnly').hidden = !fileOnly
  button('newFileOnly').disabled ||= !fileOnly
  button('showImport').disabled = mode.kind === 'preview'
  el<HTMLInputElement>('file').disabled = mode.kind === 'preview'
  for (const id of ['clearSlot', 'transfer', 'moveHost']) button(id).hidden = !sample
  if (selected && w.state.layout.objects.some((o) => o.id === selected!.id)) {
    const index = indexOf(asset, selected.key),
      part = w.state.layout.parts.find((p) => p.id === selected!.id && p.index === index)
    text('selected', `${label(selected.id)} · ${partName(selected.key, asset)}`)
    text(
      'binding',
      part
        ? `属于${label(part.id)}，${part.host ? `由${label(part.host)}承托` : '放在地面'}。`
        : `属于${label(selected.id)}，位于原始位置。`,
    )
  } else {
    selected = undefined
    el('tag').hidden = true
    text('selected', '点击物件或部件')
    text('binding', '选择音箱可查看所属与承托关系。')
  }
  positionTag()
}
function apply(change: Change, success = '位置已更新。') {
  if (mode.kind !== 'ready') {
    status('请先采用或保留当前版本。')
    return
  }
  try {
    session.apply(change)
    refresh()
    status(success)
  } catch (e) {
    status(`未更改：${reason(e)}`)
    refresh()
  }
}
function extraSample(action: 'clear' | 'transfer' | 'move') {
  if (!sample) return
  const asset = currentAsset(),
    left = indexOf(asset, 'speaker-left'),
    w = session.workspace,
    a = w.state.layout.objects[0],
    b = w.state.layout.objects[1]
  if (left < 0 || !a || !b) return
  const proxy = asset.parts[left].proxy
  if (action === 'transfer') {
    const displaced = w.state.layout.parts.find((p) => p.id === b.id && p.index === left)
    if (!displaced || displaced.host === b.id) {
      status('请先移开乙的左音箱，空出位置。')
      return
    }
  }
  if (action === 'clear') selected = { id: b.id, key: 'speaker-left' }
  if (action === 'transfer') selected = { id: a.id, key: 'speaker-left' }
  if (action === 'clear')
    apply(
      {
        op: 'drop',
        id: b.id,
        index: left,
        x: b.pose.x,
        z: b.pose.z + 0.65,
        yaw: 0,
        flat: 'auto',
        host: null,
      },
      '已移开乙的左音箱，空出承托位置。',
    )
  if (action === 'transfer')
    apply(
      {
        op: 'drop',
        id: a.id,
        index: left,
        x: b.pose.x + proxy.x * Math.cos(b.pose.yaw) - proxy.z * Math.sin(b.pose.yaw),
        z: b.pose.z + proxy.x * Math.sin(b.pose.yaw) + proxy.z * Math.cos(b.pose.yaw),
        yaw: b.pose.yaw,
        flat: 'auto',
        host: b.id,
      },
      '甲的左音箱现在由乙承托，归属和价格保持不变。',
    )
  if (action === 'move')
    apply(
      { op: 'move', id: b.id, pose: { ...b.pose, x: b.pose.x + 0.25 } },
      '乙移动后，承托的音箱随之移动。',
    )
}
async function prepare(asset: GlbAsset, name: string) {
  if (mode.kind !== 'ready' || isolatedScene) return
  const t = ++token,
    owner = session
  mode = { kind: 'loading', token: t }
  refresh()
  status('正在核对部件身份与规格…')
  try {
    const preview = await owner.prepare('object', Promise.resolve(binding(asset)))
    if (session !== owner || mode.kind !== 'loading' || mode.token !== t) return
    byDigest.set(asset.digest, { asset, name })
    mode = { kind: 'preview', preview, asset, name }
    refresh()
    status('新版本仅供预演，选择采用或保留当前版本。')
  } catch (e) {
    if (session === owner && mode.kind === 'loading' && mode.token === t) {
      mode = { kind: 'ready' }
      refresh()
      status(`无法预演：${reason(e)}`)
    }
  }
}
function setupStage() {
  const cpu = new URLSearchParams(location.search).get('backend') === 'cpu'
  stage = mountAssetView(viewport, {
    backend: cpu ? 'cpu' : 'auto',
    insets: () =>
      innerWidth <= 1050
        ? { left: 12, right: 12, top: 80, bottom: 45 }
        : { left: 270, right: 355, top: 30, bottom: 80 },
    onRender: positionTag,
    onSelect: (id, key) => {
      if (mode.kind !== 'ready') return
      selected = { id, key }
      refresh()
    },
    onChange: (change) => apply(change),
    error: status,
  })
  text('backend', stage.backend === 'cpu' ? '软件渲染' : '图形加速')
}
async function start() {
  try {
    const responses = await Promise.all([
      fetch('./objects/forma-console-v1.glb'),
      fetch('./objects/forma-console-v2.glb'),
    ])
    if (responses.some((r) => !r.ok)) throw Error('示例资源无法读取')
    const [a, b] = await Promise.all(
      responses.map(async (r) => importGlb(new Uint8Array(await r.arrayBuffer()))),
    )
    fixture.set(1, a)
    fixture.set(2, b)
    byDigest.set(a.digest, { asset: a, name: '示例唱机 · 版本 1' })
    byDigest.set(b.digest, { asset: b, name: '示例唱机 · 版本 2' })
    session = new AssetSession(script(a, 129900, true), { object: binding(a) })
    setupStage()
    refresh()
    stage?.zoom(innerWidth > 1050 ? 0.55 : 0.63)
    status('拖动部件，或按步骤试试组合。')
  } catch (e) {
    status(`无法打开场景：${reason(e)}`)
  }
}
button('clearSlot').onclick = () => extraSample('clear')
button('transfer').onclick = () => extraSample('transfer')
button('moveHost').onclick = () => extraSample('move')
button('previewVersion').onclick = () => {
  const asset = fixture.get(2)
  if (asset) void prepare(asset, '示例唱机 · 版本 2')
}
button('accept').onclick = () => {
  if (mode.kind !== 'preview') return
  try {
    session.commit(mode.preview)
    mode = { kind: 'ready' }
    refresh()
    status('已采用新版本，可撤销或重做。')
  } catch (e) {
    mode = { kind: 'ready' }
    refresh()
    status(`未采用：${reason(e)}`)
  }
}
button('reject').onclick = () => {
  if (mode.kind !== 'preview') return
  token++
  mode = { kind: 'ready' }
  refresh()
  status('已保留原版本。')
}
for (const action of ['undo', 'redo'] as const)
  button(action).onclick = () => {
    if (mode.kind !== 'ready') return
    if (session[action]()) {
      refresh()
      status(action === 'undo' ? '已撤销。' : '已重做。')
    }
  }
button('top').onclick = () => {
  stage?.topDown(true)
  button('top').setAttribute('aria-pressed', 'true')
  button('orbit').setAttribute('aria-pressed', 'false')
}
button('orbit').onclick = () => {
  stage?.topDown(false)
  button('top').setAttribute('aria-pressed', 'false')
  button('orbit').setAttribute('aria-pressed', 'true')
}
button('reset').onclick = () => {
  stage?.resetCamera()
  stage?.zoom(innerWidth > 1050 ? 0.55 : 0.63)
  button('top').setAttribute('aria-pressed', 'false')
  button('orbit').setAttribute('aria-pressed', 'true')
}
button('minus').onclick = () => stage?.zoom(1.2)
button('plus').onclick = () => stage?.zoom(1 / 1.2)
button('showImport').onclick = () => {
  el('importTools').scrollIntoView({ block: 'center' })
  el<HTMLInputElement>('file').focus({ preventScroll: true })
}
el<HTMLInputElement>('file').onchange = async (event) => {
  const input = event.currentTarget as HTMLInputElement,
    file = input.files?.[0]
  if (!file || mode.kind === 'preview') return
  const t = ++token
  mode = { kind: 'loading', token: t }
  local = undefined
  fileOnly = undefined
  refresh()
  text('fileName', '正在读取本地文件…')
  let bytes: Uint8Array | undefined
  try {
    if (file.size > 16 * 1024 * 1024) throw Error('文件超过 16 MiB 上限')
    bytes = new Uint8Array(await file.arrayBuffer())
    const asset = await importGlb(bytes)
    if (mode.kind !== 'loading' || mode.token !== t) return
    local = { asset, name: file.name }
    text('fileName', `已读取 ${file.name} · ${asset.parts.length} 个部件`)
    status(
      isolatedScene
        ? '当前场景身份仅属于原文件，不支持版本更新；可另建场景。'
        : '可以预演更新，或用此文件新建场景。',
    )
  } catch (e) {
    if (mode.kind === 'loading' && mode.token === t) {
      text('fileName', '读取失败')
      if (bytes && reason(e).includes('missing or duplicate part identity')) {
        fileOnly = { bytes, name: file.name }
        status('文件缺少唯一稳定身份。可选择“仅此文件新建”；不能继承或更新现有场景。')
      } else status(`无法读取：${reason(e)}`)
    }
  }
  if (mode.kind === 'loading' && mode.token === t) {
    mode = { kind: 'ready' }
    refresh()
    input.value = ''
  }
}
function price() {
  const value = el<HTMLInputElement>('amount').valueAsNumber
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1000000000 ||
    Math.abs(value * 100 - Math.round(value * 100)) > 1e-6
  )
    throw Error('请输入有效的单价，最多两位小数。')
  return Math.round(value * 100)
}
function create(asset: GlbAsset, name: string, isolated: boolean, priceFen: number) {
  const next = new AssetSession(script(asset, priceFen, false), { object: binding(asset) })
  byDigest.set(asset.digest, { asset, name: `本地 · ${name}` })
  session = next
  sample = false
  isolatedScene = isolated
  selected = undefined
  refresh()
  stage?.resetCamera()
  status(
    isolated ? '已新建仅属于此文件的场景，不支持版本更新。' : '已用本地资产新建场景，单价由你填写。',
  )
}
button('newFileOnly').onclick = async () => {
  if (!fileOnly || mode.kind !== 'ready') return
  const chosen = fileOnly,
    owner = session
  let value: number
  try {
    value = price()
  } catch (e) {
    status(reason(e))
    return
  }
  const t = ++token
  mode = { kind: 'loading', token: t }
  refresh()
  status('正在验证该文件并创建隔离身份…')
  try {
    const asset = await importGlb(chosen.bytes, { identityMode: 'file-only' })
    if (mode.kind !== 'loading' || mode.token !== t || owner !== session || fileOnly !== chosen) return
    // Validate the new session before replacing the current scene or consuming the choice.
    new AssetSession(script(asset, value, false), { object: binding(asset) })
    mode = { kind: 'ready' }
    create(asset, chosen.name, true, value)
    fileOnly = undefined
    local = undefined
    refresh()
  } catch (e) {
    if (mode.kind === 'loading' && mode.token === t && owner === session) {
      mode = { kind: 'ready' }
      refresh()
      status(`无法新建：${reason(e)}`)
    }
  }
}
button('updateFile').onclick = () => {
  if (local) void prepare(local.asset, `本地 · ${local.name}`)
}
button('newFile').onclick = () => {
  if (!local || mode.kind !== 'ready') return
  try {
    create(local.asset, local.name, false, price())
  } catch (e) {
    status(`无法新建：${reason(e)}`)
  }
}
void start()

// Opt-in, read-only observations for browser identity checks.
if (new URLSearchParams(location.search).has('diagnostics'))
  Object.defineProperty(window, '__formaIdentityDiagnostics', {
    value: Object.freeze({
      snapshot: () => {
        if (!stage || !session) return undefined
        const asset = currentAsset(),
          w = session.workspace
        return structuredClone({
          revision: session.revision,
          displayedRevision: stage.revision,
          digest: session.bindings.object.digest,
          parts: asset.parts.map(({ key, name, proxy }) => ({ key, name, proxy })),
          state: w.state,
          totalFen: w.project().totalFen,
          selected,
        })
      },
      point: (id: string, key: string, x: number, y: number, z: number) =>
        stage?.projectPart(id, key, x, y, z),
      hit: (x: number, y: number) => {
        const hit = stage?.hit(x, y)
        return hit && { id: hit.id, partKey: hit.partKey, index: hit.index }
      },
    }),
  })
