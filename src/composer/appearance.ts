import { z } from 'zod'

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const id = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
  .refine((s) => s !== 'constructor' && s !== 'prototype')
const channel = z
  .number()
  .overwrite((x) => Math.max(-1, Math.min(1, x)))
  .min(-1)
  .max(1)
const fields = <T extends z.ZodType>(value: T) =>
  z.record(id, value).refine((map) => Object.keys(map).length <= 64, '外观参数过多')

// Flat fields are the portable intent, including all six unversioned controls.
// Keep unknown garment references for the adapter that can render them.
const lookSchema = z.strictObject({
  preset: z.enum(['ocean', 'amber', 'mint']).optional(),
  iris: color.optional(),
  skin: color.optional(),
  lips: color.optional(),
  hair: color.optional(),
  highlight: color.optional(),
  outfit: z.enum(['tide', 'maple', 'breeze']).optional(),
  pistol: z.boolean().optional(),
  morphs: fields(channel).optional(),
  garments: fields(id).optional(),
  profileId: id.optional(),
})

export const appearanceSchema = lookSchema.extend({
  version: z.literal(1).optional(),
  adapterData: fields(
    lookSchema.extend({
      parameters: fields(z.union([z.boolean(), z.number(), z.string().max(256)])).optional(),
    }),
  ).optional(),
})

export type ActorAppearance = z.infer<typeof appearanceSchema>
export type ActorLook = z.infer<typeof lookSchema>

/** A descriptor can opt into the old flat intent. Other adapters own only
 * their namespace. Changing the active rig never migrates or deletes a look. */
export function readLook(a: ActorAppearance | undefined, adapter?: string): ActorLook {
  if (adapter) {
    const { parameters: _private, ...look } = a?.adapterData?.[adapter] ?? {}
    return look
  }
  const { version: _version, adapterData: _data, ...look } = a ?? {}
  return look
}

export function writeLook(
  a: ActorAppearance | undefined,
  look: ActorLook,
  adapter?: string,
): ActorAppearance {
  const parameters = adapter && a?.adapterData?.[adapter]?.parameters
  return appearanceSchema.parse(
    adapter
      ? {
          ...a,
          version: 1,
          adapterData: { ...a?.adapterData, [adapter]: { ...look, ...(parameters && { parameters }) } },
        }
      : { ...look, version: 1, ...(a?.adapterData && { adapterData: a.adapterData }) },
  )
}
