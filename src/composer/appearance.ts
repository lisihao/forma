import { z } from 'zod'

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)

export const appearanceSchema = z.strictObject({
  preset: z.enum(['ocean', 'amber', 'mint']).optional(),
  iris: color.optional(),
  hair: color.optional(),
  highlight: color.optional(),
  outfit: z.enum(['tide', 'maple', 'breeze']).optional(),
  pistol: z.boolean().optional(),
})

export type ActorAppearance = z.infer<typeof appearanceSchema>
