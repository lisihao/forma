import { btn, button, byId, close, el, message, sheet } from '../studio/controls'
import { parseHabitat, readHabitat, type HabitatSpec } from '../composer/habitat'
import { previewHabitat } from '../composer/habitat-session'
import {
  readTableHeaders,
  type TableInference,
  type TableInferenceOptions,
} from '../composer/table-inference'
import { findImporter, inferImport, prepareImport } from '../plugins/import'
import { plugins } from '../plugins/catalog'
import type { Mount } from '../plugins/registry'
import type { ImportInput, ImportReview } from '../plugins/types'
import type { StudioSession } from '../composer/studio'

const limit = 200_000
const bytes = (text: string) => new TextEncoder().encode(text).byteLength
const editable = (target: EventTarget | null) =>
  target instanceof Element &&
  !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog')

/** A local review does not open a Studio turn until the final adoption. */
export function installShapeDialog(
  owner: () => StudioSession,
  committed: (session: StudioSession, reviewedSkin?: string) => void,
  fork: () => boolean,
) {
  const modal = byId<HTMLDialogElement>('sheet')
  let generation = 0
  function open(initial = '') {
    if (modal.open || btn('shape').disabled) return
    const session = owner(),
      revision = session.revision,
      token = ++generation
    const data = el('textarea'),
      file = el('input'),
      error = el('p', undefined, 'shape-error')
    const mapping = el('div', undefined, 'shape-mapping'),
      preview = el('section', undefined, 'shape-preview')
    const fields = el('details', undefined, 'shape-fields'),
      fieldSummary = el('summary', '调整字段')
    fields.hidden = true
    fields.open = matchMedia('(min-width: 701px)').matches
    fields.append(fieldSummary, mapping)
    const threshold = el('input'),
      unit = el('input')
    const selects = new Map<
      keyof Omit<TableInferenceOptions, 'unit' | 'threshold'>,
      HTMLSelectElement
    >()
    const tabs = el('div', undefined, 'shape-tabs')
    const table = el('div', undefined, 'shape-table')
    const editor = el('div', undefined, 'shape-editor')
    const interactive = plugins.importers.list().filter((x) => x.review)
    let review: Mount<ImportReview> | undefined
    let result: HabitatSpec | undefined
    let source: ImportInput | undefined
    let fileRequest = 0
    let headers: string[] = []
    let options: TableInferenceOptions = {}
    data.id = 'shape-source'
    data.rows = 3
    data.placeholder = '名称,金额,类别,状态\n车票,128.50,出行,待办'
    data.setAttribute('aria-label', '表格文本')
    data.value = initial
    file.type = 'file'
    file.accept = ''
    file.hidden = true
    file.id = 'shape-file'
    error.id = 'shape-error'
    error.setAttribute('role', 'alert')
    preview.id = 'shape-preview'
    threshold.id = 'shape-threshold'
    threshold.type = 'number'
    threshold.min = '0.01'
    threshold.max = '9999999'
    threshold.step = '0.01'
    threshold.placeholder = '自动'
    unit.id = 'shape-unit'
    unit.placeholder = '自动'
    unit.maxLength = 12
    const actions = el('div', undefined, 'shape-actions')
    const confirm = button(
      '赋形到空间',
      () => {
        try {
          if (
            !result ||
            (table.hidden && !review?.active) ||
            token !== generation ||
            !data.isConnected ||
            !modal.open ||
            owner() !== session ||
            session.status !== 'idle' ||
            session.revision !== revision
          )
            throw Error('空间已更改，请重新打开并核对数据')
          const next = parseHabitat(result)
          const destination = fork() ? session.fork() : session
          const approval = previewHabitat(destination, destination.begin(), next)
          destination.adopt(approval)
          close()
          committed(destination, review ? next.meta.skin : undefined)
        } catch (e) {
          error.textContent = message(e)
          confirm.disabled = true
        }
      },
      undefined,
      'primary',
    )
    confirm.id = 'shape-confirm'
    confirm.disabled = true
    const label = (name: string, input: HTMLElement) => {
      const l = el('label', name)
      l.append(input)
      return l
    }
    const setError = (e: unknown) => {
      result = undefined
      confirm.disabled = true
      preview.replaceChildren()
      error.textContent = message(e)
      fieldSummary.textContent = '核对字段映射'
      if (headers.length) fields.open = true
    }
    const preflight = (spec: HabitatSpec) => {
      const draft = session.fork()
      previewHabitat(draft, draft.begin(), spec)
      draft.cancel()
      return spec
    }
    function clearPreview() {
      result = undefined
      confirm.disabled = true
      preview.replaceChildren()
      error.textContent = ''
    }
    // The review plugin gets its own input surface. Neither a File
    // nor a model reply can bypass prepareImport or open a Studio turn here.
    function showDraft(id: string, inference: unknown) {
      clearPreview()
      if (inference === undefined) return
      const next = prepareImport(readHabitat(session.current), id, inference)
      if (owner() !== session || session.status !== 'idle' || session.revision !== revision)
        throw Error('空间已更改，请重新打开并核对数据')
      result = preflight(next)
      preview.append(
        el('h3', '赋形预览'),
        el('p', `${next.meta.title}：${next.ledger.length} 条记录，${next.tasks.length} 项待办。`),
        el('p', `记录：${next.ledger.map((r) => r.name + ' ' + r.amount).join('、') || '无'}`),
        el('p', `待办：${next.tasks.map((t) => t.name).join('、') || '无'}`),
      )
      confirm.disabled = false
    }
    function select(id: string) {
      fileRequest++
      review?.dispose()
      review = undefined
      clearPreview()
      table.hidden = id !== 'table'
      editor.hidden = !table.hidden
      for (const tab of tabs.querySelectorAll('button'))
        tab.setAttribute('aria-pressed', String(tab.dataset.importer === id))
      modal.scrollTop = 0
      if (!table.hidden) return update()
      // Allocate a fresh root each time so listeners from old reviews cannot
      // receive events from a later mount, even if a disposer fails.
      const root = el('div')
      editor.replaceChildren(root)
      review = plugins.importers.mount(
        id,
        (importer, signal) => {
          const live = () => !signal.aborted && token === generation && modal.open && root.isConnected
          return importer.review!({
            root,
            signal,
            offline: location.protocol === 'file:' || !!document.getElementById('portable'),
            preview(value) {
              if (!live()) return
              try {
                showDraft(id, value)
              } catch (e) {
                setError(e)
              }
            },
            error(reason) {
              if (!live()) return
              if (reason) setError(reason)
            },
          })
        },
        () => {
          root.remove()
          clearPreview()
        },
      )
      if (!review?.active) setError(plugins.errors.at(-1)?.message ?? '导入方式已停用')
    }
    const update = () => {
      if (table.hidden) return
      clearPreview()
      if (!data.value.trim() && !source?.bytes?.length) {
        headers = []
        options = {}
        mapping.replaceChildren()
        fields.hidden = true
        selects.clear()
        return
      }
      try {
        if (bytes(data.value) > limit || (source?.bytes?.length ?? 0) > limit)
          throw Error('文件不能超过 200000 字节')
        const input: ImportInput = source ? { ...source, text: data.value } : { text: data.value }
        const id = findImporter(input)
        if (id !== 'table') {
          headers = []
          options = {}
          mapping.replaceChildren()
          selects.clear()
          fields.hidden = true
          showDraft(id, inferImport(id, input))
          return
        }
        if (source?.bytes) {
          try {
            new TextDecoder('utf-8', { fatal: true }).decode(source.bytes)
          } catch {
            throw Error('文件必须使用有效的 UTF-8 编码')
          }
        }
        let freshHeaders: string[]
        try {
          freshHeaders = readTableHeaders(data.value)
        } catch (e) {
          headers = []
          options = {}
          mapping.replaceChildren()
          fields.hidden = true
          selects.clear()
          throw e
        }
        if (JSON.stringify(freshHeaders) !== JSON.stringify(headers)) {
          headers = freshHeaders
          options = {}
          mapping.replaceChildren()
          fields.hidden = false
          fieldSummary.textContent = '调整字段'
          selects.clear()
          for (const [key, title, required] of [
            ['titleColumn', '名称列', true],
            ['measureColumn', '度量列', false],
            ['groupColumn', '分组列', false],
            ['statusColumn', '状态列', false],
            ['priorityColumn', '优先级列', false],
            ['blockedColumn', '阻塞列', false],
          ] as const) {
            const select = el('select')
            select.id = 'shape-' + key
            select.add(new Option('自动识别', 'auto'))
            if (!required) select.add(new Option('不使用', 'none'))
            headers.forEach((h, i) => select.add(new Option(h, String(i))))
            select.onchange = () => {
              fileRequest++
              const value = select.value
              if (value === 'auto') delete options[key]
              else if (value === 'none' && key !== 'titleColumn') options[key] = null
              else options[key] = Number(value)
              update()
            }
            selects.set(key, select)
            mapping.append(label(title, select))
          }
        }
        const overrides: TableInferenceOptions = { ...options }
        if (
          threshold.validity.badInput ||
          threshold.validity.rangeUnderflow ||
          threshold.validity.rangeOverflow ||
          threshold.validity.stepMismatch
        )
          throw Error('阈值须大于零、不超过 9999999，且最多两位小数')
        if (threshold.value !== '') overrides.threshold = Number(threshold.value)
        if (unit.value !== '') overrides.unit = unit.value
        const next = inferImport(id, input, overrides) as TableInference
        if (owner() !== session || session.status !== 'idle' || session.revision !== revision)
          throw Error('空间已更改，请重新打开并核对表格')
        // Check that the proposed conversion is valid while keeping Studio untouched.
        result = preflight(prepareImport(readHabitat(session.current), id, next))
        const p = next.preview
        const metric =
          next.mapping.measureColumn === null ? '行数' : next.headers[next.mapping.measureColumn]
        fieldSummary.textContent =
          '字段映射　' + next.headers[next.mapping.titleColumn] + ' / ' + metric
        if (!threshold.value) threshold.placeholder = '自动 ' + String(p.threshold)
        if (!unit.value) unit.placeholder = '自动 ' + p.unit
        for (const [key, select] of selects) {
          const idx = next.mapping[key]
          select.options[0].textContent =
            select.value !== 'auto'
              ? '自动识别'
              : idx === null
                ? '自动跳过'
                : '自动选取 ' + next.headers[idx]
        }
        const values = el('div', undefined, 'shape-values')
        for (const [name, value] of [
          ['总量', `${p.total} ${p.unit}`],
          ['已计入', `${p.includedTotal} ${p.unit}`],
          ['阈值', `${p.threshold} ${p.unit}`],
          ['表格行 / 空间对象', `${p.rowCount} / ${p.objectCount}`],
        ]) {
          const item = el('div')
          item.append(el('span', name), el('strong', value))
          values.append(item)
        }
        const ignored = next.mapping.ignoredColumns.map((i) => next.headers[i]).join('、') || '无'
        const important = next.tasks.filter((task) => !task.done && task.urgency >= 2)
        const lines = el('div', undefined, 'shape-details')
        for (const text of [
          `聚合：${p.aggregation}`,
          `状态：${p.statusMeaning}`,
          `待办对象：${next.tasks.filter((task) => !task.done).length}；重要事项：${important.length ? important.map((task) => task.name).join('、') : '无'}`,
        ])
          lines.append(el('p', text))
        const detail = el('details')
        detail.append(el('summary', '聚合口径与状态解释'), lines)
        const picks = el(
          'p',
          next.ledger.length +
            ' 块木牌，' +
            next.tasks.length +
            ' 本书册。' +
            (important.length ? '优先处理「' + important[0].name + '」。' : '') +
            '本地推断，0 token。',
        )
        preview.append(
          el('h3', '赋形预览'),
          values,
          picks,
          el(
            'p',
            '阈值依据为' +
              p.thresholdBasis +
              '。' +
              (ignored === '无' ? '' : '忽略列为' + ignored + '。'),
          ),
          detail,
        )
        confirm.disabled = false
      } catch (e) {
        setError(e)
      }
    }
    const changed = () => {
      fileRequest++
      update()
    }
    data.oninput = () => {
      source = undefined
      changed()
    }
    data.onblur = () => {
      data.scrollTop = 0
    }
    threshold.oninput = changed
    unit.oninput = changed
    file.onchange = async () => {
      if (file.files && file.files.length > 1) {
        fileRequest++
        file.value = ''
        if (table.hidden) select('table')
        setError('每次请仅导入一个文件')
        return
      }
      const input = file.files?.[0]
      file.value = ''
      if (!input) return
      // A review can claim a File by its metadata before any text decoding
      // or table-size limit is applied. Other importers keep the byte path.
      try {
        const plugin = interactive.find(({ id }) =>
          plugins.importers.invoke(
            id,
            (imp) => imp.accept({ text: '', mime: input.type, name: input.name }) === true,
            'accept',
          ),
        )
        if (plugin) {
          select(plugin.id)
          review?.call('file', (r) => r.file(input))
          return
        }
      } catch (e) {
        setError(e)
        return
      }
      if (table.hidden) select('table')
      const request = ++fileRequest,
        before = data.value
      result = undefined
      confirm.disabled = true
      preview.replaceChildren()
      error.textContent = '正在读取文件…'
      try {
        if (input.size > limit) throw Error('表格不能超过 200000 字节')
        const buffer = await input.arrayBuffer()
        const text = new TextDecoder('utf-8').decode(buffer)
        if (
          request !== fileRequest ||
          token !== generation ||
          !data.isConnected ||
          !modal.open ||
          data.value !== before ||
          owner() !== session ||
          session.revision !== revision ||
          session.status !== 'idle'
        )
          return
        data.value = text
        source = { text, name: input.name, mime: input.type, bytes: new Uint8Array(buffer) }
        update()
      } catch (e) {
        if (
          request === fileRequest &&
          token === generation &&
          data.isConnected &&
          modal.open &&
          data.value === before
        )
          setError(e)
      }
    }
    const receiveFiles = (files: FileList) => {
      file.files = files
      file.dispatchEvent(new Event('change'))
    }
    const onDrag = (event: DragEvent) => {
      if (data.isConnected && event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    const onDrop = (event: DragEvent) => {
      if (!data.isConnected || !event.dataTransfer?.files.length) return
      event.preventDefault()
      event.stopPropagation()
      receiveFiles(event.dataTransfer.files)
    }
    const panel = byId('panel')
    panel.ondragover = onDrag
    panel.ondrop = onDrop
    modal.addEventListener('close', function reset() {
      if (modal.open && data.isConnected) return
      review?.dispose()
      fileRequest++
      if (panel.ondrop === onDrop) {
        panel.ondragover = null
        panel.ondrop = null
      }
      modal.removeEventListener('close', reset)
    })
    actions.append(
      button('选择文件', () => file.click()),
      file,
      el('span', '选择数据文件，最多 200 KB'),
    )
    const tuning = el('div', undefined, 'shape-tuning')
    tuning.append(label('阈值', threshold), label('单位', unit))
    const footer = el('div', undefined, 'shape-footer')
    footer.append(button('取消', close), confirm)
    tabs.setAttribute('role', 'group')
    tabs.setAttribute('aria-label', '选择赋形方式')
    tabs.hidden = !interactive.length
    for (const { id, title } of [{ id: 'table', title: '表格' }, ...interactive]) {
      const tab = button(title, () => {
        if (tab.getAttribute('aria-pressed') !== 'true') select(id)
      })
      tab.dataset.importer = id
      tab.setAttribute('aria-pressed', String(id === 'table'))
      tabs.append(tab)
    }
    editor.hidden = true
    table.append(actions, data, fields, tuning)
    sheet(
      '赋形到空间',
      tabs,
      el('p', '选择或拖入文件，也可粘贴表格。确认后替换当前数据和规则，可撤销。', 'shape-intro'),
      table,
      editor,
      error,
      preview,
      footer,
    )
    update()
    data.focus()
  }
  btn('shape').addEventListener('click', () => open())
  window.addEventListener('paste', (event) => {
    if (modal.open || editable(event.target)) return
    const text = event.clipboardData?.getData('text/plain')
    if (!text) return
    event.preventDefault()
    open(text)
  })
  window.addEventListener('dragover', (event) => {
    if (modal.open || editable(event.target)) return
    if ([...(event.dataTransfer?.types ?? [])].some((t) => t === 'Files' || t === 'text/plain'))
      event.preventDefault()
  })
  window.addEventListener('drop', (event) => {
    if (modal.open || editable(event.target)) return
    const files = event.dataTransfer?.files
    const text = event.dataTransfer?.getData('text/plain') ?? ''
    if (files?.length) {
      event.preventDefault()
      if (btn('shape').disabled) return
      open()
      const input = document.querySelector<HTMLInputElement>('#shape-file')
      if (input) {
        input.files = files
        input.dispatchEvent(new Event('change'))
      }
    } else if (text) {
      event.preventDefault()
      open(text)
    }
  })
}
