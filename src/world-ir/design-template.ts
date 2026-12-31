import { z } from 'zod'
import { Box3, Euler, Matrix4, Vector3 } from 'three'
import {
  assemblySchema,
  compileAssembly,
  templateBlueprint,
  type AssemblyConfig,
} from '../composer/assembly'
import {
  templateInfo,
  templateDigest,
  type TemplateInfo,
  type TemplateAcquisition,
} from '../composer/template-info'
import { assertPlainData } from '../modeling/plain-data'

export const templateFormat = 'forma.design-template/1' as const
const declaration = templateInfo.safeExtend({
  format: z.literal(templateFormat),
  assembly: templateBlueprint,
})
export type DesignTemplate = z.infer<typeof declaration>
export type TemplateInput = {
  values?: Record<string, number>
  observations?: Record<string, number | string>
}
export const templateByteLimit = 1_000_000
const encoder = new TextEncoder()
function bounded(raw: unknown) {
  assertPlainData(raw)
  if (encoder.encode(JSON.stringify(raw)).length > templateByteLimit) throw Error('模板包超过 1 MB')
}

function parameters(template: DesignTemplate, input: TemplateInput) {
  const names = new Set<string>(),
    bindings = new Set<string>()
  const values: Record<string, number> = Object.create(null)
  for (const slot of template.slots) {
    if (names.has(slot.key) || bindings.has(slot.parameter)) throw Error('观测槽位或绑定重复')
    const field = template.assembly.design.parameters.find((p) => p.key === slot.parameter)
    if (!field) throw Error('观测槽位引用了未知参数 ' + slot.parameter)
    names.add(slot.key)
    bindings.add(slot.parameter)
    const observed =
      input.observations && Object.hasOwn(input.observations, slot.key)
        ? input.observations[slot.key]
        : undefined
    if (slot.kind === 'number') {
      if (observed === undefined) continue
      if (typeof observed !== 'number') throw Error('请提供数值观测 ' + slot.key)
      values[field.key] = observed
    } else {
      const choices = new Map(slot.choices.map((c) => [c.label, c.value]))
      if (choices.size !== slot.choices.length) throw Error('观测选项重复')
      for (const value of choices.values()) {
        const n = (value - field.min) / field.step
        if (
          value < field.min ||
          value > field.max ||
          !Number.isFinite(n) ||
          Math.abs(Math.round(n) - n) > 1e-7
        )
          throw Error('观测选项超出参数范围')
      }
      if (observed === undefined) continue
      if (typeof observed !== 'string' || !choices.has(observed))
        throw Error('未知观测选项 ' + slot.key)
      values[field.key] = choices.get(observed)!
    }
  }
  for (const k of Object.keys(input.observations ?? {}))
    if (!names.has(k)) throw Error('未声明的观测槽位 ' + k)
  // Explicit author corrections override estimates. Both paths are validated by S0.
  return { ...values, ...input.values }
}

/** Inspect the actual expanded assembly, including rotations and repeats. Do
 * not accept a mesh-less declaration, a collapsed plane, or a tiny resource
 * that would expand into an unbounded number of expensive surface patches. */
export function inspectTemplateGeometry(config: AssemblyConfig) {
  const { steps } = compileAssembly(config)
  const box = new Box3(),
    half = new Vector3(),
    pose = new Matrix4(),
    one = new Box3()
  let pieces = 0,
    cost = 0
  for (const step of steps)
    for (const piece of step.pieces) {
      pieces++
      cost += piece.shape === 'ellipsoid' ? 1024 : piece.shape === 'box' && piece.radius > 0 ? 512 : 1
      half.fromArray(piece.size).multiplyScalar(0.5)
      pose
        .makeRotationFromEuler(new Euler(...piece.rotate.map((v) => (v * Math.PI) / 180)))
        .setPosition(...piece.at)
      one.max.copy(half)
      one.min.copy(half).negate()
      box.union(one.applyMatrix4(pose))
    }
  const extent = box.getSize(new Vector3()).multiplyScalar(config.scale)
  if (
    box.isEmpty() ||
    Math.min(...extent.toArray()) < 0.001 ||
    extent.length() > 30 ||
    box.getCenter(new Vector3()).length() * config.scale > 30 ||
    cost > 200000
  )
    throw Error('模板体量或装配开销超出工作台范围')
  return { steps: steps.length, pieces, bounds: extent.toArray() }
}

export function instantiateTemplate(
  raw: unknown,
  input: TemplateInput = {},
  receipt?: { via: TemplateAcquisition; sha256?: string },
) {
  bounded(raw)
  assertPlainData(input)
  const template = declaration.parse(raw)
  const { assembly, format: _, ...info } = template
  const config = assemblySchema.parse({
    ...assembly,
    template: { ...info, ...(receipt ?? { via: template.source }) },
    values: parameters(template, input),
  })
  return { template, config, geometry: inspectTemplateGeometry(config) }
}

/** Capture only the design definition. A shared variation starts at the
 * currently committed values even when it was saved partway through playback. */
export function captureTemplate(info: TemplateInfo, raw: unknown): DesignTemplate {
  assertPlainData(raw)
  const { design, values, angle, scale } = assemblySchema.parse(raw)
  for (const field of design.parameters) field.initial = values[field.key] ?? field.initial
  return instantiateTemplate({ ...info, format: templateFormat, assembly: { design, angle, scale } })
    .template
}

// Canonical object keys, ordered arrays and UTF-8. Digests pin bytes and
// metadata to the listing. They do not attest to an author's identity.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (!value || typeof value !== 'object') return JSON.stringify(value)
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canonical((value as Record<string, unknown>)[k]))
      .join(',') +
    '}'
  )
}
export async function templateHash(raw: unknown) {
  bounded(raw)
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(canonical(raw)))
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}
const envelope = z.strictObject({ sha256: templateDigest, template: declaration })
export type TemplatePackage = z.infer<typeof envelope>
// Verify that the public inputs are actual controls and not decorative
// labels. This probe runs when publishing or accepting a package, not per frame.
function probeControls(config: AssemblyConfig) {
  const fields = config.design.parameters
  if (!fields.length) throw Error('模板至少需要一个可编辑参数')
  const original = JSON.stringify(compileAssembly(config).steps)
  for (const p of fields) {
    const alternatives = [p.initial + p.step, p.initial - p.step, p.min, p.max]
    const changes = alternatives.some((n) => {
      if (n === p.initial || n < p.min || n > p.max) return false
      try {
        const expanded = compileAssembly({ ...config, values: { [p.key]: n } })
        return JSON.stringify(expanded.steps) !== original
      } catch {
        return false
      }
    })
    if (!changes) throw Error('参数没有可用的几何变化 ' + p.key)
  }
}
export async function packTemplate(raw: unknown): Promise<TemplatePackage> {
  const { template, config } = instantiateTemplate(raw)
  probeControls(config)
  const pkg = { template, sha256: await templateHash(template) }
  bounded(pkg)
  return pkg
}
export async function verifyTemplatePackage(raw: unknown) {
  bounded(raw)
  const pkg = envelope.parse(raw)
  if (canonical(raw) !== canonical(pkg) || pkg.sha256 !== (await templateHash(pkg.template)))
    throw Error('模板完整性校验失败')
  const { geometry, config } = instantiateTemplate(pkg.template)
  probeControls(config)
  return { pkg, geometry }
}
