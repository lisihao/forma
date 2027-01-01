import {
  type AssemblyConfig,
  assemblyChanges,
  assemblySchema,
  templateBlueprint,
  compileAssembly,
} from '../composer/assembly'
import { type TemplateInfo } from '../composer/template-info'
import { assertPlainData } from '../modeling/plain-data'
import { captureTemplate, packTemplate, templateHash } from './design-template'

// Supply only the current, explicitly approved geometry. No names from a
// brief, grant, photo, history, other widget, provider, or local path.
export function projection(raw: unknown) {
  const { design, values, scale, angle } = assemblySchema.parse(raw)
  for (const p of design.parameters) {
    p.initial = values[p.key] ?? p.initial
    p.label = p.key
    if (!['m', 'cm', 'mm', '°', '度', '个', '%', ''].includes(p.unit)) p.unit = ''
  }
  for (const step of design.steps) step.title = step.id
  for (const part of design.components ?? []) part.title = part.id
  return templateBlueprint.parse({ design, scale, angle })
}

function edit<T>(current: T[], removed: string[], updates: T[], identity: (t: T) => string) {
  const map = new Map(current.map((row) => [identity(row), row] as const))
  const touched = new Set(removed)
  for (const id of removed) if (!map.delete(id)) throw Error('找不到要删除的项 ' + id)
  for (const next of updates) {
    const id = identity(next)
    if (touched.has(id)) throw Error('改动中存在重复项 ' + id)
    touched.add(id)
    map.set(id, next)
  }
  return [...map.values()]
}

// Match references by stable ID. Every edit goes through the full original
// assembly compiler before it can be previewed or granted an identity.
export function reviseDesign(raw: unknown, patch: unknown) {
  assertPlainData(patch)
  const change = assemblyChanges.parse(patch)
  const config = assemblySchema.parse(raw)
  const { design } = config
  const before = JSON.stringify(compileAssembly(config).steps)
  design.steps = edit(design.steps, change.removeSteps, change.steps, (t) => t.id)
  design.components = edit(
    design.components ?? [],
    change.removeComponents,
    change.components,
    (t) => t.id,
  )
  design.parameters = edit(design.parameters, change.removeParameters, change.parameters, (t) => t.key)
  for (const k of change.removeParameters) delete config.values[k]
  delete config.progress
  const revised = assemblySchema.parse(config)
  if (before === JSON.stringify(compileAssembly(revised).steps))
    throw Error('没有改变装配几何或材质，请换一个要求。')
  return { revised, change }
}

export function revisedTemplate(
  config: AssemblyConfig,
  title: string,
  stamp: Pick<TemplateInfo, 'source' | 'attribution' | 'generation'>,
) {
  const base = config.template
  const slots = (base?.slots ?? []).filter((s) =>
    config.design.parameters.some((p) => p.key === s.parameter),
  )
  for (const p of config.design.parameters) {
    if (!slots.some((s) => s.parameter === p.key || s.key === p.key))
      slots.push({ key: p.key, parameter: p.key, kind: 'number' })
  }
  return captureTemplate(
    {
      uri: 'asset://local/design-' + crypto.randomUUID() + '@1',
      title,
      category: base?.category ?? '物件',
      style: base?.style ?? '自定义',
      tags: base?.tags ?? [],
      license: base?.license ?? '未指定授权',
      ...stamp,
      slots,
      ...(base
        ? {
            basedOn: base.basedOn ?? {
              uri: base.uri,
              source: base.source,
              attribution: base.attribution,
              license: base.license,
              ...(base.generation ? { generation: base.generation } : {}),
              ...(base.sha256 ? { sha256: base.sha256 } : {}),
            },
          }
        : {}),
    },
    config,
  )
}

export async function changedPackage(
  raw: unknown,
  title: string,
  proposal: { base: string; patch: unknown; generation: NonNullable<TemplateInfo['generation']> },
) {
  if ((await templateHash(projection(raw))) !== proposal.base)
    throw Error('蓝图已改变，请基于最新设计重试。')
  const { revised, change } = reviseDesign(raw, proposal.patch)
  const template = revisedTemplate(revised, title, {
    source: 'ai_generated',
    attribution: 'Forma · ' + proposal.generation.model,
    generation: proposal.generation,
  })
  return { pkg: await packTemplate(template), change }
}
