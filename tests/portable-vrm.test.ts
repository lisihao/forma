import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recoverPortableVrm, stockVrmBytes, withStockVrm } from '../src/habitat/portable-vrm'

const path = '/plugins/actor-vrm/atelier.vrm'
const base64 = (value: string) => Buffer.from(value).toString('base64')
const fileBytes = async (file: File) => Buffer.from(await file.arrayBuffer()).toString()

function player(stock: unknown, contents: unknown) {
  let present = true
  const slot = {
    tagName: 'SCRIPT',
    textContent: JSON.stringify(stock),
    getAttribute: (key: string) => (key === 'type' ? 'application/json' : null),
    remove() {
      present = false
    },
  }
  const resources = {
    tagName: 'SCRIPT',
    textContent: JSON.stringify(contents),
    getAttribute: (key: string) => (key === 'type' ? 'application/json' : null),
  }
  let length = ''
  const meter = {
    setAttribute(key: string, value: string) {
      if (key === 'content') length = value
    },
  }
  const doc = {
    querySelectorAll(selector: string) {
      if (selector === '[id="forma-stock-vrm"]') return present ? [slot] : []
      if (selector === '[id="forma-world-resources"]') return [resources]
      if (selector === 'meta[name="forma-resource-bytes"]') return [meter]
      throw Error('unexpected query ' + selector)
    },
  } as unknown as Document
  return { doc, slot, resources, meter: () => length, present: () => present }
}

test('stock slot has a precise UTF-8 estimate and rejects duplicate or malformed templates', () => {
  const template = '<html><head><title>空间</title></head><body></body></html>'
  for (const length of [1, 2, 3, 4, 255, 256, 961_287]) {
    const bytes = new Uint8Array(length).fill(247)
    const result = withStockVrm(template, bytes)
    assert.equal(Buffer.byteLength(result) - Buffer.byteLength(template), stockVrmBytes(length))
    assert.match(
      result,
      /<script type="application\/json" id="forma-stock-vrm">"[A-Za-z0-9+/=]+"<\/script><\/head>/,
    )
    assert.throws(() => withStockVrm(result, bytes), /内置 VRM/)
  }
  assert.throws(() => withStockVrm('<head></head></head>', new Uint8Array([1])))
  for (const size of [0, -1, 0.5, Infinity, 128_000_001]) assert.throws(() => stockVrmBytes(size))
})

test('a historic player with no stock slot is left untouched', () => {
  const p = player(base64('stock'), { [path]: base64('selected') })
  p.slot.remove()
  const before = p.resources.textContent
  assert.equal(recoverPortableVrm(p.doc, path), undefined)
  assert.equal(p.resources.textContent, before)
  assert.equal(p.meter(), '')
})

test('reopening restores built-in bytes and returns the selected local VRM for validation', async () => {
  const stock = base64('built-in-original')
  const selected = base64('private-model-data')
  const p = player(stock, { [path]: selected, '/another<&>': base64('other') })
  const file = recoverPortableVrm(p.doc, path)!
  assert.equal(file.name, 'companion.vrm')
  assert.equal(await fileBytes(file), 'private-model-data')
  assert.equal(p.present(), false)
  assert.deepEqual(JSON.parse(p.resources.textContent), {
    [path]: stock,
    '/another<&>': base64('other'),
  })
  assert.match(p.resources.textContent, /\\u003c/)
  assert.equal(Number(p.meter()), Buffer.byteLength(p.resources.textContent))
  assert.equal(recoverPortableVrm(p.doc, path), undefined)
  // A second export of the resource dictionary no longer contains the user's file.
  assert.ok(!p.resources.textContent.includes(selected))
})

test('malformed resource bodies fail before changing the player', () => {
  for (const stock of ['', 'Zg', '####', 'Zg=A', 'YR==', 1, null, []]) {
    const p = player(stock, { [path]: base64('selected') })
    const before = p.resources.textContent
    assert.throws(() => recoverPortableVrm(p.doc, path))
    assert.equal(p.resources.textContent, before)
    assert.equal(p.present(), true)
    assert.equal(p.meter(), '')
  }
  for (const contents of [{}, { [path]: 'bad!' }, [], null]) {
    const p = player(base64('stock'), contents)
    const before = p.resources.textContent
    assert.throws(() => recoverPortableVrm(p.doc, path))
    assert.equal(p.resources.textContent, before)
    assert.equal(p.present(), true)
    assert.equal(p.meter(), '')
  }
})

test('duplicate or invalid marker nodes are rejected before editing anything', () => {
  const p = player(base64('stock'), { [path]: base64('selected') })
  const actual = p.doc.querySelectorAll.bind(p.doc)
  p.doc.querySelectorAll = ((selector: string) => {
    const nodes = actual(selector)
    return selector.includes('forma-stock-vrm') ? [nodes[0], nodes[0]] : nodes
  }) as Document['querySelectorAll']
  assert.throws(() => recoverPortableVrm(p.doc, path), /声明无效/)
  assert.equal(p.present(), true)
  assert.equal(JSON.parse(p.resources.textContent)[path], base64('selected'))
})
