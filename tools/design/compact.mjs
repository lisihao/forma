/** Offline, read-only presentation of a selected Forma assembly.
 * node --import tsx tools/design/compact.mjs source.html tiny.html [widget-id] */
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { compactRuntime } from './compact-runtime.ts'
import { restoreAssemblyConfigs } from '../../src/composer/assembly-archive.ts'
import { fillCompact } from '../../src/composer/compact-delivery.ts'

const [input, output, selected] = process.argv.slice(2)
if (!input || !output || resolve(input) === resolve(output))
  throw Error('请指定输入的 Forma HTML 和不同的输出文件。')
const html = await readFile(input, 'utf8')
const data = JSON.parse(html.match(/<script\b[^>]*\bid="portable">([^<]+)<\/script>/)?.[1] ?? 'null')
if (data?.format !== 'forma.habitat/1') throw Error('请使用当前 Forma 导出的离线文件')
restoreAssemblyConfigs(data.app, data.worldIR)
const objects = data.app?.project?.plan?.habitat?.widgets?.filter(
  (w) => w.type === 'assembly' && (!selected || w.id === selected),
)
if (objects?.length !== 1 || objects[0].shared) throw Error('请指定一个具有独立设计的装配物件。')
const widget = objects[0]
const filled = fillCompact(await compactRuntime(), widget)
await writeFile(output, filled, { flag: 'wx' })
console.log(output, Buffer.byteLength(filled), 'B')
