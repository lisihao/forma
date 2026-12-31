import { z } from 'zod'
import { assetUri } from '../assets-hub/uri'

// Authorship travels with the design. Installation is a separate local fact.
export const templateSource = z.enum(['builtin_rule', 'ai_generated', 'author_supplied'])
export const templateAcquisition = z.enum([
  ...templateSource.options,
  'store_imported',
  'file_imported',
])
export const templateDigest = z.string().regex(/^[0-9a-f]{64}$/)
const label = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\x00-\x1f\x7f]+$/)
const usage = z.int().nonnegative()
export const generationReceipt = z.strictObject({
  model: label(100),
  vision: z.boolean(),
  calls: z.int().positive(),
  elapsedMs: z.number().finite().nonnegative(),
  usage: z.strictObject({ input: usage, output: usage, cached: usage }),
})
const credit = z
  .strictObject({
    uri: assetUri,
    source: templateSource,
    attribution: label(160),
    license: label(100),
    generation: generationReceipt.optional(),
  })
  .refine((v) => (v.source === 'ai_generated') === !!v.generation, 'AI 模板须单列生成来源与用量')
export const templateListing = credit.safeExtend({
  title: label(48),
  category: label(40),
  style: label(40),
  tags: z.array(label(40)).max(24),
  basedOn: credit.safeExtend({ sha256: templateDigest.optional() }).optional(),
})
const name = z.string().regex(/^[a-z][a-z0-9_]{0,22}$/)
// Number slots inherit bounds, unit and step from the referenced parameter.
// A discrete visual observation may instead select a declared numeric value.
export const templateInfo = templateListing.safeExtend({
  slots: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({ key: name, kind: z.literal('number'), parameter: name }),
        z.strictObject({
          key: name,
          kind: z.literal('choice'),
          parameter: name,
          choices: z
            .array(z.strictObject({ label: label(48), value: z.number().finite() }))
            .min(1)
            .max(24),
        }),
      ]),
    )
    .max(20),
})
export const templateStamp = templateInfo.safeExtend({
  via: templateAcquisition,
  sha256: templateDigest.optional(),
})
export type TemplateInfo = z.infer<typeof templateInfo>
export type TemplateListing = z.infer<typeof templateListing>
export type TemplateAcquisition = z.infer<typeof templateAcquisition>
