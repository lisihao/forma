import { z } from 'zod'
import { readHabitat, widgetConfig, type HabitatSpec } from '../composer/habitat'
import { editHabitat, previewHabitat } from '../composer/habitat-session'
import type { StudioSession } from '../composer/studio'
import { plugins } from '../plugins/catalog'
import type { AssemblyEdit, AssemblyPlan } from '../plugins/types'
import { AffordanceRegistry, componentSnapshot, executeAction } from '../world-query'
import { parsePlan } from './schema'
import { assemblySchema } from '../composer/assembly'
import { componentId } from '../world-query/components'

export type AssemblyTarget = AssemblyPlan & { id: string; title: string; type: string }
export function assemblyTarget(spec: HabitatSpec, id: string): AssemblyTarget | undefined {
  const w = spec.widgets?.find((item) => item.id === id)
  if (!w) return
  const ext = plugins.widgets.get(w.type)
  if (!ext?.assembly) return
  const plan = ext.assembly.read(widgetConfig(w, spec.widgets))
  return { ...plan, id, title: w.title ?? ext.title, type: w.type }
}

// The slider, typed requests and playback all use this same command path.
export function reviseAssembly(draft: HabitatSpec, id: string, change: AssemblyEdit) {
  const target = assemblyTarget(draft, id)
  const w = draft.widgets?.find((row) => row.id === id)
  if (!target || !w || w.shared) throw Error('当前物件不能修改装配。')
  const editor = plugins.widgets.get(target.type)!.assembly!
  const commands = []
  if (change.progress !== undefined)
    commands.push({ op: 'act', target: id, action: 'assemble', params: { progress: change.progress } })
  for (const [key, value] of Object.entries(change.values ?? {}))
    commands.push({ op: 'act', target: id, action: 'set_parameter', params: { key, value } })
  const plan = parsePlan({ steps: commands })
  const registry = new AffordanceRegistry(componentSnapshot(draft))
  registry.register({
    id: 'assemble',
    title: '调整装配进度',
    reach: false,
    params: z.strictObject({ progress: z.int().min(0).max(target.steps.length) }),
    effect: ({ target: t }, { progress }) => ({
      changes: [{ id: t.id, state: { ...t.state, progress } }],
    }),
  })
  registry.register({
    id: 'set_parameter',
    title: '修改参数',
    reach: false,
    params: z.strictObject({ key: z.string(), value: z.number() }),
    effect: ({ target: t }, { key, value }) => {
      const param = target.parameters.find((p) => p.key === key)
      if (!param) throw Error('物件没有公开该参数。')
      const steps = (value - param.min) / param.step
      if (value < param.min || value > param.max || Math.abs(steps - Math.round(steps)) > 1e-7)
        throw Error(
          param.label +
            '可设置为 ' +
            param.min +
            ' – ' +
            param.max +
            ' ' +
            param.unit +
            '，步长 ' +
            param.step +
            '。',
        )
      return { changes: [{ id: t.id, state: { ...t.state, [key]: value } }] }
    },
  })
  for (const step of plan.steps) {
    if (step.op !== 'act') throw Error('不支持的装配操作。')
    const result = executeAction(registry, {
      target: step.target,
      action: step.action,
      params: step.params,
    })
    if (result.status !== 'ok') throw Error(result.reason)
  }
  const state = registry.snapshot().entities.find((e) => e.id === id)!.state
  const checked: AssemblyEdit = {}
  if (change.values)
    checked.values = Object.fromEntries(Object.keys(change.values).map((k) => [k, Number(state[k])]))
  if (change.progress !== undefined) checked.progress = Number(state.progress)
  w.config = z.json().parse(editor.edit(widgetConfig(w, draft.widgets), checked))
  widgetConfig(w, draft.widgets)
  return plan
}

/** Address an explicitly declared component through the same validated command path as root edits. */
export function reviseAssemblyComponent(
  draft: HabitatSpec,
  ownerId: string,
  partId: string,
  values: Record<string, number>,
) {
  const w = draft.widgets?.find((row) => row.id === ownerId)
  if (!w || w.type !== 'assembly' || w.shared) throw Error('当前物件不能修改部件。')
  const config = assemblySchema.parse(widgetConfig(w, draft.widgets))
  const part = config.design.components?.find((row) => row.id === partId)
  if (
    !part ||
    !Object.keys(values).length ||
    Object.keys(values).some((key) => !part.parameters.includes(key))
  )
    throw Error('部件没有公开该参数。')
  const registry = new AffordanceRegistry(componentSnapshot(draft))
  registry.register({
    id: 'set_parameter',
    title: '修改部件参数',
    reach: false,
    params: z.strictObject({ key: z.string(), value: z.number().finite() }),
    effect: ({ target }, { key, value }) => {
      if (!part.parameters.includes(key)) throw Error('部件没有公开该参数。')
      return { changes: [{ id: target.id, state: { ...target.state, [key]: value } }] }
    },
  })
  for (const [key, value] of Object.entries(values)) {
    const result = executeAction(registry, {
      target: componentId(ownerId, partId),
      action: 'set_parameter',
      params: { key, value },
    })
    if (result.status !== 'ok') throw Error(result.reason)
  }
  return reviseAssembly(draft, ownerId, { values })
}

export function editAssemblyComponent(
  session: StudioSession,
  ownerId: string,
  partId: string,
  values: Record<string, number>,
  group?: string,
) {
  editHabitat(
    session,
    (draft) => {
      reviseAssemblyComponent(draft, ownerId, partId, values)
    },
    group,
  )
}

const units: Record<string, number> = { m: 1, 米: 1, cm: 0.01, 厘米: 0.01, mm: 0.001, 毫米: 0.001 }
export function parseAssemblyRequest(target: AssemblyTarget, request: string): AssemblyEdit {
  const text = request
    .normalize('NFKC')
    .trim()
    .replace(/[。.!！]$/, '')
  const values: Record<string, number> = {}
  let progress: number | undefined
  for (const clause of text
    .split(/[,;。]|然后|再把|同时/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const step = clause.match(/^(?:搭建到|建到|装到|回到|退到|调到)第?\s*(\d+)\s*步$/)
    if (step) {
      if (progress !== undefined) throw Error('一次只能指定一个进度。')
      progress = Number(step[1])
      continue
    }
    const raw = clause.replace(/^(?:请)?(?:把|将)?\s*/, '')
    const subject = raw.startsWith(target.title)
      ? raw.slice(target.title.length).replace(/^的/, '').trim()
      : raw
    const names = target.parameters
      .flatMap((p) => [p.label, p.key].map((word) => ({ p, word })))
      .filter(({ word }) => subject.startsWith(word))
      .sort((a, b) => b.word.length - a.word.length)
    const found = names[0]
    if (!found || names.some((n) => n.word === found.word && n.p !== found.p))
      throw Error('请使用当前物件的参数名称，或指定搭建到第几步。')
    const { p, word } = found
    const rest = subject.slice(word.length).trim()
    const match = rest.match(
      /^(?:改为|改成|调到|调成|设为|设置为|加到|扩大到|缩到|=|为)?\s*([+-]?\d+(?:\.\d+)?)\s*([^\d\s]*)$/,
    )
    if (!match) throw Error('请给出' + p.label + '的目标数值。')
    if (Object.hasOwn(values, p.key)) throw Error('请只设置一次' + p.label + '。')
    const unit = (match[2] === '度' ? '°' : match[2]) || p.unit
    let v = Number(match[1])
    if (unit !== p.unit) {
      if (!Object.hasOwn(units, unit) || !Object.hasOwn(units, p.unit))
        throw Error('请使用单位 ' + p.unit + '。')
      v = Number(((v * units[unit]) / units[p.unit]).toPrecision(12))
    }
    values[p.key] = v
  }
  if (progress === undefined && !Object.keys(values).length) throw Error('请输入修改要求。')
  return {
    ...(progress !== undefined ? { progress } : {}),
    ...(Object.keys(values).length ? { values } : {}),
  }
}

export function previewAssembly(session: StudioSession, id: string, text: string) {
  if (session.status !== 'idle') throw Error('先结束上次预览。')
  const draft = readHabitat(session.current).spec
  const before = assemblyTarget(draft, id)
  if (!before) throw Error('物件已失效。')
  const change = parseAssemblyRequest(before, text)
  const plan = reviseAssembly(draft, id, change)
  const after = assemblyTarget(draft, id)!
  const diff = after.parameters
    .filter((p) => before.values[p.key] !== after.values[p.key])
    .map((p) => ({ name: p.label, from: before.values[p.key], to: after.values[p.key], unit: p.unit }))
  if (before.progress !== after.progress)
    diff.push({ name: '搭建进度', from: before.progress, to: after.progress, unit: '步' })
  if (!diff.length) throw Error('和当前数值一致，无需修改。')
  const approval = previewHabitat(session, session.begin(), draft)
  return {
    plan,
    diff,
    accept: () => session.adopt(approval),
    cancel: () => {
      if (session.approval === approval) session.cancel()
    },
  }
}

export function editAssembly(session: StudioSession, id: string, edit: AssemblyEdit, group?: string) {
  editHabitat(
    session,
    (draft) => {
      reviseAssembly(draft, id, edit)
    },
    group,
  )
}
