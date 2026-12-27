import assert from 'node:assert/strict'
import test from 'node:test'
import island from '../examples/habitat/island-beacon.world.json'
import { publicHub, createWorldCompiler } from '../tools/world-compiler'
import { AssetHub, assetPackage, localStore, type AssetStoreProvider } from '../src/assets-hub/store'
import { localEntry, assetLoader, placeAsset } from '../src/assets-hub/objects'
import { parseWorldIR } from '../src/world-ir/ir'
import { assembleAssets } from '../src/world-ir/compiler'
import { openHabitat, saveHabitat, triggerTransfer, editHabitat } from '../src/composer/habitat-session'
import { habitatSource, readHabitat, widgetRule } from '../src/composer/habitat'
import { ruleActive } from '../src/composer/behavior'

const uri = 'asset://forma/beacon-lamp@1'
const github = publicHub.provider(uri)

function browserStorage() {
  const records = new Map<string, string>()
  const storage: Storage = {
    get length() {
      return records.size
    },
    key: (i) => [...records.keys()][i] ?? null,
    getItem: (k) => records.get(k) ?? null,
    setItem: (k, v) => {
      records.set(k, v)
    },
    removeItem: (k) => {
      records.delete(k)
    },
    clear: () => records.clear(),
  }
  return () => storage
}

test('a store can serve a new namespace or replace GitHub behind the same URI', async () => {
  const hub = new AssetHub([github, localStore(browserStorage())])
  const [lamp] = await hub.search('航标灯')
  assert.equal(lamp.uri, uri)
  assert.equal((await hub.resolve(uri))?.capabilities.rule?.metric, 'spent')
  const pro: AssetStoreProvider = {
    id: 'studio',
    title: 'Demo',
    search: async () => [lamp],
    resolve: async (id) => ({ ...lamp, uri: id }),
    fetch: async (id) => ({
      ...(await github.fetch(uri)),
      uri: id,
      title: { zh: '工作室灯', en: 'Studio' },
    }),
  }
  hub.use(pro)
  assert.equal((await hub.fetch('asset://studio/lamp@1')).title.zh, '工作室灯')
  hub.use(pro, 'forma')
  assert.equal((await hub.fetch(uri)).title.zh, '工作室灯')
  await assert.rejects(hub.fetch('asset://forma/../item@1'))
  hub.use({ ...pro, fetch: async () => ({ ...lamp, uri: 'asset://studio/other@1' }) }, 'forma')
  await assert.rejects(hub.fetch(uri), /不同的 URI/)
})

test('a seven-object world resolves three models once, including the portable archive and undo', async () => {
  const fetched: string[] = []
  const hub = new AssetHub([
    {
      ...github,
      fetch: async (u) => {
        fetched.push(u)
        return github.fetch(u)
      },
    },
  ])
  const result = await createWorldCompiler({
    hub,
    compile: async () => {
      throw Error('unexpected native job')
    },
  }).compile(island)
  assert.equal(result.assets.meshes.length, 3)
  assert.equal(fetched.length, 3)
  assert.equal(result.spec.widgets!.filter((w) => w.shared?.from === 'cup1').length, 4)
  assert.ok(!habitatSource(result.spec).includes('v1.'))
  const { session, skin } = openHabitat(result.spec)
  const lamp = result.spec.widgets!.find((w) => w.asset === uri)!
  const active = () =>
    ruleActive(widgetRule(lamp, result.spec.widgets)!, readHabitat(session.current).facts)
  for (let i = 1; i <= 5; i++) {
    assert.ok(triggerTransfer(session, 'teapot'))
    assert.equal(active(), i === 5)
  }
  session.undo()
  assert.equal(active(), false)
  const pack = saveHabitat(session, skin)
  assert.equal(Object.keys(pack.models!).length, 3)
  assert.equal(JSON.stringify(pack.app).includes('v1.'), false)
  const restored = openHabitat(JSON.parse(JSON.stringify(pack))).session
  assert.equal(readHabitat(restored.current).facts.cup4_level, 1)
  assert.equal(readHabitat(restored.current).facts.cup5_level, 0)
  assert.ok(triggerTransfer(restored, 'teapot'))
  assert.equal(readHabitat(restored.current).environment.lampGlow, 1)
})

test('a local package keeps the edited lamp and can be rebound in another world', async () => {
  const storage = browserStorage()
  const initial = await assembleAssets(parseWorldIR(island), publicHub)
  const entry = localEntry(initial.spec, 'beacon', await publicHub.resolve(uri))
  await localStore(storage).register(entry)
  const hub = new AssetHub([github, localStore(storage)])
  const [saved] = await hub.search('cup5_level')
  assert.equal(saved.uri, entry.uri)
  assert.equal(
    assetPackage.parse({ version: 'forma.asset.v1', entry: saved }).entry.capabilities.rule?.when,
    'cup5_level >= 1',
  )
  const focus = { kind: 'asset', asset: 'asset://forma/focus-dial@1', id: 'focus', position: [-0.5, 0] }
  const ir = parseWorldIR({
    ...island,
    world: { ...island.world, skin: 'jiangnan-study' },
    objects: [focus],
    laws: [],
  })
  const { session } = openHabitat((await assembleAssets(ir, hub)).spec)
  const loaded = await assetLoader(hub)(saved.uri)
  assert.throws(() => editHabitat(session, (s) => placeAsset(s, loaded)), /未声明/)
  const rule = {
    ...saved.capabilities.rule!,
    metric: 'focus_minutes',
    threshold: 25,
    when: 'focus_minutes >= 25',
  }
  editHabitat(session, (s) => placeAsset(s, loaded, rule))
  assert.equal(ruleActive(rule, readHabitat(session.current).facts), true)
  assert.equal(readHabitat(session.current).spec.widgets?.at(-1)?.asset, saved.uri)
  assert.ok(session.undo())
  assert.equal(readHabitat(session.current).spec.widgets?.length, 1)
})
