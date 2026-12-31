import studio from '../examples/design/coastal.json'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { designMiddleware } from '../tools/design/middleware'
import { analyzePhoto } from '../tools/design/inference'
import { compilePhotoDesign, photoResult } from '../src/world-ir/photo-design'
import { readHabitat } from '../src/composer/habitat'
import { openHabitat, saveHabitat } from '../src/composer/habitat-session'
import { componentSnapshot } from '../src/world-query/components'
import { previewAssembly } from '../src/world-planner/assembly'
import { liveWorldIR } from '../src/world-ir/source'
import { inspectArchive, referenceCases } from '../tools/acceptance/forma-first'

const result = photoResult.parse({
  proposer: 'manual',
  elapsedMs: 0,
  vision: false,
  usage: null,
  plan: {
    title: 'private subject',
    observation: 'private observation',
    uncertainty: 'private assumption',
    stand: 'oval',
    depthPercent: 25,
    finish: 'stone',
    tone: 'charcoal',
    angle: 10,
  },
  depth: {
    width: 16,
    height: 16,
    coverage: 1,
    field: Buffer.alloc(256, 150).toString('base64'),
    texture: 'UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
    inferenceMs: 1,
    elapsedMs: 2,
  },
})
test('the design uses normal World IR, actions and archive without exporting mail or a private transcript', async () => {
  const before = JSON.stringify(studio)
  const generated = await compilePhotoDesign(studio, result, { ...result.plan, height: 26 })
  assert.equal(generated.receipt.ai, null)
  const { session, skin } = openHabitat(generated.spec)
  const state = () => readHabitat(session.current).spec
  const read = () => componentSnapshot(state()).entities.find((e) => e.id === 'workpiece')!.state
  assert.equal(read().height, 26)
  const edit = previewAssembly(
    session,
    'workpiece',
    '主体高度改为 310 毫米，厚度比例改为 22%，展示转角改为 -15 度',
  )
  assert.equal(read().height, 26)
  edit.accept()
  assert.equal(read().height, 31)
  assert.equal(read().depth, 22)
  assert.equal(read().angle, -15)
  assert.throws(() => previewAssembly(session, 'workpiece', '主体高度改为 200 米'))
  assert.ok(session.undo())
  assert.equal(read().height, 26)
  assert.ok(session.redo())
  const archive = saveHabitat(session, skin, { worldIR: liveWorldIR(generated.ir, state(), skin) })
  assert.ok(!JSON.stringify(archive).includes('private'))
  const restored = openHabitat(archive)
  // A legitimate Forma relief archive must never pass as the full original.
  const html = '<script type="application/json" id="portable">' + JSON.stringify(archive) + '</script>'
  assert.throws(() => inspectArchive(referenceCases[0], html), /unverified source asset/)
  assert.deepEqual(readHabitat(restored.session.current).spec.widgets, state().widgets)
  assert.deepEqual(restored.worldIR!.objects[0].kind, 'widget')
  assert.equal(JSON.stringify(studio), before)
})
test('the analyzer refuses missing approval, a forged data header and over-budget input before inference', async () => {
  const abort = new AbortController()
  const input = { image: Buffer.alloc(32, 1).toString('base64'), brief: 'hello', planner: 'apple' }
  await assert.rejects(analyzePhoto(input, abort.signal), /确认/)
  await assert.rejects(analyzePhoto({ ...input, approved: true }, abort.signal), /有效/)
  await assert.rejects(
    analyzePhoto({ ...input, approved: true, brief: '0'.repeat(601) }, abort.signal),
    /确认/,
  )
})
test('mail selection is per tab, same-origin only and revocable; attachments need explicit approval', async (t) => {
  const calls: string[] = []
  const handler = designMiddleware({
    mail: async (args) => {
      if (args.includes('search')) {
        calls.push('search')
        return JSON.stringify({ messages: [{ id: 'm', from: 'sender', subject: 'sample' }] })
      }
      calls.push('get')
      return JSON.stringify({
        message: {
          id: 'm',
          payload: {
            parts: [
              {
                mimeType: 'image/png',
                filename: 'private.png',
                body: { attachmentId: 'private-source-id', size: 20 },
              },
            ],
          },
        },
      })
    },
  })
  const server = createServer((req, res) => handler(req, res, () => res.end()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = 'http://127.0.0.1:' + address.port
  const first = randomUUID()
  const send = (data: object, session: string = first, origin = url) =>
    fetch(url + '/api/design', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin, 'X-Forma-Selection': session },
      body: JSON.stringify(data),
    })
  const search = { op: 'search', query: 'subject:sample' }
  assert.equal((await send(search, first, 'https://outside.invalid')).status, 403)
  assert.equal((await send({ op: 'status' })).status, 200)
  assert.deepEqual(calls, [])
  const response = await send(search)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.status, 200)
  const pick = { op: 'images', message: 'm' }
  assert.equal((await send(pick, randomUUID())).status, 409)
  const list = await (await send(pick)).json()
  assert.equal(list.length, 1)
  assert.ok(!JSON.stringify(list).includes('private-source-id'))
  const read = { op: 'attachment', message: 'm', image: list[0].id }
  assert.equal((await send(read)).status, 400)
  await send({ op: 'forget' })
  assert.equal((await send({ ...read, approved: true })).status, 409)
  assert.deepEqual(calls, ['search', 'get'])
})
