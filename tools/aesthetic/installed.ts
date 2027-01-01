import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { recipeSchema } from '../../plugins/actor-gnm-real/recipes'
export function collectRecipes(root = 'public/plugins/aesthetic-packs') {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const file = join(root, d.name, 'recipe.json')
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.size > 8192) throw Error('造型配方文件无效')
      const recipe = recipeSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
      if (recipe.id !== d.name) throw Error('配方名称与目录不符')
      return recipe
    })
}
export default collectRecipes()
