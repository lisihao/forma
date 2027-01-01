import { z } from 'zod'
import { registerAI, toolset, type Toolset } from '../../src/plugins/ai-manifest'
import type { FormaPlugin, PluginHost } from '../../src/plugins/types'
import { plugins } from '../../src/plugins/runtime'
import { changeSchema, hoseMenu, lipMenu } from './finish'

const options = z.strictObject({
  lipFinish: z
    .enum(['keep', ...lipMenu.options])
    .describe('唇妆。水光选 gloss，缎光选 satin，柔雾选 matte，没提到选 keep'),
  hosiery: z
    .enum(['keep', ...hoseMenu.options])
    .describe(
      '黑丝厚度。15D 选 sheer15，20D 选 sheer20，40D 选 silk40，80D 选 opaque80，没提到选 keep',
    ),
})
export const recipeSchema = z.strictObject({
  format: z.literal('forma.aesthetic-recipe/1'),
  id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  title: z.string().trim().min(1).max(32),
  description: z.string().trim().min(1).max(130),
  author: z.string().trim().min(1).max(60),
  changes: changeSchema,
})
type Recipe = z.infer<typeof recipeSchema>
type SetWithRecipe = Toolset & { recipe: Recipe }
let context: (() => { evening: boolean } | undefined) | undefined
export function exposeFinishes(read: NonNullable<typeof context>) {
  context = read
  return () => {
    if (context === read) context = undefined
  }
}
export const hasRealActor = () => !!context?.()
export function finishProvider(host: PluginHost) {
  return registerAI(host, {
    id: 'aesthetic',
    title: '即时妆效',
    forWidgets: ['*'],
    guidance: '先试妆，由用户确认采用。',
    tools: () =>
      context?.()
        ? [
            {
              id: 'aesthetic.paint',
              description: '单独或同时调整唇妆光泽、丝袜厚度，未指定项保持原样。',
              slots: ['actor'],
              scope: 'preview',
              params: options,
              plan: 'enums',
              run: (input, h, signal) =>
                h.effect(
                  'aesthetic.preview',
                  Object.fromEntries(
                    Object.entries(options.parse(input)).filter(([, v]) => v !== 'keep'),
                  ),
                  signal,
                ),
            },
          ]
        : [],
  })
}
export function recipePlugin(raw: unknown): FormaPlugin {
  const recipe = recipeSchema.parse(raw)
  const id = 'finish-' + recipe.id
  return {
    id,
    title: recipe.title,
    description: recipe.description,
    version: '1.0.0',
    apiVersion: 1,
    register(host) {
      const data: SetWithRecipe = {
        id,
        title: recipe.title,
        recipe,
        forWidgets: ['*'],
        guidance: '预览已安装的整套造型。',
        metadata: () => ({ format: recipe.format, author: recipe.author, changes: recipe.changes }),
        tools: () => {
          const live = context?.()
          if (!live || (!live.evening && (recipe.changes.hosiery || recipe.changes.lustre))) return []
          return [
            {
              id: id + '.preview',
              description: '试用整套「' + recipe.title + '」造型。' + recipe.description,
              scope: 'preview',
              params: z.strictObject({}),
              slots: ['actor'],
              run: (_, h, signal) => h.effect('aesthetic.preview', recipe.changes, signal),
            },
          ]
        },
      }
      const lease = registerAI(host, data)
      return () => lease.dispose()
    },
  }
}
export function activeRecipes(rt = plugins) {
  return rt.affordances.list().flatMap((entry) => {
    if (!entry.id.startsWith('finish-')) return []
    const g = toolset(entry) as SetWithRecipe | undefined
    return g?.recipe && g.tools().length ? [{ ...g.recipe, tool: g.id + '.preview' }] : []
  })
}
