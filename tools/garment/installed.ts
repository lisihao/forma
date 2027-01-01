import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { garmentSchema, houseSilk } from '../../plugins/actor-gnm-real/garment'
export function collectGarments(root = 'public/plugins/garment-packs') {
  if (!existsSync(root)) return [houseSilk]
  return [
    houseSilk,
    ...readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const f = join(root, d.name, 'garment.json'),
          stat = lstatSync(f)
        if (!stat.isFile() || stat.size > 4096) throw Error('礼服包应为不超过 4096 字节的本地声明。')
        const pack = garmentSchema.parse(JSON.parse(readFileSync(f, 'utf8')))
        if (pack.id !== d.name || pack.id === houseSilk.id) throw Error('礼服名称与目录不符或已占用。')
        return pack
      }),
  ]
}
export default collectGarments()
