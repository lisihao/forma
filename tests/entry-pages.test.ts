import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { parseHTML } from 'linkedom'

test(
  'Pages serves the creator entry, its assets and agent guide below /forma/',
  {
    skip: !existsSync('dist/index.html') && 'Run npm run build to check the static site',
  },
  async () => {
    const { servePages } = await import(new URL('../tools/pages-static.mjs', import.meta.url).href)
    const site = await servePages()
    try {
      const { document } = parseHTML(await (await fetch(site.url)).text())
      assert.equal(document.querySelector('h1')?.textContent, '把你的想法，变成一个可以运行的世界。')
      assert.equal(document.querySelector('link[rel=alternate]')?.getAttribute('href'), './llms.txt')
      const urls = new Set<string>()
      for (const el of document.querySelectorAll('[href],[src]')) {
        const url = new URL(el.getAttribute('href') ?? el.getAttribute('src')!, site.url)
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
