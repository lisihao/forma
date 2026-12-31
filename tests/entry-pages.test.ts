import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { parseDocument } from 'htmlparser2'
import { selectAll, selectOne } from 'css-select'
import type { AnyNode, Element } from 'domhandler'
import { getAttributeValue, textContent } from 'domutils'

test(
  'Pages serves the creator entry, its assets and agent guide below /forma/',
  {
    skip: !existsSync('dist/index.html') && 'Run npm run build to check the static site',
  },
  async () => {
    const { servePages } = await import(new URL('../tools/pages-static.mjs', import.meta.url).href)
    const site = await servePages()
    try {
      const document = parseDocument(await (await fetch(site.url)).text())
      assert.equal(
        textContent(selectOne<AnyNode, Element>('h1', document) ?? []),
        '把你的想法，变成一个可以运行的世界。',
      )
      assert.equal(
        selectOne<AnyNode, Element>('link[rel=alternate]', document)?.attribs.href,
        './llms.txt',
      )
      const urls = new Set<string>()
      assert.equal(
        selectOne<AnyNode, Element>('.primary-action', document)?.attribs.href,
        './habitat.html#seaside-residence',
      )
      assert.deepEqual(
        selectAll<AnyNode, Element>('.workbench a', document).map((el) => el.attribs.href),
        [
          './habitat.html#seaside-atelier',
          './habitat.html#seaside-speaker',
          'https://github.com/lisihao/forma/blob/main/docs/habitat/photo-design.md',
        ],
      )
      for (const el of selectAll<AnyNode, Element>('[href],[src]', document)) {
        const url = new URL(getAttributeValue(el, 'href') ?? getAttributeValue(el, 'src')!, site.url)
        if (url.origin !== new URL(site.url).origin) continue
        assert.ok(url.pathname.startsWith('/forma/'), url.pathname)
        urls.add(url.origin + url.pathname)
      }
      for (const url of urls) assert.equal((await fetch(url, { method: 'HEAD' })).status, 200, url)
      assert.equal(
        await (await fetch(site.url + 'llms.txt')).text(),
        readFileSync('public/llms.txt', 'utf8'),
      )
      assert.deepEqual(site.errors, [])
    } finally {
      await site.close()
    }
  },
)
