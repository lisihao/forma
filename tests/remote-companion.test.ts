import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { remoteFile } from '../src/habitat/remote-assets'
import {
  companionLinks,
  downloadCompanion,
  embedRemote,
  enablePublicImports,
  openRemote,
  prepareRemote,
} from '../src/habitat/remote-companion'
import { embedSplat, type LocalActor } from '../src/habitat/splat-package'
import { packageHabitatWithResources } from '../src/composer/portable'

const fetchOriginal = globalThis.fetch
afterEach(() => {
  globalThis.fetch = fetchOriginal
})
const signal = new AbortController().signal
const url = 'http://127.0.0.1:4321/items/companion.spz'
const rigUrl = 'http://127.0.0.1:4321/items/splat-rig.json'
const spz = readFileSync('public/plugins/actor-splat-gnm/selfcheck.spz')
const rig = {
  format: 'forma.splat-companion.v1',
  count: 3600,
  bones: [{ name: 'head', pivot: [0, 1.4, 0], weights: [[0, 100, 1]] }],
  attribution: { author: 'DO-NOT-EMBED', license: 'MITNC-1.0' },
}
const template =
  '<meta http-equiv="Content-Security-Policy" content="connect-src blob: data:; worker-src blob:"><script type="application/json" id="forma-remote-companion">null</script>'

test('manual public browsing is opt-in for full players and cannot extend a pinned reference', () => {
  const full =
    '<head>' +
    template +
    '</head><script type="application/json" id="forma-splat-companion">null</script>'
  const manual = enablePublicImports(full)
  assert.match(manual, /<meta name="forma-public-imports" content="1">/)
  assert.match(manual, /connect-src blob: data: https: http:;/)
  assert.doesNotMatch(full, /https: http:|forma-public-imports/)
  assert.throws(() => enablePublicImports(template))
  assert.throws(() => enablePublicImports(embedRemote(full, { url })))
  assert.throws(() => embedRemote(manual, { url }))
})

test('pairs the workshop convention and unambiguous repository siblings without guessing on a bare SPZ', () => {
  const single = remoteFile(url),
    side = remoteFile(rigUrl)
  assert.deepEqual(companionLinks(single), { url })
  assert.deepEqual(companionLinks(side), { url, rigUrl })
  const custom = remoteFile(url.replace('companion', 'version-two'))
  assert.deepEqual(companionLinks(side, [side, custom]), { url: custom.url, rigUrl })
  assert.deepEqual(companionLinks(custom, [side, custom]), { url: custom.url, rigUrl })
  assert.deepEqual(companionLinks(custom, [side, custom, single]), { url: custom.url })
  assert.deepEqual(companionLinks(side, [], undefined, { url: custom.url }), {
    url: custom.url,
    rigUrl,
  })
  assert.deepEqual(companionLinks(side, [], undefined, { url: 'https://other.host/a.spz' }), {
    url,
    rigUrl,
  })
  assert.throws(() => companionLinks(side, [side]), /先选择/)
  assert.throws(() => companionLinks(remoteFile('https://example.org/a.ply'), [], rigUrl), /配套/)
  assert.throws(() => companionLinks(single, [], url), /配套/)
})

test('named rigs pair by stem, reject ambiguity, and resolve direct sidecar links', () => {
  const hero = remoteFile('https://example.org/dir/Hero.spz')
  const named = remoteFile('https://example.org/dir/hero.SPLAT-RIG.JSON')
  const other = remoteFile('https://example.org/dir/other.spz')
  const generic = remoteFile('https://example.org/dir/splat-rig.json')
  const siblings = [hero, named, other, generic]
  assert.deepEqual(companionLinks(hero, siblings), { url: hero.url, rigUrl: named.url })
  assert.deepEqual(companionLinks(named, siblings), { url: hero.url, rigUrl: named.url })
  assert.deepEqual(companionLinks(named), {
    url: 'https://example.org/dir/hero.spz',
    rigUrl: named.url,
  })
  assert.throws(() => companionLinks(named, [named, other]), /先选择/)
  const duplicate = remoteFile('https://example.org/dir/HERO.SPZ')
  assert.throws(() => companionLinks(named, [named, hero, duplicate]), /先选择/)
  assert.deepEqual(companionLinks(hero, [named, hero, duplicate]), { url: hero.url })
  const duplicateRig = remoteFile('https://example.org/dir/HERO.splat-rig.json')
  assert.deepEqual(companionLinks(hero, [hero, named, duplicateRig, generic]), { url: hero.url })
  assert.deepEqual(companionLinks(other, [other, named]), { url: other.url })
  assert.deepEqual(companionLinks(other, [other, generic]), { url: other.url, rigUrl: generic.url })
  const escaped = remoteFile('https://example.org/dir/My%20Hero.splat-rig.json')
  assert.equal(companionLinks(escaped).url, 'https://example.org/dir/My%20Hero.spz')
})

test('a named rig direct link downloads and exports its matching model reference', async () => {
  const side = remoteFile('https://example.org/dir/hero.splat-rig.json')
  const links = companionLinks(side)
  const calls: string[] = []
  globalThis.fetch = async (input) => {
    calls.push(String(input))
    return String(input) === links.url ? new Response(spz) : Response.json(rig)
  }
  const loaded = await downloadCompanion(links, signal, () => {})
  const actor = await prepareRemote(loaded.remote, loaded.file, loaded.rig, async () => 3600)
  const html = embedRemote(template, actor.remote)
  assert.deepEqual(calls, ['https://example.org/dir/hero.spz', side.url])
  assert.doesNotMatch(html, /DO-NOT-EMBED/)
  const payload = html.split('id="forma-remote-companion">')[1].split('</script>')[0]
  assert.deepEqual(openRemote(payload, 'splat-gnm').remote, links)
})

test('anonymous streaming download, checked rig, reference-only round trip and exact size estimate', async () => {
  const calls: string[] = [],
    progress: string[] = []
  globalThis.fetch = async (input, options) => {
    assert.equal(options?.mode, 'cors')
    assert.equal(options?.credentials, 'omit')
    assert.equal(options?.referrerPolicy, 'no-referrer')
    assert.equal(options?.cache, 'no-store')
    assert.equal(options?.signal, signal)
    calls.push(String(input))
    return input === url
      ? new Response(spz, { headers: { 'content-length': String(spz.length) } })
      : Response.json({ ...rig, url: 'https://do-not-request.test/include.spz' })
  }
  const data = await downloadCompanion({ url, rigUrl }, signal, (text) => progress.push(text))
  assert.deepEqual(calls, [url, rigUrl])
  assert.ok(progress.some((s) => s.includes('MB')))
  const selected = await prepareRemote(data.remote, data.file, data.rig, async () => 3600)
  assert.equal(selected.splat?.rig?.attribution.author, 'DO-NOT-EMBED')
  const html = embedRemote(template, {
    ...selected.remote,
    ...{ key: 'SECRET', rig, bytes: spz.toString('base64') },
  })
  assert.equal(Buffer.byteLength(html) - Buffer.byteLength(template), selected.sizeDelta)
  assert.ok(!html.includes(spz.toString('base64')))
  assert.doesNotMatch(html, /DO-NOT-EMBED|SECRET|do-not-request/)
  assert.match(html, /connect-src blob: data: http:\/\/127\.0\.0\.1:4321;/)
  const payload = html.split('id="forma-remote-companion">')[1].split('</script>')[0]
  const reopened = openRemote(payload, 'splat-gnm')
  assert.deepEqual(reopened.remote, { url, rigUrl })
  assert.equal(reopened.file, undefined)
  assert.equal(reopened.splat, undefined)
  assert.equal(embedRemote(template, reopened.remote), html)
  assert.throws(() => openRemote(payload, 'vrm'), /不符/)
  const forged = {
    ...selected,
    resource: '/plugins/actor-splat-gnm/selfcheck.spz',
  } as unknown as LocalActor
  await assert.rejects(embedSplat(template, forged), /只能导出链接/)
  await assert.rejects(packageHabitatWithResources({}, template, forged), /不能作为内嵌/)
  await assert.rejects(
    prepareRemote(data.remote, data.file, rig, async () => 5),
    /rig/,
  )
  assert.deepEqual(calls, [url, rigUrl])
})

test('remote GLB and VRM cannot override the built-in resource, and unsafe references never travel', async () => {
  for (const ext of ['glb', 'vrm']) {
    const source = { url: 'https://models.example.org/A.' + ext }
    const actor = await prepareRemote(
      source,
      new File(['model'], 'A.' + ext),
      undefined,
      async () => {},
    )
    assert.equal(actor.id, 'vrm')
    assert.ok(!('resource' in actor))
    assert.ok(embedRemote(template, actor.remote).includes(source.url))
  }
  assert.throws(() => embedRemote(template, { url: url + '?token=xxx' }), /查询参数/)
  assert.throws(() => embedRemote(template, { url: rigUrl }), /无效/)
  assert.throws(() => embedRemote(template, { url, rigUrl: 'javascript:alert(1)' }))
  assert.throws(() => embedRemote(template, { url: 'https://bad;host/a.glb' }))
  assert.throws(() => embedRemote(template + template, { url }))
  assert.throws(() => openRemote('{"format":"unknown","url":"' + url + '"}', 'splat-gnm'))
})

test('download failures distinguish status, browser cross-origin rejection, oversized input, bad rig and abort', async () => {
  const load = () => downloadCompanion({ url, rigUrl }, signal, () => {})
  globalThis.fetch = async () => new Response('', { status: 403 })
  await assert.rejects(load(), /HTTP 403/)
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch')
  }
  await assert.rejects(load(), /CORS.*托管直链.*本地拖入/)
  globalThis.fetch = async () => new Response('x', { headers: { 'content-length': '128000001' } })
  await assert.rejects(load(), /128 MB/)
  globalThis.fetch = async () => new Response('')
  await assert.rejects(load(), /内容为空/)
  globalThis.fetch = async () => new Response('not a rig')
  await assert.rejects(load(), /不是有效的 JSON/)
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(
    downloadCompanion({ url }, abort.signal, () => {}),
    { name: 'AbortError' },
  )
})

test('CDN reconnect keeps the delivery origin in CSP, never the signed URL, even on re-export', async () => {
  const origin = 'https://cdn.example.org'
  const address = 'https://models.example.org/current.spz?raw=1'
  globalThis.fetch = async (input) => {
    assert.equal(input, address)
    const reply = new Response(spz)
    return Object.defineProperties(reply, {
      redirected: { value: true },
      url: { value: origin + '/temporary/private.spz?signature=NEVER-SAVE' },
    })
  }
  const data = await downloadCompanion({ url: address }, signal, () => {})
  const file = await prepareRemote(data.remote, data.file, data.rig, async () => 3600)
  const html = embedRemote(template, file.remote)
  assert.ok(html.includes('connect-src blob: data: https://models.example.org ' + origin + ';'))
  assert.doesNotMatch(html, /NEVER-SAVE|private.spz|temporary|signature/)
  const payload = html.split('id="forma-remote-companion">')[1].split('</script>')[0]
  assert.deepEqual(JSON.parse(payload), { format: 'forma.remote-companion.v1', url: address })
  const reopened = openRemote(payload, 'splat-gnm', html.split('content="')[1].split('"')[0])
  assert.equal(embedRemote(template, reopened.remote), html)
  assert.equal(Buffer.byteLength(html) - Buffer.byteLength(template), reopened.sizeDelta)
  assert.throws(() => embedRemote(template, { url, via: [origin + '/signed?token=test'] }))
  assert.throws(() => embedRemote(template, { url, via: [origin + '; script-src *'] }))
})
