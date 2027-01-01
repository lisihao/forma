import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { skillSchema } from '../../src/showcase/contracts'

export function collectSkills(root = 'public/plugins/showcase-packs') {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const file = join(root, d.name, 'skill.json')
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.size > 4096) throw Error('无效的光绘声明')
      const pack = skillSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
      if (pack.id !== d.name) throw Error('技能目录与名称不符')
      return pack
    })
}
export default collectSkills()
