import { z } from 'zod'
import { objectRule } from '../../src/composer/behavior'
import { forgeProposal } from './proposal'

// A sparse, instance-local overlay. Keep the verified model bindings and its
// original receipt intact, including on a second instance of a shared mesh.
const material = forgeProposal.shape.materials.element
export const partEdit = z.strictObject({
  part: z.string().min(1).max(500),
  matter: material.shape.matter.optional(),
  tint: material.shape.tint.optional(),
  glow: z.union([objectRule.shape.color, z.literal('off')]).optional(),
  roughness: z.number().min(0.05).max(1).optional(),
})
export type PartEdit = z.infer<typeof partEdit>
export const partEdits = z
  .array(partEdit)
  .max(220)
  .refine((rows) => new Set(rows.map((p) => p.part)).size === rows.length, '部件修改重复')

export function checkParts(edits: readonly PartEdit[] | undefined, names: readonly string[]) {
  for (const edit of edits ?? []) if (!names.includes(edit.part)) throw Error('未知部件 ' + edit.part)
}
