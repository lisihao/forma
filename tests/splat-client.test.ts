import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateSplatCompanion } from '../src/habitat/splat-client'

const photo = new File(['photo'], 'picture.png', { type: 'image/png' })
const signal = new AbortController().signal

test('sends one photo with bearer auth and returns SPZ and rig', async () => {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async (input, init) => {
    calls++
    assert.equal(String(input), 'https://worker.example/api/generate-splat-companion')
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer secret')
    assert.equal(init?.body, photo)
    assert.equal(init?.redirect, 'error')
    assert.equal(init?.credentials, 'omit')
    return new Response(JSON.stringify({ spz: btoa('fake-spz'), rig: { fake: true } }), { status: 200 })
  }
  try {
    const result = await generateSplatCompanion({
      url: 'https://worker.example',
      token: 'secret',
      photo,
      signal,
    })
    assert.equal(await result.file.text(), 'fake-spz')
    assert.deepEqual(result.rig, { fake: true })
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = original
  }
})

test('rejects insecure or malformed requests and does not retry failure', async () => {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return new Response('', { status: 502 })
  }
  try {
    await assert.rejects(
      generateSplatCompanion({ url: 'http://worker.example', token: 'secret', photo, signal }),
      /HTTPS/,
    )
    await assert.rejects(
      generateSplatCompanion({ url: 'https://worker.example/other', token: 'secret', photo, signal }),
      /endpoint/,
    )
    await assert.rejects(
      generateSplatCompanion({
        url: 'http://localhost:8765/api/generate-splat-companion',
        token: 'secret',
        photo,
        signal,
      }),
      /502/,
    )
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = original
  }
})

test('rejects invalid input before any network call and bounds worker responses', async () => {
  const original = globalThis.fetch
  const options = { url: 'https://example.invalid', token: 'test-only', photo, signal }
  let calls = 0
  let next = () => new Response('')
  globalThis.fetch = async () => {
    calls++
    return next()
  }
  try {
    for (const bad of [
      { token: 'bad\nvalue' },
      { url: 'https://host.example?secret=1' },
      { url: 'https://user@host.example' },
      { photo: new File([], 'empty.png', { type: 'image/png' }) },
      { photo: new File(['png'], 'file.txt') },
      {
        photo: new File([new Uint8Array(12 * 1024 * 1024 + 1)], 'oversize.png', { type: 'image/png' }),
      },
    ])
      await assert.rejects(generateSplatCompanion({ ...options, ...bad }))
    assert.equal(calls, 0)
    next = () => new Response('{"spz":"%%%"}')
    await assert.rejects(generateSplatCompanion(options), /编码/)
    next = () => new Response('not JSON')
    await assert.rejects(generateSplatCompanion(options), /格式/)
    next = () => new Response('{}', { headers: { 'Content-Length': '300000000' } })
    await assert.rejects(generateSplatCompanion(options), /过大/)
    next = () => new Response(null)
    await assert.rejects(generateSplatCompanion(options), /空内容/)
    assert.equal(calls, 4)
  } finally {
    globalThis.fetch = original
  }
})
