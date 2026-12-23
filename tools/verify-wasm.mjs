import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function verifyWasm(path = 'public/forma.wasm') {
  const bytes = readFileSync(path)
  const forbidden = [process.cwd(), homedir()].filter((p) => p.length > 3)
  if (
    forbidden.some((p) => bytes.includes(p)) ||
    /\/(?:Users|home)\/[^/]+\/|[A-Z]:\\Users\\[^\\]+\\/i.test(bytes.toString('latin1'))
  )
    throw Error('Renderer includes a local build path. Rebuild using npm run wasm.')
  const module = new WebAssembly.Module(bytes)
  const names = new Set(WebAssembly.Module.exports(module).map((x) => x.name))
  for (const key of [
    'places_band',
    'places_mesh',
    'places_ground',
    'places_contact_ground',
    'places_view_lit',
    'make_interior',
    'drop_interior',
    'draw_interior',
  ]) {
    if (!names.has(key)) throw Error('Missing renderer export ' + key)
  }
  return bytes.length
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(
    'Verified WebAssembly exports and build paths (' + verifyWasm(process.argv[2]) + ' bytes)',
  )
}
