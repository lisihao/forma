import { readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { sourcePath, wasmPath } from '../../plugins/material-matsynth/kernel.ts'

// One shell for CLI and browser. Blueprint injection is local to the author;
// no world, photo, or design is posted to the host to produce a handoff.
export async function compactRuntime() {
  const bundle = await build({
    entryPoints: ['src/habitat/assembly-view.ts'],
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    bundle: true,
    minify: true,
    write: false,
    legalComments: 'inline',
    define: { 'import.meta.env.DEV': 'false', __FORMA_COMPACT_VIEW__: 'true' },
  })
  const pack = (bytes: Uint8Array) => gzipSync(bytes, { level: 9 }).toString('base64')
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
  const safe = (object: unknown) => JSON.stringify(object).replaceAll('<', '\\u003c')
  const shell = await readFile('src/habitat/assembly-view.html', 'utf8')
  return shell.replace(
    /@@(resources|assembly|source|notices|runtime)@@/g,
    (_, key: 'resources' | 'assembly' | 'source' | 'notices' | 'runtime') =>
      ({
        resources: safe(resources),
        assembly: '@@assembly@@',
        source: sourcePath,
        notices: safe(notices),
        runtime: js,
      })[key]!,
  )
}
