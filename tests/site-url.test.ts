import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasLocalBackend, siteResource } from '../src/site-url'
import { readWorldResource } from '../src/composer/world-resources'

function withLocation(href: string) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL(href) })
  return () =>
    previous
      ? Object.defineProperty(globalThis, 'location', previous)
      : Reflect.deleteProperty(globalThis, 'location')
}

test('site assets resolve from root or prefixed page without changing registered keys', async () => {
  for (const [page, expected, backend] of [
    ['http://localhost:5173/studio.html', '/objects/forma-sofa-pbr.glb', true],
    ['https://example.org/forma/studio.html', '/forma/objects/forma-sofa-pbr.glb', false],
    ['file:///tmp/studio.html', '/tmp/objects/forma-sofa-pbr.glb', false],
  ] as const) {
    const restore = withLocation(page)
    try {
      assert.equal(siteResource('/objects/forma-sofa-pbr.glb'), expected)
      assert.equal(siteResource('data:image/png;base64,AA=='), 'data:image/png;base64,AA==')
      assert.equal(hasLocalBackend(), backend)
    } finally {
      restore()
    }
  }
  const restore = withLocation('https://example.org/forma/studio.html')
  const fetchBefore = globalThis.fetch
  try {
    globalThis.fetch = (async (url: string | URL | Request) => {
      assert.equal(url, '/forma/objects/forma-sofa-pbr.glb')
      return new Response(new Uint8Array([1]))
    }) as typeof fetch
    assert.deepEqual(await readWorldResource('/objects/forma-sofa-pbr.glb'), new Uint8Array([1]))
  } finally {
    globalThis.fetch = fetchBefore
    restore()
  }
})

test('static prefix avoids automatic model availability requests', async () => {
  const { deviceBridge } = await import('../src/lab/intent')
  const { applePlanner } = await import('../src/places/intent')
  const restore = withLocation('https://example.org/forma/lab.html')
  const fetchBefore = globalThis.fetch
  let requests = 0
  try {
    globalThis.fetch = (async () => {
      requests++
      throw Error('unexpected request')
    }) as typeof fetch
    assert.equal(await deviceBridge().status(), false)
    assert.equal(await applePlanner.available(), false)
    await assert.rejects(deviceBridge().derive('test'), /本机服务不可用/)
    assert.equal(requests, 0)
  } finally {
    globalThis.fetch = fetchBefore
    restore()
  }
})
