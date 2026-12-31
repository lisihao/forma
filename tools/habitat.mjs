#!/usr/bin/env node
/** Same compiler as /habitat.html. Reads a declaration, snapshot, or CSV table. */
import { createReadStream } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { performance } from 'node:perf_hooks'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { extname, resolve } from 'node:path'

async function input(name, sdk) {
  const parts = []
  let size = 0
  for await (const data of name === '-' ? process.stdin : createReadStream(name)) {
    size += data.length
    if (size > 2_000_000) throw Error('声明超过 2 MB')
    parts.push(data)
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts))
  if (name !== '-' && extname(name) && extname(name).toLowerCase() !== '.json') {
    const base = JSON.parse(
      await readFile(new URL('../examples/habitat/hello-world.json', import.meta.url), 'utf8'),
    )
    return sdk.importHabitat(base, text, name)
  }
  return JSON.parse(text)
}
const commands = [
  'capabilities',
  'install',
  'describe',
  'compile',
  'inspect',
  'switch-skin',
  'diff-futures',
  'pack',
  'init',
  'serve',
  'create-plugin',
  'check-plugin',
  'assets',
]
const usage =
  'node tools/habitat.mjs <' +
  commands.join('|') +
  '> [应用.json|表格.csv|-] [皮肤]\n' +
  'node tools/habitat.mjs create-plugin <widget|world|importer|model|lens|actor> <name>\n' +
  'node tools/habitat.mjs check-plugin <dir>\n' +
  'node tools/habitat.mjs capabilities [--json]\n' +
  'node tools/habitat.mjs install sculta\n' +
  'node tools/habitat.mjs assets search <query> [--source=nvidia-simready]\n' +
  'node tools/habitat.mjs assets fetch <uri>'
async function pack(sdk, { session, skin, worldIR }) {
  const load = (p, encoding) => readFile(new URL('../dist/' + p, import.meta.url), encoding)
  const splat = sdk.readHabitat(session.current).spec.character.actor === 'splat-gnm'
  const player = await load(
    splat ? 'forma-habitat-splat-runtime.html' : 'forma-habitat-runtime.html',
    'utf8',
  )
  const archive = sdk.saveHabitat(session, skin, { worldIR })
  const assets = await Promise.all(
    sdk
      .requiredHabitatResources(archive, player)
      .filter((path) => !path.startsWith('asset://'))
      .map(async (path) => [path, await load(path.slice(1))]),
  )
  for (const [key, pin] of sdk.simreadyResources(sdk.readHabitat(session.current).spec)) {
    const { readSimreadyCache } = await import('./simready-local.mjs')
    const file = await readSimreadyCache(pin.source.split('/')[3].split('@')[0])
    if (!file || file.sha256 !== pin.sha256 || file.bytes.length !== pin.bytes)
      throw Error('请核对本机模型并运行 node tools/habitat.mjs assets fetch ' + pin.source)
    assets.push([key, file.bytes])
  }
  return sdk.packageHabitat(archive, player, Object.fromEntries(assets))
}
async function run([cmd, source, arg, ...extra]) {
  if (cmd === '--help' && !source && !arg && !extra.length) return usage + '\n'
  if (cmd === 'assets') {
    if (
      source === 'search' &&
      arg &&
      extra.length <= 1 &&
      (!extra.length || extra[0] === '--source=nvidia-simready')
    ) {
      const { tsImport } = await import('tsx/esm/api')
      const { searchAssets } = await tsImport('./assets-cli.ts', import.meta.url)
      return searchAssets(arg, extra[0] === '--source=nvidia-simready')
    }
    if (source === 'fetch' && arg && !extra.length) {
      const { useCliProxy } = await import('./simready-tree.mjs')
      useCliProxy()
      const { fetchSimready } = await import('./simready-fetch.mjs')
      const result = await fetchSimready(arg)
      if (result.conversion.status === 'failed') process.exitCode = 1
      return result
    }
    throw Error(usage)
  }
  if (cmd === 'capabilities') {
    if (arg || extra.length || (source && source !== '--json')) throw Error(usage)
    const { probeCapabilities } = await import('./capabilities.mjs')
    const results = await probeCapabilities()
    return source === '--json'
      ? results
      : results
          .map(
            (r) =>
              `${r.name}: ${r.status} | version: ${r.version ?? 'unknown'} | license: ${r.license} | path: ${r.path ?? 'none'}\n  ${r.next}`,
          )
          .join('\n') + '\n'
  }
  if (cmd === 'install') {
    if (source !== 'sculta' || arg || extra.length)
      throw Error('Usage: node tools/habitat.mjs install sculta')
    const { installSculta } = await import('./capabilities.mjs')
    return installSculta()
  }
  if (cmd === 'create-plugin') {
    if (!source || !arg || extra.length) throw Error(usage)
    const { createPlugin } = await import('./plugin-create.mjs')
    return createPlugin(source, arg)
  }
  if (cmd === 'check-plugin') {
    if (!source || arg || extra.length) throw Error(usage)
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        fileURLToPath(new URL('./plugin-check.ts', import.meta.url)),
        resolve(source),
      ],
      {
        encoding: 'utf8',
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        timeout: 45000,
        maxBuffer: 2 * 1024 * 1024,
      },
    )
    if (result.error) throw result.error
    if (result.status !== 0) throw Error(result.stderr.trim() || `plugin check exited ${result.status}`)
    return JSON.parse(result.stdout)
  }
  if (
    !commands.includes(cmd) ||
    extra.length ||
    (cmd === 'describe') !== !source ||
    (cmd === 'switch-skin') !== !!arg ||
    (['init', 'serve'].includes(cmd) && source === '-')
  )
    throw Error(usage)
  if (cmd === 'init') {
    const template = await readFile(new URL('../examples/habitat/hello-world.json', import.meta.url))
    await writeFile(source, template, { flag: 'wx' })
    return { ok: true, file: source }
  }
  const sdk = await import('../dist/composer.mjs')
  if (cmd === 'describe') {
    const schema = sdk.describeHabitat()
    return {
      protocol: 'forma.habitat/1',
      usage,
      commands,
      inputs: [
        'HabitatSpec',
        'forma.habitat/1',
        'forma.world.v1 (assets and widgets)',
        'CSV, TSV or Markdown file',
      ],
      examples: [
        'hello-world',
        'personal-study',
        'studio-ops',
        'sprint-board',
        'cafe-day',
        'focus-desk',
        'forged-desk',
      ].map((id) => 'examples/habitat/' + id + '.json'),
      skins: schema.skins,
      cameras: schema.cameras,
      schema,
      offline: 'pack writes a single HTML document to stdout',
    }
  }
  async function read() {
    const data = await input(source, sdk)
    if (data?.version !== 'forma.world.v1') return sdk.openHabitat(data)
    const store = sdk.githubStore(async (path) =>
      JSON.parse(await readFile(new URL('../dist' + path, import.meta.url), 'utf8')),
    )
    const ir = sdk.parseWorldIR(data)
    const stores = [store]
    if (ir.objects.some((o) => o.kind === 'asset' && o.asset.startsWith('asset://nvidia-simready/'))) {
      const { readSimreadyCache } = await import('./simready-local.mjs')
      stores.push({ ...sdk.simreadyStore(), readSimready: readSimreadyCache })
    }
    const { spec } = await sdk.assembleAssets(ir, new sdk.AssetHub(stores))
    return { ...sdk.openHabitat(spec), worldIR: ir }
  }
  const start = performance.now()
  const opened = await read()
  const { session, skin } = opened
  if (cmd === 'serve') {
    // Validate all resources before advertising the address. Reload source on refresh.
    await pack(sdk, opened)
    const server = createServer(async (req, res) => {
      if (req.method !== 'GET' || req.url?.split('?')[0] !== '/') {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found')
        return
      }
      try {
        const html = await pack(sdk, await read())
        res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
          .end(html)
      } catch (e) {
        res
          .writeHead(500, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
          .end(e instanceof Error ? e.message : String(e))
      }
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    process.stdout.write(`http://127.0.0.1:${server.address().port}/\n`)
    return
  }
  const v = sdk.readHabitat(session.current)
  if (cmd === 'compile') return sdk.compileHabitat(v.spec)
  if (cmd === 'switch-skin') {
    if (!sdk.describeHabitat().skins.includes(arg)) throw Error('未知皮肤')
    if (opened.worldIR) opened.worldIR.world.skin = arg === 'modern-studio' ? 'modern-atelier' : arg
    return sdk.saveHabitat(session, arg, { worldIR: opened.worldIR })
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
  return pack(sdk, opened)
}
try {
  const result = await run(process.argv.slice(2))
  if (result !== undefined)
    process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result, null, 2) + '\n')
} catch (e) {
  process.stderr.write(
    JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }) + '\n',
  )
  process.exitCode = 1
}
