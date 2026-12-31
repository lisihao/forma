/** Offline, read-only presentation of a selected Forma assembly.
 * node --import tsx tools/design/compact.mjs source.html tiny.html [widget-id] */
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { restoreAssemblyConfigs } from '../../src/composer/assembly-archive.ts'
import { assemblySchema, compileAssembly } from '../../src/composer/assembly.ts'
import { sourcePath, wasmPath } from '../../plugins/material-matsynth/kernel.ts'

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
const config = assemblySchema.parse(widget.config)
if (!compileAssembly(config).progress) throw Error('没有可见的装配步骤')
if (typeof widget.id !== 'string' || typeof widget.title !== 'string') throw Error('物件缺少身份或名称')
const spec = { id: widget.id, title: widget.title, config }
const bundle = await build({
  entryPoints: ['src/habitat/assembly-view.ts'],
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  bundle: true,
  minify: true,
  write: false,
  legalComments: 'inline',
  define: { 'import.meta.env.DEV': 'false' },
})
const pack = (bytes) => gzipSync(bytes, { level: 9 }).toString('base64')
const js = pack(bundle.outputFiles[0].contents)
const wasm = await readFile('public' + wasmPath),
  src = await readFile('public' + sourcePath)
const resources = {
  [wasmPath]: 'gzip:' + wasm.length + ':' + pack(wasm),
  [sourcePath]: src.toString('base64'),
}
const notices = await Promise.all(
  [
    'LICENSE',
    'node_modules/three/LICENSE',
    'node_modules/zod/LICENSE',
    'third_party/matsynth/LICENSE-MPL-2.0',
  ].map((file) => readFile(file, 'utf8')),
)
const safe = (object) => JSON.stringify(object).replaceAll('<', '\\u003c')
const shell = await readFile('src/habitat/assembly-view.html', 'utf8')
const filled = shell.replace(
  /@@(resources|assembly|source|notices|runtime)@@/g,
  (_, key) =>
    ({
      resources: safe(resources),
      assembly: safe(spec),
      source: sourcePath,
      notices: safe(notices),
      runtime: js,
    })[key],
)
await writeFile(output, filled, { flag: 'wx' })
console.log(output, Buffer.byteLength(filled), 'B')
