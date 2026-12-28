import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { chromeWebGLArgs } from './chrome-webgl'

// SwiftShader rasterizes all 15 switches and the full-resolution shadow map on CPU.
const swiftShader = process.env.FORMA_CI_SWIFTSHADER === '1'
const gpu = {
  skip: !process.env.FORMA_GPU_TEST,
  timeout: swiftShader ? 240_000 : 120_000,
}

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

// CI supplies the already-running Vite server. Each test has its own renderer.
async function openRoom(t: TestContext, watchShadow = false) {
  assert.ok(process.env.FORMA_URL, 'FORMA_URL must identify the running Forma server')
  const url = new URL('/habitat.html?diagnostics#project-island', process.env.FORMA_URL)
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    headless: true,
    args: chromeWebGLArgs,
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(20_000)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (/\b(?:GL_)?INVALID_(?:OPERATION|VALUE|ENUM|FRAMEBUFFER_OPERATION)\b/.test(message.text()))
      errors.push(message.text().slice(0, 300))
  })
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
  if (watchShadow)
    await page.addInitScript({
      content: `(() => {
        // Observe the actual Three caster without retaining its scene or GPU objects.
        const scenes = [];
        window.__THREE_DEVTOOLS__ = new EventTarget();
        window.__THREE_DEVTOOLS__.addEventListener('observe', ({detail}) => {
          if (detail.isScene) scenes.push(new WeakRef(detail));
        });
        window.watchSplatShadow = () => {
          const mesh = scenes.map(s => s.deref()?.getObjectByName('splat-shadow-proxy')).find(Boolean);
          const base = mesh.parent.getObjectByName('splat-pedestal');
          const counts = window.__companionProbe.shadow = {
            passes: 0, geometry: 0, material: 0, basePasses: 0, baseGeometry: 0, baseMaterial: 0
          };
          base.onBeforeShadow = () => counts.basePasses++;
          base.geometry.addEventListener('dispose', () => counts.baseGeometry++);
          base.material.addEventListener('dispose', () => counts.baseMaterial++);
          mesh.onBeforeShadow = () => counts.passes++;
          mesh.geometry.addEventListener('dispose', () => counts.geometry++);
          mesh.material.addEventListener('dispose', () => counts.material++);
        };
      })();`,
    })
  await page.goto(url.href)
  await page.waitForFunction('window.__habitat?.stage?.guide?.ready === true', null, {
    polling: 100,
  })
  const settled = (timeout = 20_000) =>
    page.waitForFunction(
      `(() => {
        const stage = window.__habitat?.stage;
        return stage?.metrics?.frames > 0 && !stage.animated && !stage.metrics.queued;
      })()`,
      null,
      { polling: 100, timeout },
    )
  await settled()
  const capture = () =>
    page.evaluate(`(() => {
        const h = window.__habitat, p = window.__companionProbe;
        const gl = document.querySelector('#scene').getContext('webgl2');
        return {workspace:h.workspace, tasks:h.spec.tasks, facts:h.facts, domain:h.domain,
          pluginErrors:h.pluginErrors, graphics:h.stage.graphics, live:{...p.live}, contexts:p.contexts,
          lost:p.lost, glError:gl.getError(), contextLost:gl.isContextLost(), metrics:h.stage.metrics};
      })()`) as Promise<Snapshot>
  async function assertIdle() {
    // With polling stopped, a settled preview must have no self-sustaining loop.
    const counters = () =>
      page.evaluate(`({requests:window.__companionProbe.requests,
        draws:window.__companionProbe.draws, frames:window.__habitat.stage.metrics.frames})`)
    const before = await counters()
    await page.waitForTimeout(1100)
    assert.deepEqual(await counters(), before, 'settled scene continued rendering')
  }
  return { page, errors, settled, capture, assertIdle }
}

test('companion hot switches preserve the workspace and release graphics resources', gpu, async (t) => {
  const { page, errors, settled, capture, assertIdle } = await openRoom(t)
  const baseline = await capture()
  assert.equal(baseline.glError, 0)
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
      assert.equal(snapshot.glError, 0, `${id} cycle ${cycle + 1}: WebGL error ${errors.join(' ')}`)
      assert.equal(Object.keys(snapshot.live).length, 10)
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
  await assertIdle()
  assert.deepEqual(errors, [])
})

// The full-size sun map is expensive on software WebGL. Exercise its actual
// draw and cleanup in a separate room, outside the fifteen preview switches.
test(
  'splat leaves the neutral studio, casts in the rain and releases its shadow resources',
  gpu,
  async (t) => {
    const { page, errors, settled, capture, assertIdle } = await openRoom(t, true)
    const select = async (id: string) => {
      await page.locator('#select-' + id).click()
      await page.waitForFunction(
        `window.__habitat.spec.character.actor === '${id}' && window.__habitat.stage.guide?.ready`,
        null,
        { polling: 100 },
      )
      await settled()
    }
    const returnToPreview = async () => {
      await page.locator('#companion').click()
      await settled()
      await select('anime-code')
    }
    // First visit the same world with the turntable control. The first draw
    // with the finished Matsynth maps allocates scene textures and shadow VAOs
    // even with no Spark module present. Compare identical preview poses.
    await page.locator('#companion').click()
    await settled()
    await select('turntable')
    await page.waitForFunction(
      `window.__matsynth?.phase === 'ready' &&
       Object.values(window.__habitat.stage.widgets).every(widget => widget.phase === 'ready')`,
      null,
      { polling: 100 },
    )
    await page.locator('#companion-close').click()
    await settled()
    await returnToPreview()
    const baseline = await capture()
    await select('splat-gnm')
    await page.evaluate('window.watchSplatShadow()')
    assert.deepEqual(await page.evaluate('window.__habitat.stage.guide.lighting.recolor'), [1, 1, 1])
    await page.locator('#companion-close').click()
    if (swiftShader) {
      // Require the actual shadow pass and an empty host queue within the usual 20 s.
      // Spark may still be waiting for depth readback before its final sorted draw.
      await page.waitForFunction(
        'window.__companionProbe.shadow.passes > 0 && !window.__habitat.stage.metrics.queued',
        null,
        { polling: 100 },
      )
    }
    await settled(swiftShader ? 45_000 : undefined)
    assert.ok(await page.evaluate('window.__companionProbe.shadow.passes > 0'), 'caster missed sun map')
    assert.ok(
      await page.evaluate('window.__companionProbe.shadow.basePasses > 0'),
      'pedestal missed sun map',
    )
    assert.ok(
      await page.evaluate(`(() => {
          const { lighting } = window.__habitat.stage.guide;
          const [r,g,b] = lighting.recolor;
          const level = g ** 2.2 * lighting.gain * lighting.exposureFactor;
          return !lighting.portrait && r < g && g < b && level >= 0.48 && level <= 0.65;
        })()`),
      'island lighting did not replace studio lighting',
    )
    await assertIdle()
    await returnToPreview()
    assert.deepEqual(
      await page.evaluate(`(() => {
        const {passes, basePasses, ...released} = window.__companionProbe.shadow;
        return released;
      })()`),
      { geometry: 1, material: 1, baseGeometry: 1, baseMaterial: 1 },
    )
    const released = await capture()
    assert.equal(Object.keys(released.live).length, 10)
    assert.deepEqual(released.live, baseline.live, 'shadow caster leaked WebGL handles')
    assert.equal(released.glError, 0)
    assert.equal(released.lost, 0)
    assert.equal(released.contexts, baseline.contexts)
    assert.deepEqual(released.pluginErrors, [])
    assert.deepEqual(errors, [])
  },
)
