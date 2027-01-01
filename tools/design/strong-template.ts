import { plugins } from '../../src/plugins/catalog'
import { z } from 'zod'
import { hasPrivateText } from '../capability-dev/contract'
import { findCodexExecutable, invokeCodexJson } from '../capability-dev/strong-model'
import { packTemplate, verifyTemplatePackage } from '../../src/world-ir/design-template'
import { assemblySchema, templateBlueprint } from '../../src/composer/assembly'
import { projection, reviseDesign } from '../../src/world-ir/design-change'
import { templateHash, inspectTemplateGeometry } from '../../src/world-ir/design-template'
import { creationSchema, revisionSchema, designInstructions } from './design-schema'

const publicBrief = z
  .string()
  .trim()
  .min(1)
  .max(1800)
  .refine(
    (text) =>
      !hasPrivateText(text) &&
      !/https?:|file:\/\/|\/Users\/|\/home\/|@[a-z0-9.-]+\.|data:|base64|\b\d{11,}\b/i.test(text),
    '请只写可公开的设计要求。',
  )
export const designRequest = z.strictObject({
  publicBrief,
  approved: z.literal(true),
  provider: z.literal('codex'),
})
const creativeKeys = z.strictObject({
  format: z.literal('forma.design-template/1'),
  title: z.string(),
  category: z.string(),
  style: z.string(),
  tags: z.array(z.string()),
  slots: z.array(z.unknown()),
  assembly: z.unknown(),
})

export async function designCall(prompt: string, schema: object, signal: AbortSignal) {
  const command = await findCodexExecutable()
  if (!command) throw Error('本机未检测到 Codex CLI。')
  const start = performance.now()
  const result = await invokeCodexJson(
    { command, signal, prompt, instruction: designInstructions, secrets: [], timeoutMs: 360000 },
    schema,
  )
  signal.throwIfAborted()
  if (!result.usage) throw Error('未取得本次模型用量记录，未注册模板。')
  const generation = {
    model: result.model === 'codex-cli-default' ? 'Codex CLI (default)' : 'Codex CLI / ' + result.model,
    vision: false,
    calls: 1,
    elapsedMs: Math.round(performance.now() - start),
    usage: { ...result.usage, cached: result.cached },
  }
  return { data: result.data, generation }
}
export function creationPrompt(raw: unknown) {
  const { publicBrief } = designRequest.parse(raw)
  return [
    'Create a fresh, polished forma.design-template/1 assembly. Host adds identity, credit and metering. Aim for 5-9 ordered steps and 4-8 useful editable parameters with narrow practical ranges. Provide matching numeric slots with key equal to parameter key. Use 25-50 carefully composed primitives for architecture, fewer for product designs. Get detail cheaply via repeat. Give intentional depth, silhouette, tactile detail and a restrained coherent colour script. Keep structures robust for edits.',
    JSON.stringify({ publicBrief, aiManifest: plugins.aiManifest({ widgets: ['assembly'] }) }),
  ].join('\n')
}
export async function buildStrongTemplate(
  result: Awaited<ReturnType<typeof designCall>>,
  attribution: string,
) {
  const body = creativeKeys.parse(result.data)
  const pkg = await packTemplate({
    ...body,
    uri: 'asset://local/design-' + crypto.randomUUID() + '@1',
    source: 'ai_generated',
    attribution,
    license: '未指定授权',
    generation: result.generation,
  })
  return (await verifyTemplatePackage(pkg)).pkg
}
export async function generateStrongTemplate(raw: unknown, attribution: string, signal: AbortSignal) {
  const result = await designCall(creationPrompt(raw), creationSchema, signal)
  return buildStrongTemplate(result, attribution)
}

const revisionRequest = designRequest.extend({ blueprint: templateBlueprint })
export function revisionPrompt(raw: unknown) {
  const { blueprint, publicBrief } = revisionRequest.parse(raw)
  const clean = projection(blueprint)
  const prompt = [
    'Return only a forma.design-change/1 delta for the public geometry. No whole replacement. Change as little as possible to satisfy the request. Each steps, components or parameters entry replaces the ENTIRE existing record of that ID (key for parameters), or appends a new one. Use empty arrays for unchanged sections. Leave unrelated items intact by omission. Do not delete then add the same ID. Retain attachment to the existing building; unobstructed front entrance and editable structure. New components need their own ID, title, and parameters:[] if shared. Use at least one meaningful new dimension when creating new structure. 80 characters maximum for the Chinese summary. Existing keys are shown in place of private labels. Use a small set of new steps; retain existing IDs. Never delete a referenced component or leave a parameter unused.',
    JSON.stringify({
      publicBrief,
      blueprint: clean,
      aiManifest: plugins.aiManifest({ widgets: ['assembly'] }),
    }),
  ].join('\n')
  if (prompt.length > 110000) throw Error('蓝图过大，请选择一个独立物件。')
  return { clean, prompt }
}
export async function proposeRevision(raw: unknown, signal: AbortSignal) {
  const { clean, prompt } = revisionPrompt(raw)
  const base = await templateHash(clean)
  const result = await designCall(prompt, revisionSchema, signal)
  const { change, revised } = reviseDesign(assemblySchema.parse(clean), result.data)
  inspectTemplateGeometry(revised)
  return { base, patch: change, generation: result.generation }
}
