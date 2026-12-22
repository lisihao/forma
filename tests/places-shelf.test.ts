import test from 'node:test'
import assert from 'node:assert/strict'
import { Shelf } from '../src/places/storage.ts'
import { compilePlace } from '../src/places/place.ts'
import { type PlaceSpec } from '../src/places/blueprint.ts'

const spec = (title: string): PlaceSpec => ({ title, items: [] })
function storage(initial: unknown) {
  const values = new Map<string, string>([['forma:places:1:test', JSON.stringify(initial)]])
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  })
  return values
}

test('isolates unknown entries and keeps them when saving a recognized world', () => {
  const unknown = { title: 'future', capability: { version: 99 } }
  const values = storage({ version: 1, worlds: [spec('old'), unknown] })
  const seen: unknown[] = []
  const shelf = new Shelf('test', (raw) => {
    seen.push(raw)
    if ((raw as { capability?: unknown }).capability) throw Error('unknown capability')
    return compilePlace(raw)
  })
  assert.equal(seen.length, 2)
  assert.deepEqual(
    shelf.list().map((w) => w.title),
    ['old'],
  )
  assert.match(shelf.problem!, /保留/)
  shelf.put(compilePlace(spec('new')))
  const stored = JSON.parse(values.get('forma:places:1:test')!)
  assert.deepEqual(stored.worlds[0], unknown)
  assert.deepEqual(
    stored.worlds.slice(1).map((w: { title: string }) => w.title),
    ['old', 'new'],
  )
})

test('keeps all unrecognized records if the archive is full', () => {
  const unknown = Array.from({ length: 10 }, (_, version) => ({ version }))
  const values = storage({ version: 1, worlds: unknown })
  const original = values.get('forma:places:1:test')
  const shelf = new Shelf('test', () => {
    throw Error('unknown')
  })
  shelf.put(compilePlace(spec('new')))
  assert.equal(values.get('forma:places:1:test'), original)
  assert.equal(shelf.find('new')?.title, 'new')
  assert.match(shelf.problem!, /存档已满/)
})

test('reads existing version one entries with the default compiler', () => {
  storage({ version: 1, worlds: [spec('legacy')] })
  const shelf = new Shelf('test')
  assert.equal(shelf.find('legacy')?.title, 'legacy')
  assert.equal(shelf.persistent, true)
})
