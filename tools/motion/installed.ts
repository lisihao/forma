// Only the build/CLI reads this tree. The browser gets inert JSON records,
// never author scripts or filesystem access. A dropped folder is one S0 plugin.
import { readFileSync, readdirSync, existsSync, lstatSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { packSchema } from '../../src/motion/community'
export function collect(root = 'public/plugins/motion-packs') {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const read = (file: string, max: number) => {
        const path = join(root, d.name, file),
          stat = lstatSync(path)
        if (!stat.isFile() || !stat.size || stat.size > max) throw Error('无效动作文件 ' + path)
        return readFileSync(path)
      }
      const pack = packSchema.parse(JSON.parse(read('motion.json', 8192).toString('utf8')))
      if (pack.id !== d.name) throw Error('动作 id 应与目录名相同 ' + d.name)
      if (!read('NOTICE.txt', 65536).toString('utf8').trim()) throw Error('动作缺少来源记录')
      const sha256 = createHash('sha256')
        .update(read(pack.file, 4 * 1024 * 1024))
        .digest('hex')
      return { ...pack, sha256 }
    })
}
export default collect()
