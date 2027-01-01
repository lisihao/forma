import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import personal from '../examples/habitat/personal-study.json'
import catalog from '../src/motion/catalog.json'
import { pilotResources } from '../plugins/actor-anime-code/resources'
import { plugins } from '../src/plugins/catalog'
import { habitatResourcePaths, readWorldResource } from '../src/composer/world-resources'
import {
  estimateHabitatBytes,
  habitatPlayerPaths,
  habitatRuntimeBytes,
  pilotResourceBytes,
  packageHabitat,
  packageHabitatWithResources,
} from '../src/composer/portable'
import { openHabitat, saveHabitat } from '../src/composer/habitat-session'

const paths = [
  'pilot.glb',
  'coat.webp',
  'legs.png',
  'clear.png',
  'pistol.glb',
  ...catalog.clips.map((c) => 'motion/' + c.id + '.fpm'),
  'motion/NOTICE.txt',
].map((name) => '/plugins/actor-anime-code/' + name)
const extract = (html: string) =>
  JSON.parse(html.match(/id="forma-world-resources">([^<]*)<\/script>/)![1]) as Record<string, string>

test('registered pilot only: collect, exact estimate, switch and offline missing resource', async () => {
  assert.deepEqual(pilotResources, paths)
  assert.deepEqual(plugins.actors.get('anime-code')?.resources, paths)
  const oldLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const oldFetch = globalThis.fetch
  try {
    const base = habitatResourcePaths()
    const pilot = Object.fromEntries(paths.map((path) => [path, readFileSync('public' + path)]))
    const resources = {
      ...Object.fromEntries(base.map((path, i) => [path, new Uint8Array([(i % 255) + 1, 2])])),
      ...pilot,
    }
    const baseSize = JSON.stringify(Object.fromEntries(base.map((path) => [path, 'AQI=']))).length
    const pilotSize = paths.reduce(
      (n, path) => n + JSON.stringify(path).length + 4 + 4 * Math.ceil(pilot[path].length / 3),
      0,
    )
    const runtime = `<head><meta name="forma-runtime" content="1"><meta name="forma-habitat" content="1"><meta name="forma-resource-bytes" content="${baseSize}"><meta name="forma-pilot-resource-bytes" content="${pilotSize}"></head><script type="application/json" id="portable">null</script><script type="application/json" id="forma-world-resources">null</script>`
    const make = (actor: string) => {
      const input = { ...structuredClone(personal), character: { ...personal.character, actor } }
      const { session, skin } = openHabitat(input)
      return saveHabitat(session, skin)
    }
    const pilotArchive = make('anime-code'),
      other = make('lin')
    for (const [archive, actor] of [
      [pilotArchive, 'anime-code'],
      [other, 'lin'],
    ] as const) {
      const html = packageHabitat(archive, runtime, resources)
      const extra = actor === 'anime-code' ? pilotResourceBytes(runtime) : 0
      assert.equal(
        estimateHabitatBytes(habitatRuntimeBytes(runtime) + extra, archive),
        Buffer.byteLength(html),
      )
      const embedded = extract(html)
      assert.equal(paths.filter((p) => p in embedded).length, actor === 'anime-code' ? paths.length : 0)
      if (actor === 'anime-code')
        for (const path of paths) assert.deepEqual(Buffer.from(embedded[path], 'base64'), pilot[path])
      const reopened = html
        .replace(/(id="portable">)[^<]*/, '$1null')
        .replace(/(id="forma-world-resources">)[^<]*/, '$1null')
      const reexport = packageHabitat(other, reopened, resources)
      assert.equal(
        estimateHabitatBytes(habitatRuntimeBytes(reopened), other),
        Buffer.byteLength(reexport),
      )
      assert.equal(paths.filter((p) => p in extract(reexport)).length, 0)
    }
    assert.equal(pilotResourceBytes(runtime), pilotSize)
    assert.throws(() => pilotResourceBytes(runtime.replace('forma-pilot-resource-bytes', 'other')))
    assert.equal(paths.filter((p) => habitatPlayerPaths(runtime, 'lin').includes(p)).length, 0)
    assert.throws(
      () =>
        packageHabitat(pilotArchive, runtime, Object.fromEntries(base.map((p) => [p, resources[p]]))),
      /离线应用缺少资源/,
    )
    const calls: string[] = []
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: new URL('https://example.test/'),
    })
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { getElementById: () => null },
    })
    globalThis.fetch = async (url) => {
      calls.push(String(url))
      return new Response(new Uint8Array([1]))
    }
    await packageHabitatWithResources(other, runtime)
    assert.equal(calls.filter((url) => url.includes('/actor-anime-code/')).length, 0)
    calls.length = 0
    await packageHabitatWithResources(pilotArchive, runtime)
    assert.equal(calls.filter((url) => url.includes('/actor-anime-code/')).length, paths.length)
    calls.length = 0
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: new URL('file:///old.html'),
    })
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { getElementById: () => ({ textContent: '{}' }) },
    })
    await assert.rejects(readWorldResource(paths[0]), /离线应用缺少资源/)
    await assert.rejects(packageHabitatWithResources(pilotArchive, runtime), /离线应用缺少资源/)
    assert.deepEqual(calls, [])
  } finally {
    if (oldLocation) Object.defineProperty(globalThis, 'location', oldLocation)
    else Reflect.deleteProperty(globalThis, 'location')
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument)
    else Reflect.deleteProperty(globalThis, 'document')
    globalThis.fetch = oldFetch
  }
})
