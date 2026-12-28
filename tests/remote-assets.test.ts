import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { discoverRemoteAssets, remoteFile } from '../src/habitat/remote-assets'

const originalFetch = globalThis.fetch
const signal = new AbortController().signal
afterEach(() => {
  globalThis.fetch = originalFetch
})
function response(value: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(value), { status, headers })
}

test('normalizes supported file links without fetching and rejects credentials or unsupported JSON', async () => {
  globalThis.fetch = (() => {
    throw new Error('unexpected fetch')
  }) as typeof fetch
  assert.deepEqual(remoteFile('https://github.com/a/b/blob/main/a%20b.ply'), {
    url: 'https://raw.githubusercontent.com/a/b/main/a%20b.ply',
    path: 'a b.ply',
    kind: 'ply',
  })
  assert.equal(
    remoteFile('https://huggingface.co/datasets/a/b/blob/main/splat-rig.json').url,
    'https://huggingface.co/datasets/a/b/resolve/main/splat-rig.json',
  )
  assert.equal(remoteFile('https://huggingface.co/spaces/a/b/resolve/main/scene.glb').kind, 'glb')
  assert.equal((await discoverRemoteAssets('https://cdn.example/a.spz', signal)).repository, false)
  assert.throws(() => remoteFile('https://cdn.example/config.json'), /未发现受支持/)
  assert.throws(() => remoteFile('https://user:pw@example.com/a.ply'), /用户名和密码/)
  assert.throws(() => remoteFile('https://example.com/a.ply?X-Amz-Signature=secret'), /查询参数/)
  assert.throws(() => remoteFile('file:///a.ply'), /HTTP/)
})

test('GitHub resolves slash branches, filters paths and pins raw files to commit', async () => {
  const calls: string[] = []
  const sha = 'a'.repeat(40)
  globalThis.fetch = (async (input, init) => {
    const url = String(input)
    calls.push(url)
    assert.equal(init?.credentials, 'omit')
    assert.equal(init?.referrerPolicy, 'no-referrer')
    assert.equal(init?.signal, signal)
    if (url.endsWith('/git/matching-refs/heads/feature'))
      return response([
        { ref: 'refs/tags/feature', object: { sha: '0'.repeat(40) } },
        { ref: 'refs/heads/feature/xtra', object: { sha: '1'.repeat(40) } },
        { ref: 'refs/heads/feature/x', object: { sha } },
      ])
    return response({
      truncated: false,
      tree: [
        { type: 'blob', path: 'dir/my model.sog' },
        { type: 'blob', path: 'other/a.ply' },
        { type: 'tree', path: 'dir/a.glb' },
      ],
    })
  }) as typeof fetch
  const result = await discoverRemoteAssets('https://github.com/a/b/tree/feature/x/dir', signal)
  assert.deepEqual(result.files, [
    {
      path: 'dir/my model.sog',
      kind: 'sog',
      url: `https://raw.githubusercontent.com/a/b/${sha}/dir/my%20model.sog`,
    },
  ])
  assert.equal(calls.length, 2)
})

test('GitHub default branch, truncation, empty results and HTTP errors are explicit', async () => {
  let mode = 'empty'
  globalThis.fetch = (async (input) => {
    const url = String(input)
    if (url.endsWith('/repos/a/b')) return response({ default_branch: 'main' })
    if (url.includes('/commits/')) return response({ sha: 'b'.repeat(40) })
    if (mode === 'http') return response({}, 403)
    return response({ truncated: mode === 'truncated', tree: [] })
  }) as typeof fetch
  await assert.rejects(discoverRemoteAssets('https://github.com/a/b', signal), /未发现受支持/)
  mode = 'truncated'
  await assert.rejects(discoverRemoteAssets('https://github.com/a/b', signal), /截断/)
  mode = 'http'
  await assert.rejects(discoverRemoteAssets('https://github.com/a/b', signal), /HTTP 403.*API/)
})

test('Hugging Face scans pages with anonymous fetch and rejects unsafe pagination', async () => {
  let calls = 0
  globalThis.fetch = (async (input, init) => {
    calls++
    assert.equal(init?.credentials, 'omit')
    assert.equal(init?.referrerPolicy, 'no-referrer')
    assert.match(String(input), /^https:\/\/huggingface.co\/api\/datasets\/a\/b\/tree\/main\?/)
    return calls === 1
      ? response([{ type: 'file', path: 'nested/a.ply' }], 200, {
          link: '<https://huggingface.co/api/datasets/a/b/tree/main?cursor=next&recursive=true>; rel="next"',
        })
      : response([
          { type: 'file', path: 'splat-rig.json' },
          { type: 'file', path: '../escape.glb' },
        ])
  }) as typeof fetch
  const result = await discoverRemoteAssets('https://huggingface.co/datasets/a/b', signal)
  assert.deepEqual(
    result.files.map((item) => item.kind),
    ['ply', 'rig'],
  )
  assert.equal(result.files[0].url, 'https://huggingface.co/datasets/a/b/resolve/main/nested/a.ply')
  globalThis.fetch = (async () =>
    response([], 200, { link: '<https://evil.example/?token=x>; rel="next"' })) as typeof fetch
  await assert.rejects(discoverRemoteAssets('https://huggingface.co/a/b', signal), /分页地址无效/)
})

test('network failures mention CORS and abort is preserved', async () => {
  globalThis.fetch = (async () => {
    throw new TypeError('network')
  }) as typeof fetch
  await assert.rejects(discoverRemoteAssets('https://huggingface.co/a/b', signal), /CORS/)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(discoverRemoteAssets('https://huggingface.co/a/b', controller.signal), {
    name: 'AbortError',
  })
})

test('public download links normalize without saving credentials or unknown query strings', () => {
  for (const name of ['SPLAT-RIG.JSON', 'hero.splat-rig.json', 'Hero.SPLAT-RIG.JSON'])
    assert.equal(remoteFile('https://example.org/' + name).kind, 'rig')
  assert.equal(
    remoteFile('https://huggingface.co/a/b/avatars/A%20B.spz?download=true#view').url,
    'https://huggingface.co/a/b/resolve/main/avatars/A%20B.spz',
  )
  assert.equal(
    remoteFile('https://github.com/u/r/blob/branch/模型.rad?raw=true').url,
    'https://raw.githubusercontent.com/u/r/branch/%E6%A8%A1%E5%9E%8B.rad',
  )
  assert.equal(
    remoteFile('https://assets.example.org/large.ply?raw=1').url,
    'https://assets.example.org/large.ply?raw=1',
  )
  for (const suffix of ['sog', 'ply', 'splat', 'rad', 'spz', 'glb', 'vrm']) {
    assert.equal(remoteFile('http://127.0.0.1:9000/a.' + suffix.toUpperCase()).kind, suffix)
  }
  for (const input of [
    'https://example.org/asset.rig',
    'https://example.org/splat-rig.json.zip',
    'https://example.org/.splat-rig.json',
    'https://example.org/hero.splat-rig.json.zip',
  ])
    assert.throws(() => remoteFile(input), /未发现受支持的公开 3DGS\/3D 格式/)
  for (const input of [
    'blob:https://example.org/a.spz',
    'javascript:void(0)',
    'https://example.org/a.spz?token=abc',
    'https://bad;host/a.spz',
    'https://example.org/%zz.spz',
    'https://example.org/a.spz?download=secret',
  ])
    assert.throws(() => remoteFile(input))
})

test('GitHub directory scanning filters private containers, paths outside the prefix, and folders', async () => {
  const sha = 'f'.repeat(40)
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url.endsWith('git/matching-refs/heads/main'))
      return response([{ ref: 'refs/heads/main', object: { sha } }])
    assert.equal(url, 'https://api.github.com/repos/owner/repo/git/trees/' + sha + '?recursive=1')
    return response({
      tree: [
        { type: 'tree', path: 'models/unknown.spz' },
        { type: 'blob', path: 'models/secret.rig' },
        { type: 'blob', path: 'models-alt/hero.spz' },
        { type: 'blob', path: 'models/splat-rig.json' },
        { type: 'blob', path: 'models/Hero.SPLAT-RIG.JSON' },
        { type: 'blob', path: 'models/id.vrm' },
        { type: 'blob', path: 'models/hero.spz' },
        { type: 'blob', path: 'models/one.glb' },
        { type: 'blob', path: 'models/../no.spz' },
      ],
    })
  }
  const { files } = await discoverRemoteAssets('https://github.com/owner/repo/tree/main/models', signal)
  assert.deepEqual(
    files.map(({ kind }) => kind),
    ['rig', 'rig', 'vrm', 'spz', 'glb'],
  )
  assert.ok(files.every((f) => f.url.includes('/' + sha + '/models/')))
})

test('Hugging Face directory preserves revision and restricts choices to the requested folder', async () => {
  globalThis.fetch = async (input) => {
    assert.equal(
      String(input),
      'https://huggingface.co/api/models/user/bundle/tree/v2/my%20files?recursive=true&limit=1000',
    )
    return response([
      { type: 'file', path: 'my files/scene.spz' },
      { type: 'file', path: 'outside.spz' },
    ])
  }
  const found = await discoverRemoteAssets(
    'https://huggingface.co/user/bundle/tree/v2/my%20files',
    signal,
  )
  assert.deepEqual(
    found.files.map((f) => f.url),
    ['https://huggingface.co/user/bundle/resolve/v2/my%20files/scene.spz'],
  )
})

test('streamed directory bodies are capped even without a trustworthy content-length', async () => {
  const { publicBytes } = await import('../src/habitat/remote-assets')
  const data = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(3))
      controller.enqueue(new Uint8Array(3))
      controller.close()
    },
  })
  await assert.rejects(
    publicBytes(new Response(data, { headers: { 'content-length': '2' } }), 5, 'oversize'),
    /oversize/,
  )
})
