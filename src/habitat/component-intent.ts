import { desk, readHabitat, type HabitatView } from '../composer/habitat'
import type { StudioSession } from '../composer/studio'
import { btn, byId, button, el, message, feedback } from '../studio/controls'
import {
  authorizeComponent,
  bindingOf,
  componentEvents,
  previewComponent,
  savedMinimum,
  type ComponentGrant,
  type ComponentResult,
} from '../world-capabilities/component-binding'
import {
  componentOffers,
  componentWorld,
  planComponentIntent,
  type ComponentOffer,
} from '../world-planner/components'
import type { IntentContext } from './intent-panel'
import { assemblyTarget, previewAssembly, type AssemblyTarget } from '../world-planner/assembly'
import {
  parameterCreation,
  checkParameterCreation,
  type ParameterCreation,
} from '../world-capabilities/parameter-creation'
import { authorizeParameter } from '../world-capabilities/authorized-binding'
import { packageFor } from '../world-capabilities/schema'
import { readArchive } from '../world-capabilities/targets'
import { capabilityPackageSchema, type CapabilityPackage } from '../world-capabilities/package-schema'

type Review = Awaited<ReturnType<typeof previewComponent>>
type Step =
  | { phase: 'idle' }
  | { phase: 'planning'; controller: AbortController }
  | { phase: 'preview'; grant: ComponentGrant; review: Review }
  | { phase: 'editing'; review: ReturnType<typeof previewAssembly> }
  | {
      phase: 'parameter'
      source: CapabilityPackage
      target?: ParameterCreation
      review: Awaited<ReturnType<Awaited<ReturnType<typeof authorizeParameter>>['preview']>>
      grant: Awaited<ReturnType<typeof authorizeParameter>>
    }

const errors: Record<string, string> = {
  infeasible: '没有符合下限的方案。降低下限后可重新试算。',
  unsafe_proposal: '输出不在现场允许的候选范围内。',
  stale_preview: '条件已变化，请重新试算。',
  stale_target: '目标已更换，请重新绑定。',
  unauthorized: '没有读取或执行权限。',
}
const errorText = (error: unknown) => errors[message(error)] ?? message(error)

/** A presenter for S0 scalar actions inside the existing intent editor.
 * No scene IDs, device vocabulary, source code or programs live here. */
export function componentIntent(
  ctx: IntentContext,
  developParameter: (target: ParameterCreation, prompt: string) => void,
) {
  const input = byId<HTMLTextAreaElement>('intent-prompt'),
    result = byId('intent-result')
  const plan = btn('intent-plan'),
    accept = btn('intent-accept'),
    cancel = btn('intent-cancel')
  const panel = byId('intent-panel'),
    tools = el('div', undefined, 'intent-row')
  const target = el('select'),
    clock = el('input')
  const release = button('撤销授权', () => {
    const d = chosen()
    if (d) events?.revoke(d.target)
    note = '已停止自动执行。程序仍保存在物件上。'
    last = undefined
    draw()
  })
  tools.id = 'intent-observations'
  tools.hidden = true
  target.id = 'intent-object'
  target.setAttribute('aria-label', '执行对象')
  clock.id = 'intent-time'
  clock.setAttribute('aria-label', '模拟时刻')
  clock.type = 'time'
  release.id = 'intent-revoke'
  tools.append(target, clock, release)
  result.before(tools)
  let generated: { package: CapabilityPackage; target: ParameterCreation } | undefined
  let imported: CapabilityPackage | undefined
  let packageChoice = '',
    partChoice = '',
    parameterChoice = '',
    scaleChoice = '1',
    inputChoice = 'value'
  let devices: ComponentOffer[] = []
  let models: AssemblyTarget[] = []
  let owner: StudioSession | undefined, events: ReturnType<typeof componentEvents> | undefined
  let state: Step = { phase: 'idle' }
  let last: ComponentResult | undefined,
    note = '',
    revision = 0
  const chosen = () => devices[Number(target.value)]
  const model = () => models[Number(target.value) - devices.length]
  const time = () => ctx.stage()?.outdoor()?.minutes ?? -1
  const enabled = () => !!owner
  const busy = () => state.phase !== 'idle'
  function discard() {
    if (state.phase === 'planning') state.controller.abort()
    if (state.phase === 'preview' || state.phase === 'editing' || state.phase === 'parameter')
      state.review.cancel()
    state = { phase: 'idle' }
    last = undefined
    note = ''
  }
  function sync(view: HabitatView | undefined) {
    const next = view ? componentOffers(view.spec) : []
    const nextModels = view
      ? (view.spec.widgets ?? []).flatMap((w) => assemblyTarget(view.spec, w.id) ?? [])
      : []
    const available = next.length + nextModels.length > 0
    if (!available || owner !== ctx.current()) {
      discard()
      events?.revoke()
      events = undefined
      owner = undefined
      tools.hidden = true
    }
    if (!available) {
      devices = []
      models = []
      return false
    }
    const prev = chosen()?.target ?? model()?.id
    devices = next
    models = nextModels
    owner = ctx.current()
    events ??= componentEvents(owner)
    const changed = events.reconcile()
    if (changed.length)
      feedback(changed.join('、') + '的依赖已改变，自动执行已暂停。请在对话中重新试算。', false, 4500)
    if (revision !== owner.revision) {
      discard()
      revision = owner.revision
    }
    target.replaceChildren(
      ...devices.map((d, i) => new Option(d.name + ' · ' + d.entry.title, String(i))),
      ...models.map((m, i) => new Option(m.title, String(i + devices.length))),
    )
    target.selectedIndex = Math.max(
      0,
      [...devices.map((d) => d.target), ...models.map((m) => m.id)].indexOf(prev ?? ''),
    )
    return true
  }
  function frame() {
    const d = chosen(),
      stage = ctx.stage()
    const id = d?.owner ?? model()?.id
    if (!id || !owner || !stage) return
    const row = componentWorld(readHabitat(owner.current).spec, time()).entities.find(
      (e) => e.id === id,
    )
    if (!row) return
    const [x, , z] = row.position
    const canvas = byId('scene')
    const scale = Math.min(2.72, Math.max(1.18, canvas.clientHeight / 193))
    if (model()) stage.frameAt([x, desk.top + 0.31, z], 0.22, 0.32, Math.min(scale, 1.77))
    else stage.frameAt([x, desk.top + 0.32, z + 0.11], -0.32, 0.18, scale)
  }
  function suggest() {
    const m = model()
    if (m) {
      const p = m.parameters[0]
      input.value = ''
      input.placeholder = p
        ? '把' + p.label + '改成 ' + (m.values[p.key] === p.max ? p.min : p.max) + ' ' + p.unit
        : '搭建到第 1 步'
      return
    }
    const d = chosen()
    if (!d || !owner) return
    const minimum = savedMinimum(readHabitat(owner.current).spec, d)
    input.value =
      minimum === undefined ? d.entry.example : d.entry.example.replace(/\d+\s*%/, minimum + '%')
    input.placeholder = d.entry.example
  }
  function open() {
    const selected = byId<HTMLSelectElement>('atelier-object').value
    const i = [...devices.map((d) => d.owner), ...models.map((m) => m.id)].indexOf(selected)
    if (i >= 0) target.selectedIndex = i
    partChoice = byId<HTMLSelectElement>('atelier-part').value
    parameterChoice = ''
    suggest()
    frame()
  }
  function draw() {
    const d = chosen()
    const m = model()
    if ((!d && !m) || !owner || panel.hidden) return
    const running = state.phase === 'planning',
      reviewing = state.phase === 'preview' || state.phase === 'editing' || state.phase === 'parameter'
    panel.dataset.phase = reviewing ? 'preview' : state.phase
    panel.dataset.authorized = String(!!d && !!events?.has(d.target))
    tools.hidden = !!m && target.options.length === 1
    clock.hidden = !!m
    clock.value = [Math.floor(time() / 60), time() % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':')
    input.readOnly = target.disabled = clock.disabled = busy()
    plan.hidden = busy()
    plan.disabled = false
    const installed = d && bindingOf(readHabitat(owner.current).spec, d)
    plan.textContent = m ? '预览修改' : installed ? '授权并复验' : '授权试算'
    accept.hidden = !reviewing
    accept.lastChild!.textContent = m ? '采纳修改' : '采纳并启用'
    cancel.hidden = !busy()
    release.hidden = busy() || !!m || !events?.has(d.target)
    btn('intent-undo').disabled = busy() || !owner.canUndo
    btn('intent-redo').disabled = busy() || !owner.canRedo
    result.replaceChildren()
    if (m) {
      if (state.phase === 'parameter') {
        const bound = state.target
        result.append(el('h3', '试算完成，请核对后采纳。'))
        if (bound)
          result.append(
            el(
              'p',
              `${bound.title} / ${bound.partTitle} / ${bound.label}：${bound.value} → ${state.review.value} ${bound.unit}`,
              'intent-change',
            ),
          )
        else result.append(el('p', '试算结果：' + state.review.value, 'intent-change'))
        const revoke = button('撤销授权并取消预览', () => {
          discard()
          note = '授权已撤销。'
          draw()
        })
        revoke.id = 'parameter-create-revoke'
        result.append(revoke)
        const source = state.source.verification.provenance.source
        const origin = source
          ? {
              real_model: '模型生成',
              human_supplied: '人工供稿',
              fixed_replay: '固定回放',
              local_rule: '本地规则',
            }[source] + ' · '
          : ''
        panel.querySelector<HTMLElement>('.intent-meter')!.textContent =
          origin + '隔离 Worker 复验 · 仅采纳时修改物件'
        return
      }
      const preview = state.phase === 'editing' ? state.review : undefined
      result.append(
        el(
          'h3',
          note ||
            (preview
              ? '预览 · ' + m.title
              : m.title + ' · ' + m.progress + ' / ' + m.steps.length + ' 步'),
        ),
      )
      if (preview) {
        for (const row of preview.diff)
          result.append(
            el('p', row.name + '　' + row.from + ' → ' + row.to + ' ' + row.unit, 'intent-change'),
          )
      } else {
        for (const p of m.parameters) {
          const row = el('div', undefined, 'intent-fact')
          row.append(
            el('span', p.label + '　' + p.min + ' – ' + p.max),
            el('strong', m.values[p.key] + ' ' + p.unit),
          )
          result.append(row)
        }
        const sample = button(input.placeholder, () => {
          input.value = input.placeholder
          input.focus()
        })
        result.append(sample)
      }
      renderCreationTools(m)
      renderParameterTools(m)
      panel.querySelector<HTMLElement>('.intent-meter')!.textContent =
        '本地参数解析 · 0 Token　多项修改可用逗号分开。'
      return
    }
    const status =
      note ||
      (running
        ? '正在复验本地程序…'
        : events?.has(d.target)
          ? '已启用。改变时刻可重新计算。'
          : installed && events?.stale(d.target)
            ? '依赖已改变。自动执行暂停，请重新试算。'
            : installed
              ? '已保存。重新授权后才会运行。'
              : '试算只预览。采纳后，本次会话可自动执行。')
    result.append(el('h3', status))
    if (last) {
      for (const [name, value] of [
        [d.param.label, last.value + d.param.unit],
        [d.entry.objective, last.active ? last.score + '%' : '未触发'],
        [d.constraint.label, last.retained + '%'],
      ]) {
        const row = el('div', undefined, 'intent-fact')
        row.append(el('span', name), el('strong', value))
        result.append(row)
      }
    }
    result.append(
      el(
        'p',
        '允许读取' +
          d.entry.reads.map((r) => r.label).join('、') +
          '和时刻。仅可改动' +
          d.name +
          '的' +
          d.param.label +
          '。',
      ),
    )
    const meter = panel.querySelector<HTMLElement>('.intent-meter')!
    meter.textContent =
      '本地规则 · Wasm · 0 Token' + (last ? ' · 试算 ' + Math.round(last.elapsedMs) + ' ms' : '')
    if (state.phase === 'preview') {
      const { grant } = state
      meter.append(
        el(
          'div',
          (grant.reused ? '复用已验证程序' : '作者提供程序') +
            ' · ' +
            grant.item.verification?.cases.length +
            ' 个公开算例 · ' +
            grant.item.verification?.measuredLimits.wasmBytes +
            ' B',
        ),
      )
    }
  }
  function renderCreationTools(m: AssemblyTarget) {
    if (!owner) return
    const session = owner
    const graph = componentWorld(readHabitat(session.current).spec, time())
    const entities = graph.entities.filter(
      (e) =>
        (e.id === m.id || e.relations.some((r) => r.kind === 'partOf' && r.targetId === m.id)) &&
        e.capabilities.includes('set_parameter'),
    )
    const section = el('section')
    section.id = 'parameter-create'
    section.append(el('h3', '为物件开发计算'))
    const part = el('select')
    part.id = 'parameter-create-part'
    part.setAttribute('aria-label', '选择物件或部件')
    part.disabled = busy()
    for (const e of entities)
      part.add(new Option(e.labels.zh, e.id === m.id ? '' : e.id.slice(m.id.length + 2)))
    if (!entities.some((e) => (e.id === m.id ? '' : e.id.slice(m.id.length + 2)) === partChoice))
      partChoice = part.options[0]?.value ?? ''
    part.value = partChoice
    const entity = entities.find((e) => e.id === (partChoice ? m.id + '--' + partChoice : m.id))
    const params = m.parameters.filter((p) => typeof entity?.state[p.key] === 'number')
    const field = el('select')
    field.id = 'parameter-create-field'
    field.setAttribute('aria-label', '选择要修改的参数')
    field.disabled = busy()
    for (const p of params) field.add(new Option(p.label + ' (' + p.unit + ')', p.key))
    if (!params.some((p) => p.key === parameterChoice)) parameterChoice = params[0]?.key ?? ''
    field.value = parameterChoice
    part.onchange = () => {
      partChoice = part.value
      parameterChoice = ''
      draw()
    }
    field.onchange = () => {
      parameterChoice = field.value
      draw()
    }
    const selected = params.find((p) => p.key === parameterChoice)
    const label = (text: string, control: HTMLElement) => {
      const row = el('label', text, 'cap-dev-field')
      row.append(control)
      return row
    }
    section.append(label('选择目标', part), label('选择参数', field))
    if (selected) {
      const review = state.phase === 'parameter' ? state.review : undefined
      const reviewed =
        !!review &&
        generated?.target.owner === m.id &&
        generated.target.key === selected.key &&
        generated.target.part === (partChoice || undefined)
      section.append(
        el(
          'p',
          reviewed
            ? '已发布：' +
                generated!.target.value +
                ' ' +
                selected.unit +
                '；待采纳：' +
                review!.value +
                ' ' +
                selected.unit +
                '。'
            : '当前：' + m.values[selected.key] + ' ' + selected.unit + '。计算只读取并修改此参数。',
        ),
      )
    }
    const start = button('开发并试算', () => {
      try {
        developParameter(
          parameterCreation(session, m.id, partChoice || undefined, parameterChoice),
          input.value,
        )
      } catch (e) {
        note = errorText(e)
        draw()
      }
    })
    start.id = 'parameter-create-start'
    start.disabled = busy() || !selected
    section.append(start)
    if (
      generated &&
      !busy() &&
      generated.target.session === session &&
      generated.target.owner === m.id &&
      generated.target.part === (partChoice || undefined) &&
      generated.target.key === parameterChoice &&
      generated.target.revision === session.revision
    ) {
      const again = button(
        '重新授权并试算',
        () => void previewGenerated(generated!.package, generated!.target).catch(() => {}),
      )
      again.id = 'parameter-create-retry'
      section.append(again)
    }
    if (state.phase === 'parameter') {
      section.append(el('p', '试算结果：' + state.review.value + ' ' + (selected?.unit ?? '')))
      const revoke = button('撤销授权并取消预览', () => {
        discard()
        note = '授权已撤销。'
        draw()
      })
      revoke.id = 'parameter-create-revoke'
      section.append(revoke)
    }
    result.append(section)
  }
  async function previewGenerated(source: CapabilityPackage, target: ParameterCreation) {
    if (!owner || busy()) throw Error('stale_preview')
    const session = owner
    checkParameterCreation(target, session)
    generated = { package: source, target }
    if (model()?.id !== target.owner) throw Error('stale_target')
    const controller = new AbortController()
    state = { phase: 'planning', controller }
    note = ''
    draw()
    let grant: Awaited<ReturnType<typeof authorizeParameter>> | undefined
    try {
      grant = await authorizeParameter(
        session,
        source,
        target.owner,
        target.part,
        target.key,
        target.scale,
        ['value'],
        controller.signal,
      )
      const review = await grant.preview()
      if (controller.signal.aborted || session !== owner) {
        review.cancel()
        throw Error('stale_preview')
      }
      partChoice = target.part ?? ''
      parameterChoice = target.key
      state = { phase: 'parameter', review, grant, source, target }
      note = '试算完成，请核对预览后手动采纳。'
      ctx.refresh()
    } catch (e) {
      grant?.revoke()
      if (controller.signal.aborted) throw new DOMException('Cancelled', 'AbortError')
      state = { phase: 'idle' }
      note = errorText(e)
      draw()
      throw e
    }
  }
  function renderParameterTools(m: AssemblyTarget) {
    if (!owner) return
    const saved = (readArchive(readHabitat(owner.current).spec)?.items ?? [])
      .map(packageFor)
      .filter((p): p is CapabilityPackage => !!p)
    const packages = [...saved, ...(imported ? [imported] : [])].filter(
      (p, i, all) => all.findIndex((q) => q.definition.digest === p.definition.digest) === i,
    )
    const area = el('details')
    area.id = 'parameter-binding'
    area.open = false
    area.append(el('summary', '手动使用已验证能力'))
    const file = el('input')
    file.type = 'file'
    file.accept = '.json,application/json'
    file.id = 'parameter-package-file'
    file.setAttribute('aria-label', '导入能力包 JSON')
    file.disabled = busy()
    file.onchange = async () => {
      try {
        const f = file.files?.[0]
        if (!f || f.size > 200000) throw Error('能力包文件过大或为空')
        imported = capabilityPackageSchema.parse(JSON.parse(await f.text()))
        packageChoice = imported.definition.digest
        note = '已读取能力包，授权试算前将由隔离 Worker 复验。'
      } catch (e) {
        imported = undefined
        note = errorText(e)
      }
      draw()
    }
    const select = el('select')
    select.id = 'parameter-package'
    select.setAttribute('aria-label', '能力包')
    select.add(new Option('选择能力包', ''))
    for (const p of packages)
      select.add(
        new Option(
          p.definition.title.zh + ' · ' + p.definition.digest.slice(0, 12),
          p.definition.digest,
        ),
      )
    select.value = packageChoice
    select.disabled = busy()
    select.onchange = () => {
      packageChoice = select.value
      draw()
    }
    const graph = componentWorld(readHabitat(owner.current).spec, time())
    const entities = graph.entities.filter(
      (e) =>
        (e.id === m.id || e.relations.some((r) => r.kind === 'partOf' && r.targetId === m.id)) &&
        e.capabilities.includes('set_parameter'),
    )
    const part = el('select')
    part.id = 'parameter-part'
    part.setAttribute('aria-label', '授权部件')
    part.disabled = busy()
    for (const e of entities)
      part.add(new Option(e.labels.zh, e.id === m.id ? '' : e.id.slice(m.id.length + 2)))
    if (!entities.some((e) => (e.id === m.id ? '' : e.id.slice(m.id.length + 2)) === partChoice))
      partChoice = part.options[0]?.value ?? ''
    part.value = partChoice
    part.onchange = () => {
      partChoice = part.value
      parameterChoice = ''
      draw()
    }
    const entity = entities.find((e) => e.id === (partChoice ? m.id + '--' + partChoice : m.id))
    const params = m.parameters.filter((p) => typeof entity?.state[p.key] === 'number')
    const field = el('select')
    field.id = 'parameter-field'
    field.setAttribute('aria-label', '允许修改的参数')
    field.disabled = busy()
    for (const p of params) field.add(new Option(p.label + ' (' + p.unit + ')', p.key))
    if (!params.some((p) => p.key === parameterChoice)) parameterChoice = params[0]?.key ?? ''
    field.value = parameterChoice
    field.onchange = () => {
      parameterChoice = field.value
    }
    const scale = el('input')
    scale.id = 'parameter-scale'
    scale.type = 'number'
    scale.min = '1'
    scale.max = '1000000'
    scale.value = scaleChoice
    scale.disabled = busy()
    scale.setAttribute('aria-label', '整数换算倍数')
    scale.oninput = () => {
      scaleChoice = scale.value
    }
    const vector = el('input')
    vector.id = 'parameter-input'
    vector.value = inputChoice
    vector.disabled = busy()
    vector.setAttribute('aria-label', '输入数组映射')
    vector.oninput = () => {
      inputChoice = vector.value
    }
    const run = button('授权并试算', () => void previewParameter())
    run.id = 'parameter-preview'
    run.disabled = busy() || !packages.length || !params.length
    const label = (text: string, control: HTMLElement) => {
      const row = el('label', text, 'cap-dev-field')
      row.append(control)
      return row
    }
    const selected = packages.find((p) => p.definition.digest === packageChoice)
    area.append(
      el('p', '选择已保存或导入的能力包。授权仅作用于本次试算。'),
      label('导入能力包', file),
      label('能力', select),
    )
    if (selected)
      area.append(
        el(
          'p',
          '输入约定：' +
            selected.definition.io.inputFormat +
            ' · 来源：' +
            {
              real_model: '模型生成',
              human_supplied: '人工供稿',
              fixed_replay: '固定回放',
              local_rule: '本地规则',
            }[selected.verification.provenance.source],
        ),
      )
    area.append(
      label('授权目标', part),
      label('允许修改的参数', field),
      label('整数换算倍数', scale),
      label('输入数组映射', vector),
      el('p', 'value 表示所选参数乘以换算倍数，其余为逗号分隔的整数常量；输出除以同一倍数。'),
      run,
    )
    if (state.phase === 'parameter') {
      area.append(
        el(
          'p',
          '预览：' +
            (params.find((p) => p.key === parameterChoice)?.label ?? parameterChoice) +
            ' → ' +
            state.review.value,
        ),
      )
      const revoke = button('撤销授权并取消预览', () => {
        discard()
        note = '授权已撤销。'
        draw()
      })
      revoke.id = 'parameter-revoke'
      area.append(revoke)
    }
    result.append(area)
  }
  async function previewParameter() {
    const m = model(),
      session = owner
    if (!m || !session || busy()) return
    const packages = (readArchive(readHabitat(session.current).spec)?.items ?? []).map(packageFor)
    const source = [...packages, imported].find((p) => p?.definition.digest === packageChoice)
    if (!source) {
      note = '请先选择能力包。'
      draw()
      return
    }
    const input = inputChoice
      .split(',')
      .map((v) => v.trim())
      .map((v) => (v === 'value' ? ('value' as const) : /^-?\d+$/.test(v) ? Number(v) : NaN))
    const controller = new AbortController()
    state = { phase: 'planning', controller }
    note = ''
    draw()
    let grant: Awaited<ReturnType<typeof authorizeParameter>> | undefined
    try {
      grant = await authorizeParameter(
        session,
        source,
        m.id,
        partChoice || undefined,
        parameterChoice,
        Number(scaleChoice),
        input,
        controller.signal,
      )
      const review = await grant.preview()
      if (controller.signal.aborted || session !== owner) {
        review.cancel()
        return
      }
      state = { phase: 'parameter', review, grant, source }
      note = '试算完成，请核对预览后手动采纳。'
      ctx.refresh()
    } catch (e) {
      grant?.revoke()
      if (controller.signal.aborted) return
      state = { phase: 'idle' }
      note = errorText(e)
      draw()
    }
  }
  target.onchange = () => {
    discard()
    suggest()
    draw()
    frame()
  }
  clock.onchange = () => {
    if (!Number.isFinite(clock.valueAsNumber)) return draw()
    ctx.stage()?.outdoor({ minutes: Math.floor(clock.valueAsNumber / 60000) })
    last = undefined
    note = ''
    draw()
  }
  async function submit() {
    if (!owner || busy()) return
    const m = model()
    if (m) {
      note = ''
      try {
        state = { phase: 'editing', review: previewAssembly(owner, m.id, input.value) }
        ctx.refresh()
        frame()
      } catch (e) {
        note = errorText(e)
        draw()
      }
      return
    }
    const session = owner,
      controller = new AbortController()
    state = { phase: 'planning', controller }
    last = undefined
    note = ''
    draw()
    let draft: ComponentGrant | undefined
    try {
      const request = planComponentIntent(
        readHabitat(session.current).spec,
        time(),
        input.value,
        chosen().owner,
      )
      if (request.device.target !== chosen().target) {
        target.selectedIndex = devices.findIndex((d) => d.target === request.device.target)
        state = { phase: 'idle' }
        note = '已切换执行对象，请确认授权范围。'
        draw()
        frame()
        return
      }
      draft = await authorizeComponent(session, request, time, controller.signal)
      const review = await previewComponent(session, draft)
      if (controller.signal.aborted || session !== owner) {
        review.cancel()
        return
      }
      state = { phase: 'preview', grant: draft, review }
      last = review.result
      note = review.result.active
        ? '预览 · ' +
          request.device.name +
          '，' +
          request.device.constraint.label +
          '下限 ' +
          request.minimum +
          '%'
        : '当前时刻未触发，预览默认值。'
      ctx.refresh()
      frame()
    } catch (e) {
      draft?.revoke()
      if (controller.signal.aborted) return
      state = { phase: 'idle' }
      note = errorText(e)
      draw()
    }
  }
  function adopt() {
    if (state.phase === 'parameter' && owner) {
      try {
        state.review.accept()
        state.grant.revoke()
        state = { phase: 'idle' }
        revision = owner.revision
        note = '已采纳，可撤销本次修改。'
      } catch (e) {
        discard()
        note = errorText(e)
      }
      ctx.refresh()
      return
    }
    if (state.phase === 'editing' && owner) {
      try {
        state.review.accept()
        state = { phase: 'idle' }
        revision = owner.revision
        note = '已采纳，可撤销本次修改。'
        suggest()
      } catch (e) {
        discard()
        note = errorText(e)
      }
      ctx.refresh()
      return
    }
    if (state.phase !== 'preview' || !owner || !events) return
    try {
      state.review.accept()
      events.enable(state.grant)
      state = { phase: 'idle' }
      revision = owner.revision
      note = '规则已启用，切换时刻试试。'
    } catch (e) {
      discard()
      note = errorText(e)
    }
    ctx.refresh()
  }
  let change = 0
  async function changed(from: number, to: number) {
    if (!events || !owner || busy()) return
    const event = ++change,
      current = owner
    try {
      const applied = await events.dispatch(from, to)
      if (event !== change || current !== owner || !applied.length) return
      revision = owner.revision
      last = applied.find((a) => a.device.target === chosen()?.target)?.result
      note = last ? '已按现场变化重算。' : ''
      ctx.refresh()
    } catch (e) {
      if (event !== change || current !== owner) return
      note = errorText(e)
      last = undefined
      draw()
    }
  }
  const authorized = (id: string) => !!events?.authorized(id)
  return {
    sync,
    enabled,
    busy,
    open,
    submit,
    adopt,
    discard,
    draw,
    changed,
    authorized,
    model,
    previewGenerated,
  }
}
