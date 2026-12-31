import { X, Scan } from 'lucide'
import type { WidgetParameter } from '../plugins/types'
import { desk, widgetConfig, type HabitatView } from '../composer/habitat'
import { editHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import { btn, byId, icon, report } from '../studio/controls'
import { componentId, componentSnapshot } from '../world-query/components'
import { queryWorld } from '../world-query/query'
import { createReadAccess } from '../world-query/read-access'
import type { HabitatStage } from './stage'
import { assemblyTarget, editAssembly } from '../world-planner/assembly'
import { assemblyControls } from './assembly-controls'
import { assemblySchema } from '../composer/assembly'
import { createInteriorVisitApp } from './interior-visit-app'
import { isCustomerViewer } from '../composer/customer-delivery'

const fieldLabels: Record<string, string> = {
  widthMm: '宽度',
  heightMm: '高度',
  radiusMm: '圆角',
  pitchMm: '最大间距',
  angleDeg: '角度',
  tiltDeg: '叶片角度',
  progress: '当前进度',
  total: '步骤总数',
  sequence: '步骤',
  pieces: '构件数',
  eyeHeightMm: '眼高偏移',
  depthMm: '厚度',
  openingMm: '窗宽',
  count: '格栅数',
  material: '材质',
  id: '标识',
  xM: '横坐标 (m)',
  yM: '高度 (m)',
  zM: '纵坐标 (m)',
}
const materials: Record<string, string> = {
  oak: '橡木',
  metal: '金属',
  glass: '玻璃',
  plaster: '灰泥',
  concrete: '清水混凝土',
  water: '水面',
  stone: '石材',
}
const verbs: Record<string, string> = {
  assemble: '逐步建造',
  set_parameter: '调整参数',
  resize: '改宽',
  refinish: '换材质',
  respace: '调间距',
  round: '调圆角',
  tilt: '转动',
}
const label = (s: string) => (s === 'proxy' ? '位置代理' : (fieldLabels[s] ?? s))
const consumer = 'component-readout'
const tableReader = 'dimension-comparison'

export function atelierPanel(
  current: () => StudioSession,
  stage: () => HabitatStage | undefined,
  refresh: () => void,
) {
  const root = byId('atelier'),
    panel = byId('atelier-panel'),
    open = btn('atelier-open')
  const object = byId<HTMLSelectElement>('atelier-object'),
    part = byId<HTMLSelectElement>('atelier-part')
  const read = byId('atelier-read'),
    grant = btn('atelier-grant')
  const file = byId<HTMLInputElement>('atelier-file'),
    column = byId<HTMLSelectElement>('atelier-column'),
    allow = btn('atelier-allow-column'),
    comparison = byId('atelier-table-result')
  const controls = byId('atelier-controls')
  const lookup = btn('inspect-objects')
  const dock = root.querySelector<HTMLElement>('.atelier-bar')!
  const assembly = assemblyControls(current, refresh)
  const visitButton = document.createElement('button')
  visitButton.type = 'button'
  visitButton.className = 'interior-visit-button'
  visitButton.textContent = '进入室内'
  visitButton.hidden = true
  const visitMessage = document.createElement('span')
  visitMessage.className = 'interior-visit-message'
  visitMessage.setAttribute('role', 'status')
  dock.append(visitButton, visitMessage)
  const visitPause = document.createElement('button')
  visitPause.type = 'button'
  visitPause.className = 'interior-visit-extra'
  const visitSave = document.createElement('button')
  visitSave.type = 'button'
  visitSave.className = 'interior-visit-extra'
  visitSave.textContent = '保存视角'
  const visitReopen = document.createElement('button')
  visitReopen.type = 'button'
  visitReopen.className = 'interior-visit-extra'
  visitReopen.textContent = '打开已保存视角'
  dock.append(visitPause, visitSave, visitReopen)
  const customerVisit = isCustomerViewer()
  const exportButton = document.createElement('button')
  exportButton.type = 'button'
  exportButton.className = 'atelier-export-glb'
  exportButton.textContent = '导出 3D 模型（GLB）'
  exportButton.hidden = true
  let exportingAssembly = false
  controls.before(exportButton)
  const downloadModel = async () => {
    if (isCustomerViewer() || !active || exportingAssembly) return
    const model = syncAssembly()
    const widget = active.spec.widgets?.find((row) => row.id === model?.id)
    if (!model || !widget || widget.type !== 'assembly') return
    exportingAssembly = true
    exportButton.disabled = true
    try {
      const config = assemblySchema.parse(widgetConfig(widget, active.spec.widgets))
      const bytes = await (
        await import('../../plugins/widget-assembly/export')
      ).exportAssemblyGLB(config, { id: model.id, title: model.title })
      if (isCustomerViewer()) throw Error('客户查看版不能导出模型。')
      const href = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }))
      const link = document.createElement('a')
      link.href = href
      link.download = model.id + '.glb'
      link.click()
      setTimeout(() => URL.revokeObjectURL(href), 15000)
    } catch (error) {
      report(error)
    } finally {
      exportingAssembly = false
      exportButton.disabled = false
    }
  }
  exportButton.onclick = downloadModel
  const visitApp = createInteriorVisitApp({
    current(id) {
      const widget = active?.spec.widgets?.find((w) => w.id === id)
      const parsed =
        widget && active && assemblySchema.safeParse(widgetConfig(widget, active.spec.widgets))
      return parsed && parsed.success ? parsed.data : undefined
    },
    enter: (config, pose) => stage()?.enterInterior(config, pose) ?? false,
    exit: () => stage()?.exitInterior(),
    pose: () => stage()?.interiorPose(),
  })
  // The review app is loaded only when requested and shares the existing
  // renderer, assembly data and control boundary with the room visit.
  let reviewApp: ReturnType<typeof import('./assembly-review').mountAssemblyReview> | undefined
  let reviewTargetId: string | undefined
  let loadingReview = false
  const reviewLoader = document.createElement('button')
  reviewLoader.type = 'button'
  reviewLoader.textContent = '部件审阅'
  reviewLoader.className = 'assembly-review-launch'
  reviewLoader.hidden = true
  dock.append(reviewLoader)
  reviewLoader.onclick = async () => {
    if (loadingReview || customerVisit) return
    loadingReview = true
    reviewLoader.disabled = true
    const session = current()
    try {
      const [{ mountAssemblyReview }] = await Promise.all([
        import('./assembly-review'),
        import('./assembly-review.css'),
      ])
      if (session !== current() || !active) return
      reviewApp = mountAssemblyReview({
        dock,
        overlay: root,
        current,
        stage,
        selectedObject: () => reviewTargetId,
        canTakeControl: () => visitApp.phase !== 'active',
        controlChanged(taken) {
          visitButton.disabled = visitPause.disabled = visitReopen.disabled = taken
        },
      })
      reviewLoader.hidden = true
      reviewApp.sync()
      reviewApp.open()
    } catch (error) {
      report(error)
    } finally {
      loadingReview = false
      reviewLoader.disabled = false
    }
  }
  let visitTarget: string | undefined
  function hasViewpoint(id: string) {
    if (customerVisit) return visitApp.hasSaved
    try {
      return localStorage.getItem(visitStorageKey(id)) !== null
    } catch {
      return false
    }
  }
  function visitControls() {
    const phase = visitApp.phase
    visitButton.textContent = phase === 'closed' ? '进入室内' : '退出室内'
    visitPause.hidden = phase === 'closed'
    visitPause.textContent = phase === 'active' ? '暂停参观' : '恢复参观'
    visitSave.hidden = phase === 'closed'
    visitReopen.hidden = phase !== 'closed' || !visitTarget || !hasViewpoint(visitTarget)
  }
  function closeVisit() {
    visitApp.close()
    visitControls()
    visitMessage.textContent = ''
  }
  function visitAction(action: () => void, success: string) {
    try {
      action()
      visitControls()
      visitMessage.textContent = success
    } catch (error) {
      visitControls()
      visitMessage.textContent = error instanceof Error ? error.message : '无法完成室内操作。'
    }
  }
  function enterOrLeave() {
    if (!stage() || !active) return
    if (reviewApp?.phase === 'active') return
    if (visitApp.phase !== 'closed') {
      closeVisit()
      return
    }
    const model = syncAssembly()
    const widget = active.spec.widgets?.find((w) => w.id === model?.id)
    const parsed = widget && assemblySchema.safeParse(widgetConfig(widget, active.spec.widgets))
    if (!parsed || !parsed.success || !model) {
      visitMessage.textContent = '当前模型没有可进入的室内空间。'
      return
    }
    visitAction(() => {
      visitApp.open(model.id, parsed.data)
      visitButton.blur()
    }, '拖动环顾，使用 W A S D 移动。')
  }
  visitButton.onclick = enterOrLeave
  visitPause.onclick = () => {
    if (reviewApp?.phase === 'active') return
    if (visitApp.phase === 'active') visitAction(() => visitApp.pause(), '参观已暂停，操控已交还。')
    else
      visitAction(() => {
        visitApp.resume()
        visitPause.blur()
      }, '已恢复参观。')
  }
  const visitStorageKey = (objectId: string) => {
    if (!active?.spec.meta.id) throw Error('当前场景没有可保存的标识。')
    return (
      'forma.interior-visit.v1/' +
      encodeURIComponent(active.spec.meta.id) +
      '/' +
      encodeURIComponent(objectId)
    )
  }
  visitSave.onclick = () =>
    visitAction(
      () => {
        const record = visitApp.save()
        if (!customerVisit)
          localStorage.setItem(
            visitStorageKey(record.objectId),
            JSON.stringify({
              version: 1,
              worldId: active?.spec.meta.id,
              objectId: record.objectId,
              record,
            }),
          )
      },
      customerVisit ? '视角已保存在本次会话中。' : '视角已保存到此浏览器。',
    )
  visitReopen.onclick = () =>
    visitAction(() => {
      if (customerVisit) {
        visitApp.reopen()
        return
      }
      const model = syncAssembly()
      if (!model) throw Error('请选择需要恢复的物件。')
      const text = localStorage.getItem(visitStorageKey(model.id))
      if (!text) throw Error('当前场景和物件没有保存的视角。')
      if (text.length > 1_000_000) throw Error('室内记录无效。')
      let entry: unknown
      try {
        entry = JSON.parse(text)
      } catch {
        throw Error('室内记录无效。')
      }
      if (!entry || typeof entry !== 'object') throw Error('室内记录无效。')
      const saved = entry as {
        version?: unknown
        worldId?: unknown
        objectId?: unknown
        record?: unknown
      }
      if (
        saved.version !== 1 ||
        saved.worldId !== active?.spec.meta.id ||
        saved.objectId !== model.id ||
        !saved.record ||
        typeof saved.record !== 'object' ||
        (saved.record as { objectId?: unknown }).objectId !== model.id
      )
        throw Error('室内记录与场景或物件不匹配。')
      visitApp.reopen(saved.record)
    }, '记录已打开，选择恢复参观进入。')
  visitControls()
  const viewLabels = [...dock.querySelectorAll<HTMLButtonElement>('[data-atelier-view]')].map(
    (b) => b.textContent,
  )
  const directory = byId<HTMLDetailsElement>('atelier-directory')
  const search = byId<HTMLInputElement>('atelier-search')
  const results = byId('atelier-results')
  function find() {
    results.replaceChildren()
    if (!active || !directory.open) return
    const text = search.value.trim().replace(/[\x00-\x1f\x7f]/g, '')
    const found = queryWorld(graph, { text: text || undefined, limit: 32 })
    if (!found.length) {
      results.textContent = '未找到匹配物件'
      return
    }
    for (const row of found) {
      const parent = row.relations.find((r) => r.kind === 'partOf')?.targetId
      const choice = document.createElement('button')
      choice.type = 'button'
      choice.textContent = row.labels.zh + '　' + row.id
      choice.onclick = () => {
        directory.open = false
        object.value = parent ?? row.id
        draw()
        part.value = parent ? row.id.slice(parent.length + 2) : ''
        draw()
        panel.scrollTop = 0
      }
      results.append(choice)
    }
  }
  search.oninput = find
  directory.ontoggle = find
  let currentParameters: readonly WidgetParameter[] | undefined
  let setters: ((value: Record<string, unknown>) => void)[] = []
  const shots = root.querySelectorAll<HTMLButtonElement>('[data-atelier-view]')
  btn('atelier-close').append(icon(X, 18))
  open.prepend(icon(Scan, 17))
  let owner: StudioSession | undefined, active: HabitatView | undefined
  let graph: ReturnType<typeof componentSnapshot>
  const access = createReadAccess(() => graph)
  let target = '',
    fields: string[] = [],
    highlighted = '',
    pendingFile: File | undefined
  const selected = () => active?.spec.widgets?.find((w) => w.id === object.value)
  const fieldName = (key: string) => {
    const parameter = currentParameters?.find((p) => p.key === key)
    return parameter
      ? parameter.label +
          (parameter.kind === 'range' && parameter.unit ? ' (' + parameter.unit + ')' : '')
      : label(key)
  }
  let preset = 'desk'
  let focusedId = ''
  function mobileFraming() {
    if (!active || byId('scene').clientWidth >= 750 || panel.hidden) return
    const selectedObject = selected()
    if (!selectedObject || dock.hidden) return
    const [x, , z] = graph.entities.find((e) => e.id === selectedObject.id)!.position
    const canvas = byId('scene')
    const isAssembly = !!assemblyTarget(active.spec, selectedObject.id)
    const scale = isAssembly ? 1.76 : Math.min(2.92, canvas.clientHeight / 230)
    const visible = panel.getBoundingClientRect().top - canvas.getBoundingClientRect().top
    const shift =
      ((canvas.clientHeight - visible) * 0.5 * (3.18 * 1.074)) / (scale * canvas.clientWidth)
    stage()?.frameAt([x, desk.top + 0.31 - shift, z + 0.095], 0.12, isAssembly ? 0.27 : 0.19, scale)
  }
  function resetFile() {
    pendingFile = undefined
    access.revoke(tableReader)
    access.clearTable()
    column.replaceChildren()
    column.hidden = allow.hidden = true
    file.value = ''
    comparison.textContent = ''
  }
  function clear() {
    if (highlighted) stage()?.inspectParts(highlighted, false)
    highlighted = ''
    target = ''
    fields = []
    access.revoke(consumer)
    access.revoke(tableReader)
    read.textContent = ''
    read.dataset.status = 'unauthorized'
  }
  function show(opened: boolean) {
    if (opened) assembly.stop()
    panel.hidden = !opened
    open.setAttribute('aria-expanded', String(opened))
    if (opened) draw()
    else {
      clear()
      resetFile()
      search.value = ''
      results.replaceChildren()
      directory.open = false
      byId<HTMLDetailsElement>('atelier-sheet').open = false
      focusedId = ''
    }
  }
  function showColumn() {
    if (column.hidden) return
    const result = access.readColumn(tableReader, column.value)
    const permitted = result.status !== 'unauthorized' && result.status !== 'stale_target'
    allow.textContent = permitted ? '撤销本列授权' : '允许读取本列'
    comparison.dataset.status = result.status
    if (result.status !== 'ok') {
      comparison.textContent = {
        unauthorized: '未授权',
        stale_target: '表格已变更，请重新授权',
        missing_data: '没有数据行',
        invalid_input: '此列含空值或非数值',
      }[result.status]
      return
    }
    const { values } = result
    const dims = fields.includes('widthMm') ? access.read(consumer, target, ['widthMm']) : undefined
    const count =
      dims?.status === 'ok' ? values.filter((v) => v === dims.values.widthMm).length : undefined
    comparison.textContent =
      values.length +
      ' 行，范围 ' +
      Math.min(...values) +
      ' – ' +
      Math.max(...values) +
      ' mm' +
      (count === undefined ? '，授权窗宽后可匹配' : '，匹配当前宽度 ' + count + ' 行')
  }
  function showReading() {
    const result = access.read(consumer, target, fields)
    read.dataset.status = result.status
    grant.textContent = result.status === 'ok' ? '撤销读取' : '允许读取'
    grant.setAttribute('aria-pressed', String(result.status === 'ok'))
    read.textContent =
      result.status === 'ok'
        ? Object.entries(result.values)
            .map(
              ([k, v]) =>
                fieldName(k) +
                ' ' +
                (typeof v === 'boolean'
                  ? v
                    ? '是'
                    : '否'
                  : typeof v === 'number'
                    ? Number(v.toFixed(4))
                    : (materials[String(v)] ?? v)) +
                (k.endsWith('Mm') ? ' mm' : k.endsWith('Deg') ? '°' : ''),
            )
            .join('　')
        : result.status === 'unauthorized'
          ? '尚未向读数工具授权'
          : '物件或字段已变更，请重新确认'
    showColumn()
  }
  function draw() {
    const chosen = selected()
    if (!active || panel.hidden) return
    const rootId = object.value
    const previous = part.value
    const list = queryWorld(graph, { relation: { kind: 'partOf', targetId: rootId }, limit: 32 })
    part.replaceChildren(
      new Option('整个物件', ''),
      ...list.map((p) => new Option(p.labels.zh, p.id.slice(rootId.length + 2))),
    )
    part.disabled = !list.length
    if (previous && list.some((p) => p.id === rootId + '--' + previous)) part.value = previous
    const id = part.value ? componentId(rootId, part.value) : rootId
    if (target !== id) clear()
    target = id
    const row = queryWorld(graph, { id })[0]
    if (!row) return
    find()
    fields = Object.keys(row.state)
    if (!fields.length) fields = ['id']
    if (chosen) {
      highlighted = chosen.id
      stage()?.inspectParts(chosen.id, false, part.value || undefined)
    }
    byId('atelier-id').textContent =
      id + '　' + (row.capabilities.map((v) => verbs[v] ?? v).join(' / ') || '查看属性')
    const ext = chosen && plugins.widgets.get(chosen.type)
    const blueprint = chosen && assemblyTarget(active.spec, chosen.id)
    const params = blueprint?.parameters ?? ext?.parameters
    controls.hidden = !params?.length
    if (params !== currentParameters && JSON.stringify(params) !== JSON.stringify(currentParameters))
      buildControls(params)
    if (chosen && params?.length) {
      const config = widgetConfig(chosen, active.spec.widgets) as Record<string, unknown>
      for (const set of setters) set(blueprint?.values ?? config)
      if (ext?.summary) byId('atelier-id').textContent += '　' + ext.summary(config)
    }
    byId('atelier-scope').textContent =
      '仅读取' +
      row.labels.zh +
      '的' +
      fields.map(fieldName).join('、') +
      '。切换部件或关闭面板后失效。'
    byId<HTMLDetailsElement>('atelier-sheet').hidden = !fields.includes('widthMm')
    showReading()
    if (focusedId !== rootId) {
      mobileFraming()
      focusedId = rootId
    }
  }
  function edit(key: string, value: string | number | boolean) {
    if (!owner || owner !== current() || !selected() || panel.hidden) return
    try {
      const id = object.value
      if (active && assemblyTarget(active.spec, id) && typeof value === 'number')
        editAssembly(owner, id, { values: { [key]: value } })
      else
        editHabitat(owner, (draft) => {
          const w = draft.widgets?.find((o) => o.id === id)
          if (!w || !plugins.widgets.get(w.type)?.parameters?.some((p) => p.key === key))
            throw Error('参数已失效')
          const local = w.config ?? {}
          if (typeof local !== 'object' || Array.isArray(local) || key === w.shared?.field)
            throw Error('参数不可编辑')
          w.config = { ...local, [key]: value }
          widgetConfig(w, draft.widgets)
        })
      const focused = document.activeElement
      refresh()
      if (focused instanceof HTMLElement && panel.contains(focused))
        focused.focus({ preventScroll: true })
    } catch (e) {
      report(e)
      draw()
    }
  }
  function buildControls(params?: readonly WidgetParameter[]) {
    controls.replaceChildren()
    currentParameters = params
    const pair = document.createElement('div')
    pair.className = 'atelier-pair'
    setters = (params ?? []).map((p) => {
      const row = document.createElement('label')
      const id = 'atelier-' + p.key
      if (p.kind === 'choice') {
        const select = document.createElement('select')
        select.id = id
        select.setAttribute('aria-label', p.label)
        for (const [v, t] of Object.entries(p.options)) select.add(new Option(t, v))
        select.onchange = () => edit(p.key, select.value)
        pair.append(select)
        return (config) => {
          select.value = String(config[p.key])
        }
      }
      const input = document.createElement('input')
      input.id = id
      input.setAttribute('aria-label', p.label)
      if (p.kind === 'switch') {
        input.type = 'checkbox'
        input.onchange = () => edit(p.key, input.checked)
        row.append(input, p.label)
        pair.append(row)
        return (config) => {
          input.checked = Boolean(config[p.key])
        }
      }
      const live = document.createElement('output')
      live.htmlFor.add(id)
      input.type = 'range'
      input.min = String(p.min)
      input.max = String(p.max)
      input.step = String(p.step)
      const display = () => {
        live.textContent = input.value + ' ' + p.unit
        input.setAttribute('aria-valuetext', live.textContent)
      }
      input.oninput = display
      input.onchange = () => edit(p.key, input.valueAsNumber)
      row.append(p.label, live, input)
      controls.append(row)
      return (config) => {
        input.value = String(config[p.key])
        display()
      }
    })
    if (pair.childElementCount) controls.append(pair)
  }
  file.onchange = async () => {
    const selectedFile = file.files?.[0]
    resetFile()
    if (!selectedFile) return
    pendingFile = selectedFile
    try {
      if (selectedFile.size > 1048576) throw Error('尺寸表须小于 1 MiB')
      const text = await selectedFile.text()
      if (pendingFile !== selectedFile) return
      const headers = access.setTable(text)
      column.replaceChildren(...headers.map((h) => new Option(h, h)))
      column.hidden = allow.hidden = false
      showColumn()
    } catch (e) {
      if (pendingFile === selectedFile)
        comparison.textContent = e instanceof Error ? e.message : '无法读取尺寸表'
    }
  }
  column.onchange = () => {
    access.revoke(tableReader)
    showColumn()
  }
  allow.onclick = () => {
    if (comparison.dataset.status === 'unauthorized') access.grantColumn(tableReader, column.value)
    else access.revoke(tableReader)
    showColumn()
  }
  grant.onclick = () => {
    if (read.dataset.status === 'ok') access.revoke(consumer)
    else access.grant(consumer, target, fields)
    showReading()
  }
  object.onchange = () => {
    syncAssembly()
    draw()
  }
  part.onchange = draw
  function syncAssembly() {
    const first = active?.spec.widgets?.find((w) => plugins.widgets.get(w.type)?.assembly)
    const selectedModel =
      first &&
      active &&
      (assemblyTarget(active.spec, object.value) ?? assemblyTarget(active.spec, first.id))
    reviewTargetId = selectedModel?.type === 'assembly' ? selectedModel.id : undefined
    reviewLoader.hidden = customerVisit || !!reviewApp || !reviewTargetId
    reviewApp?.sync()
    assembly.sync(selectedModel)
    exportButton.hidden = customerVisit || !selectedModel || selectedModel.type !== 'assembly'
    exportButton.disabled = exportingAssembly
    const entry = active && selectedModel && active.spec.widgets?.find((w) => w.id === selectedModel.id)
    const def = entry && active && assemblySchema.safeParse(widgetConfig(entry, active.spec.widgets))
    visitTarget =
      def?.success &&
      def.data.design.enterable &&
      selectedModel?.progress === selectedModel?.steps.length
        ? selectedModel?.id
        : undefined
    visitButton.hidden = !visitTarget && visitApp.phase === 'closed'
    visitControls()
    if (!stage()?.visitingInterior() && visitApp.phase === 'active') closeVisit()
    shots.forEach((b, i) => {
      b.textContent = selectedModel ? ['围桌', '俯看', '细节', '夜景'][i] : viewLabels[i]
    })
    return selectedModel
  }
  function shot(name: string, initial = false) {
    const s = stage()
    if (!s || !active) return
    const leavingNight = preset === 'night' && name !== 'night'
    preset = name
    const narrow = byId('scene').clientWidth < 750
    const model = syncAssembly()
    const subject = graph.entities.find((e) => e.id === selected()?.id)
    const [x, , z] = subject?.position ?? [desk.x, desk.top, desk.z]
    const corner = name === 'corner',
      lounge = name === 'lounge'
    const close = corner || lounge
    const height = subject?.bounds?.[1] ?? 0
    const zoom = model
      ? corner
        ? 1.91
        : lounge
          ? Math.min(3.12, 2.3 / Math.max(0.1, height))
          : 1.44
      : corner
        ? 3.35
        : lounge
          ? 2.85
          : 1.48
    s.outdoor({
      ...(name === 'night' ? { minutes: 1218 } : initial || leavingNight ? { minutes: 565 } : {}),
      breeze: false,
      lightning: false,
      deskShadows: true,
    })
    s.frameAt(
      [
        close ? x : desk.x - 0.115,
        desk.top + (model && close && height ? height / 2 : model && !close ? 0.34 : close ? 0.3 : 0.4),
        (close ? z : desk.z) + 0.1,
      ],
      model ? (corner ? 0.5 : lounge ? -0.36 : 0.14) : corner ? -0.49 : lounge ? 0.17 : 0.13,
      model ? (corner ? 0.84 : lounge ? 0.18 : 0.27) : lounge ? 0.084 : corner ? 0.24 : 0.19,
      zoom * (narrow ? (model ? 1.08 : 0.87) : 1),
    )
    for (const b of shots) b.setAttribute('aria-pressed', String(b.dataset.atelierView === name))
  }
  function close() {
    if (!panel.hidden) show(false)
  }
  function dismiss() {
    close()
    if (dock.hidden) {
      lookup.focus()
      return
    }
    if (byId('scene').clientWidth < 750) shot(preset)
    open.focus({ preventScroll: true })
  }
  lookup.onclick = () => {
    if (owner) {
      show(true)
      object.focus()
    }
  }
  for (const b of shots)
    b.onclick = () => {
      if (byId('scene').clientWidth < 750) close()
      shot(b.dataset.atelierView!)
    }
  open.onclick = () => (panel.hidden ? show(true) : dismiss())
  btn('atelier-close').onclick = dismiss
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      dismiss()
    }
  })
  function render(view: HabitatView, visible: boolean, skin: string) {
    const widgets = (view.spec.widgets ?? []).filter((w) => plugins.widgets.get(w.type))
    const bench = widgets.some((w) => plugins.widgets.get(w.type)?.describe)
    const enabled = visible && !!stage() && !!(widgets.length || plugins.worlds.get(skin)?.inventory)
    root.hidden = !enabled
    lookup.hidden = !enabled
    dock.hidden = !bench
    byId('room').toggleAttribute('data-atelier', enabled && bench)
    if (!enabled || owner !== current()) {
      reviewApp?.reset()
      closeVisit()
      visitApp.clearSaved()
      visitControls()
      if (owner) show(false)
      owner = undefined
      active = undefined
      if (!enabled) {
        assembly.sync()
        return
      }
    }
    const first = !owner
    if (!bench && stage()?.outdoor()?.deskShadows) stage()?.outdoor({ deskShadows: false })
    owner = current()
    active = view
    const retained = first ? '' : object.value
    const fixtures = plugins.worlds.get(skin)?.inventory
      ? plugins.worlds.invoke(skin, (w) => w.inventory!(view), 'inventory')
      : []
    graph = componentSnapshot(view.spec, fixtures)
    object.replaceChildren(
      ...widgets.map((w) => new Option(w.title ?? w.id, w.id)),
      ...fixtures.map((f) => new Option(f.labels.zh, f.id)),
    )
    if ([...object.options].some((o) => o.value === retained)) object.value = retained
    if (first && bench) shot('desk', true)
    else syncAssembly()
    draw()
  }
  function pick(id: string, name: string) {
    if (!active || root.hidden || !graph.entities.some((e) => e.id === id + '--' + name)) return false
    object.value = id
    syncAssembly()
    show(true)
    part.value = name
    draw()
    return true
  }
  return { render, pick, close, pause: assembly.stop, enterOrLeave, downloadModel, shot }
}
