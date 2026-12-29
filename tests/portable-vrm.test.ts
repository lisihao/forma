import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recoverPortableVrm, vrmExportSizes, withStockVrm } from '../src/habitat/portable-vrm'

import { encodeResource, resourceEncodingTag } from '../src/composer/resource-encoding'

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
    assert.equal(
      Buffer.byteLength(result) - Buffer.byteLength(template),
      vrmExportSizes(template, bytes, bytes).stock,
    )
    assert.match(
      result,
      /<script type="application\/json" id="forma-stock-vrm">"[A-Za-z0-9+/=]+"<\/script><\/head>/,
    )
    assert.throws(() => withStockVrm(result, bytes), /内置 VRM/)
  }
  assert.throws(() => withStockVrm('<head></head></head>', new Uint8Array([1])))
  assert.throws(() => vrmExportSizes(template, new Uint8Array(), new Uint8Array()))
  assert.throws(() => withStockVrm(template, new Uint8Array()))
})

test('a historic player with no stock slot is left untouched', async () => {
  const p = player(base64('stock'), { [path]: base64('selected') })
  p.slot.remove()
  const before = p.resources.textContent
  assert.equal(await recoverPortableVrm(p.doc, path), undefined)
  assert.equal(p.resources.textContent, before)
  assert.equal(p.meter(), '')
})

test('reopening restores built-in bytes and returns the selected local VRM for validation', async () => {
  const stock = base64('built-in-original')
  const selected = base64('private-model-data')
  const p = player(stock, { [path]: selected, '/another<&>': base64('other') })
  const file = (await recoverPortableVrm(p.doc, path))!
  assert.equal(file.name, 'companion.vrm')
  assert.equal(await fileBytes(file), 'private-model-data')
  assert.equal(p.present(), false)
  assert.deepEqual(JSON.parse(p.resources.textContent), {
    [path]: stock,
    '/another<&>': base64('other'),
  })
  assert.match(p.resources.textContent, /\\u003c/)
  assert.equal(Number(p.meter()), Buffer.byteLength(p.resources.textContent))
  assert.equal(await recoverPortableVrm(p.doc, path), undefined)
  // A second export of the resource dictionary no longer contains the user's file.
  assert.ok(!p.resources.textContent.includes(selected))
})

test('malformed resource bodies fail before changing the player', async () => {
  for (const stock of ['', 'gzip:600:YWJj', 'Zg', '####', 'Zg=A', 'YR==', 1, null, []]) {
    const p = player(stock, { [path]: base64('selected') })
    const before = p.resources.textContent
    await assert.rejects(recoverPortableVrm(p.doc, path))
    assert.equal(p.resources.textContent, before)
    assert.equal(p.present(), true)
    assert.equal(p.meter(), '')
  }
  for (const contents of [{}, { [path]: 'bad!' }, { [path]: 'gzip:600:YWJj' }, [], null]) {
    const p = player(base64('stock'), contents)
    const before = p.resources.textContent
    await assert.rejects(recoverPortableVrm(p.doc, path))
    assert.equal(p.resources.textContent, before)
    assert.equal(p.present(), true)
    assert.equal(p.meter(), '')
  }
})

test('duplicate or invalid marker nodes are rejected before editing anything', async () => {
  const p = player(base64('stock'), { [path]: base64('selected') })
  const actual = p.doc.querySelectorAll.bind(p.doc)
  p.doc.querySelectorAll = ((selector: string) => {
    const nodes = actual(selector)
    return selector.includes('forma-stock-vrm') ? [nodes[0], nodes[0]] : nodes
  }) as Document['querySelectorAll']
  await assert.rejects(recoverPortableVrm(p.doc, path), /声明无效/)
  assert.equal(p.present(), true)
  assert.equal(JSON.parse(p.resources.textContent)[path], base64('selected'))
})

test('a compressed local VRM restores only the stock entry and its base meter on reopen', async () => {
  const template = '<head>' + resourceEncodingTag + '</head>'
  const stock = Buffer.from('stock model '.repeat(300))
  const local = Buffer.from('private mesh '.repeat(900))
  const packed = withStockVrm(template, stock)
  const backup = JSON.parse(packed.match(/id="forma-stock-vrm">([^<]+)</)![1])
  const selected = encodeResource(local, true)
  assert.match(backup, /^gzip:/)
  assert.match(selected, /^gzip:/)
  const sizes = vrmExportSizes(template, stock, local)
  assert.equal(sizes.stock, Buffer.byteLength(packed) - Buffer.byteLength(template))
  assert.equal(sizes.delta, selected.length - backup.length)

  const p = player(backup, {
    [path]: selected,
    '/plugins/actor-anime-code/pilot.glb': 'AQID',
    'asset://nvidia-simready/example': 'BAUG',
  })
  const file = (await recoverPortableVrm(p.doc, path))!
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), local)
  assert.equal(JSON.parse(p.resources.textContent)[path], backup)
  assert.equal(Number(p.meter()), Buffer.byteLength(JSON.stringify({ [path]: backup })))
  assert.ok(!p.resources.textContent.includes(selected))
  assert.equal(p.present(), false)
})
