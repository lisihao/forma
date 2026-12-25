#!/usr/bin/env node
/** Same compiler as /habitat.html. Reads one declaration or portable snapshot. */
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'

async function input(name) {
  const parts = []
  let size = 0
  for await (const data of name === '-' ? process.stdin : createReadStream(name)) {
    size += data.length
    if (size > 2_000_000) throw Error('声明超过 2 MB')
    parts.push(data)
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)))
}
const commands = ['describe', 'compile', 'inspect', 'switch-skin', 'diff-futures', 'pack']
async function run([cmd, source, arg, ...extra]) {
  const usage = 'node tools/habitat.mjs <' + commands.join('|') + '> [应用.json|-] [皮肤]'
  if (
    !commands.includes(cmd) ||
    extra.length ||
    (cmd === 'describe') !== !source ||
    (cmd === 'switch-skin') !== !!arg
  )
    throw Error(usage)
  const sdk = await import('../dist/composer.mjs')
  if (cmd === 'describe')
    return {
      protocol: 'forma.habitat/1',
      usage,
      commands,
      inputs: ['HabitatSpec', 'forma.habitat/1'],
      examples: ['personal-study', 'studio-ops', 'sprint-board', 'cafe-day'].map(
        (id) => 'examples/habitat/' + id + '.json',
      ),
      skins: ['jiangnan-study', 'modern-studio'],
      schema: sdk.describeHabitat(),
      offline: 'pack writes a single HTML document to stdout',
    }
  const raw = await input(source),
    start = performance.now()
  const { session, skin } = sdk.openHabitat(raw)
  const v = sdk.readHabitat(session.current)
  if (cmd === 'compile') return sdk.compileHabitat(v.spec)
  if (cmd === 'switch-skin') {
    if (!['jiangnan-study', 'modern-studio'].includes(arg)) throw Error('未知皮肤')
    return sdk.saveHabitat(session, arg)
  }
  if (cmd === 'diff-futures') return new sdk.FutureBranchController(session).inspect()
  if (cmd === 'inspect')
    return {
      title: v.spec.meta.title,
      skin,
      facts: v.facts,
      measure: sdk.measureOf(v.spec),
      camera: v.spec.meta.camera ?? 'handheld-real',
      environment: v.environment,
      character: v.line,
      links: v.links,
      lines: sdk.habitatSource(v.spec).split('\n').length,
      tokens: { input: 0, output: 0 },
      ms: performance.now() - start,
    }
  const load = (p, encoding) => readFile(new URL('../dist/' + p, import.meta.url), encoding)
  const assets = await Promise.all(
    sdk.habitatPaths.map(async (path) => [path, await load(path.slice(1))]),
  )
  return sdk.packageHabitat(
    sdk.saveHabitat(session, skin),
    await load('forma-habitat-runtime.html', 'utf8'),
    Object.fromEntries(assets),
  )
}
try {
  const result = await run(process.argv.slice(2))
  process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result, null, 2) + '\n')
} catch (e) {
  process.stderr.write(
    JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }) + '\n',
  )
  process.exitCode = 1
}
