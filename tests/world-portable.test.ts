import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { build } from 'esbuild'
import { SpatialApplication } from '../src/composer/application'
import { buildLivingRoomScript } from '../src/composer/world-author'
import {
  packageApplication,
  packageApplicationWithResources,
  requiredWorldResources,
} from '../src/composer/portable'
import { readWorldResource, worldResourcePaths } from '../src/composer/world-resources'
import { playerTemplate } from '../tools/player'

const sofa = '/objects/forma-sofa-pbr.glb'
const guide = ['/guide/lin.fgm', '/guide/lin.png', '/guide/wardrobe.png']
const shell =
  '<meta name="forma-runtime" content="1"></head><script type="application/json" id="portable">null</script><script type="application/json" id="forma-world-resources">null</script>'
const world = (character = true) => {
  const script = buildLivingRoomScript({
    title: '客厅',
    room: { w: 5.6, d: 3.4 },
    budgetYuan: 8000,
    sofa: { name: '沙发', priceYuan: 6800 },
    ...(character ? { character: { name: '林岚' } } : {}),
  })
  return new SpatialApplication({ kind: 'script', script }).save()
}
const setGlobal = (name: string, value: unknown) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  return () =>
    previous
      ? Object.defineProperty(globalThis, name, previous)
      : Reflect.deleteProperty(globalThis, name)
}

test('packaging only embeds declared resources and rejects missing, unsafe, and incompatible inputs', () => {
  const app = world()
  assert.deepEqual(requiredWorldResources(app), [...guide, sofa].sort())
  assert.throws(() => packageApplication(app, shell), /缺少资源/)
  const bytes = Object.fromEntries(
    requiredWorldResources(app).map((path) => [path, new Uint8Array([1, 2, 3])]),
  )
  assert.throws(
    () => packageApplication(app, shell.replace('id="forma-world-resources"', 'id="missing"'), bytes),
    /不支持内嵌资源/,
  )
  const output = packageApplication(app, shell, bytes)
  const data = JSON.parse(output.match(/id="forma-world-resources">([^<]*)<\/script>/)![1])
  assert.deepEqual(Object.keys(data), [...guide, sofa].sort())
  assert.equal(data[sofa], 'AQID')
  assert.ok(!output.includes('/objects/forma-console-v1.glb'))
  const bad = structuredClone(app)
  if (bad.project.kind !== 'script') throw Error('fixture')
  bad.project.script.definition.catalogue[0].appearance!.assetUrl = '/objects/not-allowed.glb'
  assert.throws(() => requiredWorldResources(bad), /不支持的本机资源/)
  const plain = world(false)
  if (plain.project.kind !== 'script') throw Error('fixture')
  delete plain.project.script.definition.catalogue[0].appearance!.assetUrl
  assert.deepEqual(requiredWorldResources(plain), [])
  assert.doesNotThrow(() =>
    packageApplication(
      plain,
      shell.replace(/<script type="application\/json" id="forma-world-resources">null<\/script>/, ''),
    ),
  )
})

test('file resource reads embedded bytes only, rejects absent and malformed data without fetching', async () => {
  let fetches = 0
  const restore = [
    setGlobal('location', { protocol: 'file:' }),
    setGlobal('document', {
      getElementById: () => ({ textContent: JSON.stringify({ [sofa]: 'AQID' }) }),
    }),
    setGlobal('fetch', () => {
      fetches++
      throw Error('unexpected network')
    }),
  ]
  try {
    assert.deepEqual(await readWorldResource(sofa), new Uint8Array([1, 2, 3]))
    await assert.rejects(readWorldResource(guide[0]), /缺少资源/)
    await assert.rejects(readWorldResource('https://example.com/evil'), /不支持/)
    assert.equal(fetches, 0)
    const badDocument = setGlobal('document', {
      getElementById: () => ({ textContent: JSON.stringify({ [sofa]: 'invalid!' }) }),
    })
    try {
      await assert.rejects(readWorldResource(sofa), /无效/)
    } finally {
      badDocument()
    }
  } finally {
    restore.reverse().forEach((undo) => undo())
  }
})

test('development uses allowlisted same-origin absolute paths, then portable file replays exact bytes', async () => {
  const app = world()
  const requested: string[] = []
  const restore = [
    setGlobal('location', {
      protocol: 'http:',
      origin: 'http://localhost:5173',
      href: 'http://localhost:5173/studio.html',
    }),
    setGlobal('fetch', async (path: string, options: RequestInit) => {
      requested.push(path)
      assert.equal(options.redirect, 'error')
      return new Response(new Uint8Array([path.length, 42]))
    }),
  ]
  try {
    const html = await packageApplicationWithResources(app, shell)
    assert.deepEqual(requested.sort(), [...guide, sofa].sort())
    const embedded = html.match(/id="forma-world-resources">([^<]*)<\/script>/)![1]
    const backLocation = setGlobal('location', { protocol: 'file:' })
    const backDocument = setGlobal('document', { getElementById: () => ({ textContent: embedded }) })
    try {
      for (const path of requested)
        assert.deepEqual(await readWorldResource(path), new Uint8Array([path.length, 42]))
    } finally {
      backDocument()
      backLocation()
    }
    await assert.rejects(readWorldResource('/objects/../secret'), /不支持/)
    assert.equal(requested.length, 4)
  } finally {
    restore.reverse().forEach((undo) => undo())
  }
})

test('resource loading rejects HTTP errors and cross-origin or redirected responses', async () => {
  const restoreLocation = setGlobal('location', {
    protocol: 'https:',
    origin: 'https://forma.local',
    href: 'https://forma.local/studio.html',
  })
  try {
    for (const response of [
      new Response(null, { status: 404 }),
      Object.defineProperty(new Response('asset'), 'url', { value: 'https://other.example/asset' }),
      Object.defineProperty(new Response('asset'), 'redirected', { value: true }),
      new Response(''),
    ]) {
      const restoreFetch = setGlobal('fetch', async () => response)
      try {
        await assert.rejects(readWorldResource(sofa), /失败|为空/)
      } finally {
        restoreFetch()
      }
    }
  } finally {
    restoreLocation()
  }
})

test('actual player template carries an empty resource marker, notices and allows blob textures', async () => {
  const template = await playerTemplate()
  assert.match(template, /id="forma-world-resources">null<\/script>/)
  assert.ok(template.includes('MIT License'))
  assert.ok(template.includes('img-src data: blob:'))
  const module = template.split('<script type="module">')[1]
  assert.match(module, /<\/script>\s*<\/body>\s*<\/html>\s*$/)
  assert.ok(!module.includes('<!--'), 'literal comment openers can swallow the closing script tag')
  assert.equal(module.match(/<\/script>/gi)?.length, 1)
  for (const path of worldResourcePaths) assert.ok((await readFile('public' + path)).length > 0)
})

test('isolated SDK command packages real declared resources and fails when one is missing', async () => {
  const parent = '.local/fable-close/pack'
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'sdk-'))
  try {
    await mkdir(join(root, 'tools'), { recursive: true })
    await mkdir(join(root, 'dist'), { recursive: true })
    await copyFile('tools/pack-app.mjs', join(root, 'tools/pack-app.mjs'))
    const compiled = await build({
      entryPoints: ['src/composer/index.ts'],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
      target: 'es2022',
      logLevel: 'silent',
    })
    await writeFile(join(root, 'dist/composer.mjs'), compiled.outputFiles[0].contents)
    await writeFile(join(root, 'dist/forma-runtime.html'), await playerTemplate())
    const archive = world()
    await writeFile(join(root, 'world.json'), JSON.stringify(archive))
    for (const path of requiredWorldResources(archive)) {
      const destination = join(root, 'dist', path)
      await mkdir(join(destination, '..'), { recursive: true })
      await copyFile('public' + path, destination)
    }
    const command = join(root, 'tools/pack-app.mjs')
    const output = execFileSync(process.execPath, [command, join(root, 'world.json')], {
      maxBuffer: 20_000_000,
      encoding: 'utf8',
    })
    const embedded = JSON.parse(output.match(/id="forma-world-resources">([^<]*)<\/script>/)![1])
    for (const path of requiredWorldResources(archive))
      assert.deepEqual(Buffer.from(embedded[path], 'base64'), await readFile('public' + path))
    assert.ok(output.includes('MIT License'))
    await rm(join(root, 'dist', sofa))
    assert.throws(() =>
      execFileSync(process.execPath, [command, join(root, 'world.json')], { stdio: 'pipe' }),
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
