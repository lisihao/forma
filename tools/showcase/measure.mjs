import { waitForHabitat } from '../habitat-gpu-check.mjs'
import assert from 'node:assert/strict'

// Bracket one whole demand-rendered WebGL frame at the same settled camera
// on each side of the real optics button. Never infer GPU time from rAF.
export async function sampleOptics(page) {
  const rows = []
  for (const on of [false, true]) {
    await waitForHabitat(page)
    const row = await page.evaluate(async () => {
      const gl = document.querySelector('#scene').getContext('webgl2')
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
      if (!ext) return { unavailable: true }
      const debug = gl.getExtension('WEBGL_debug_renderer_info')
      const query = gl.createQuery()
      const schedule = window.requestAnimationFrame
      const before = window.__habitat.stage.metrics.frames
      let submitted = false
      try {
        gl.getParameter(ext.GPU_DISJOINT_EXT)
        window.requestAnimationFrame = (cb) => {
          window.requestAnimationFrame = schedule
          return schedule((time) => {
            gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
            try {
              cb(time)
            } finally {
              gl.endQuery(ext.TIME_ELAPSED_EXT)
              submitted = true
            }
          })
        }
        document.querySelector('#dusk-optics').click()
        window.requestAnimationFrame = schedule
        const start = Date.now()
        while (!submitted || !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          if (Date.now() - start > 5000) throw Error('No GPU sample')
          await new Promise((r) => setTimeout(r, 25))
        }
        if (gl.getParameter(ext.GPU_DISJOINT_EXT)) throw Error('Disjoint GPU sample')
        const h = window.__habitat
        return {
          enabled: h.showcase.camera.optics,
          gpuMs: gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6,
          samples: 1,
          method: 'EXT_disjoint_timer_query_webgl2',
          renderer: debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
          size: [gl.drawingBufferWidth, gl.drawingBufferHeight],
          advanced: h.stage.metrics.frames > before,
          position: h.showcase.camera.position,
        }
      } finally {
        window.requestAnimationFrame = schedule
        gl.deleteQuery(query)
      }
    })
    if (row.unavailable) return [row]
    assert.ok(row.advanced && row.gpuMs > 0)
    assert.equal(row.enabled, on)
    rows.push(row)
  }
  assert.deepEqual(rows[0].position, rows[1].position)
  await waitForHabitat(page)
  return rows
}
