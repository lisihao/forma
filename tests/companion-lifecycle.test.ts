import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { chromeWebGLArgs } from './chrome-webgl'

// CI supplies the already-running Vite server. Never start a second service on its port.
test(
  'companion hot switches preserve the workspace and release graphics resources',
  { skip: !process.env.FORMA_GPU_TEST, timeout: 120_000 },
  async () => {
    assert.ok(process.env.FORMA_URL, 'FORMA_URL must identify the running Forma server')
    const url = new URL('/habitat.html?diagnostics#project-island', process.env.FORMA_URL)
    const browser = await chromium.launch({
      ...(process.env.CHROME_PATH
        ? { executablePath: process.env.CHROME_PATH }
        : { channel: 'chrome' }),
      headless: true,
      args: chromeWebGLArgs,
    })
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
      page.setDefaultTimeout(20_000)
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      // Count actual GL objects and canvas contexts, alongside renderer.info. No
      // references to handles are retained; deleted objects are counted once.
      await page.addInitScript({
        content: `(() => {
        const probe = window.__companionProbe = { live: {}, contexts: 0, lost: 0, draws: 0, requests: 0 };
        const contexts = new WeakSet();
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(type, ...args) {
          const context = get.call(this, type, ...args);
          if (type === 'webgl2' && context && !contexts.has(context)) {
            contexts.add(context); probe.contexts++;
            this.addEventListener('webglcontextlost', () => probe.lost++);
          }
          return context;
        };
        const gl = WebGL2RenderingContext.prototype;
        for (const key of ['Texture','Buffer','Framebuffer','Renderbuffer','VertexArray','Program','Shader','Sampler','Query','TransformFeedback']) {
          const live = new WeakSet(), create = gl['create'+key], remove = gl['delete'+key];
          probe.live[key] = 0;
          gl['create'+key] = function(...args) {
            const value = create.apply(this,args);
            if (value) { live.add(value); probe.live[key]++; }
            return value;
          };
          gl['delete'+key] = function(value) {
            if (value && live.delete(value)) probe.live[key]--;
            return remove.call(this,value);
          };
        }
        for (const method of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced','drawRangeElements']) {
          const draw = gl[method];
          gl[method] = function(...args) { probe.draws++; return draw.apply(this,args); };
        }
        const raf = window.requestAnimationFrame;
        window.requestAnimationFrame = function(callback) { probe.requests++; return raf.call(this,callback); };
      })();`,
      })
      await page.goto(url.href)
      await page.waitForFunction('window.__habitat?.stage?.guide?.ready === true', null, {
        polling: 100,
      })
      const settled = () =>
        page.waitForFunction(
          `(() => {
        const stage = window.__habitat?.stage;
        return stage?.metrics?.frames > 0 && !stage.animated && !stage.metrics.queued;
      })()`,
          null,
          { polling: 100 },
        )
      await settled()
      const baseline = (await page.evaluate(`(() => {
        const h = window.__habitat;
        return {workspace:h.workspace, tasks:h.spec.tasks, facts:h.facts, domain:h.domain,
          contexts:window.__companionProbe.contexts};
      })()`)) as {
        workspace: unknown
        tasks: unknown
        facts: unknown
        domain: unknown
        contexts: number
      }
      assert.ok(baseline.contexts > 0, 'the page must create a WebGL2 context')
      await page.locator('#companion').click()
      await page.locator('#companion-panel').waitFor({ state: 'visible' })
      // A focused field emits change while being removed on refresh. Entering
      // a complete hex value must still produce exactly one undoable edit.
      const revision = () => page.evaluate<number>('window.__habitat.revision')
      const beforeColors = await revision()
      await page.locator('#companion-iris').fill('#9b6be8')
      await page.locator('#companion-hair').fill('#674479')
      assert.equal(await revision(), beforeColors + 2)
      await page.locator('#undo').click()
      assert.equal(await page.locator('#companion-iris').inputValue(), '#9b6be8')
      assert.equal(await page.locator('#companion-hair').inputValue(), '#35416b')
      await page.locator('#undo').click()
      assert.equal(await page.locator('#companion-iris').inputValue(), '#4f86f7')
      type Snapshot = {
        workspace: unknown
        tasks: unknown
        facts: unknown
        domain: unknown
        pluginErrors: unknown
        graphics: unknown
        live: Record<string, number>
        contexts: number
        lost: number
        glError: number
        contextLost: boolean
        metrics: { drawCalls: number; triangles: number }
      }
      const capture = () =>
        page.evaluate(`(() => {
        const h = window.__habitat, p = window.__companionProbe;
        const gl = document.querySelector('#scene').getContext('webgl2');
        return {workspace:h.workspace, tasks:h.spec.tasks, facts:h.facts, domain:h.domain,
          pluginErrors:h.pluginErrors, graphics:h.stage.graphics, live:{...p.live}, contexts:p.contexts,
          lost:p.lost, glError:gl.getError(), contextLost:gl.isContextLost(), metrics:h.stage.metrics};
      })()`) as Promise<Snapshot>
      const checkpoint = new Map<string, Pick<Snapshot, 'graphics' | 'live'>>()
      for (let cycle = 0; cycle < 3; cycle++) {
        for (const id of ['anime-code', 'turntable', 'vrm', 'lin', 'splat-gnm']) {
          await page.locator(`[data-actor="${id}"]`).click()
          await page.waitForFunction(
            `(() => {
            const h = window.__habitat, id = ${JSON.stringify(id)}, guide = h?.stage?.guide;
            const selected = document.querySelector('[data-actor="' + id + '"]');
            return selected?.getAttribute('aria-pressed') === 'true' &&
              (h.spec.character.actor ?? 'lin') === id &&
              (id === 'lin' ? guide?.id === 'host' : guide?.ready === true);
          })()`,
            null,
            { polling: 100 },
          )
          await settled()
          const snapshot = await capture()
          assert.deepEqual(snapshot.workspace, baseline.workspace, `${id}: workspace changed`)
          assert.deepEqual(snapshot.tasks, baseline.tasks, `${id}: tasks changed`)
          assert.deepEqual(snapshot.facts, baseline.facts, `${id}: facts changed`)
          assert.deepEqual(snapshot.domain, baseline.domain, `${id}: domain changed`)
          assert.deepEqual(snapshot.pluginErrors, [], `${id}: plugin error`)
          assert.equal(snapshot.contexts, baseline.contexts, `${id}: created another WebGL context`)
          assert.equal(snapshot.lost, 0, `${id}: WebGL context lost`)
          assert.equal(snapshot.contextLost, false, `${id}: scene context lost`)
          assert.equal(snapshot.glError, 0, `${id}: WebGL error`)
          assert.ok(Object.values(snapshot.live).every((count) => count >= 0))
          if (id === 'turntable') {
            assert.equal(snapshot.metrics.drawCalls, 1, 'turntable preview draw calls')
            assert.equal(snapshot.metrics.triangles, 4, 'turntable preview triangles')
          }
          const resources = { graphics: snapshot.graphics, live: snapshot.live }
          if (cycle === 1) checkpoint.set(id, resources)
          if (cycle === 2)
            assert.deepEqual(resources, checkpoint.get(id), `${id}: graphics handles drifted`)
        }
      }
      // With polling stopped, a settled preview must have no self-sustaining loop.
      const quiet = () =>
        page.evaluate(`({requests:window.__companionProbe.requests,
        draws:window.__companionProbe.draws, frames:window.__habitat.stage.metrics.frames})`)
      const before = await quiet()
      await page.waitForTimeout(1100)
      assert.deepEqual(await quiet(), before, 'settled companion preview continued rendering')
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)
