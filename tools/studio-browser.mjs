/** Read the public diagnostics only for projection and assertions. Drive
 * the application via browser events, not internal state mutation. */
import { strict as assert } from 'node:assert'
export function studioBrowser(page, options = {}) {
  const fire = async (locator) => {
    const selector = typeof locator === 'string' ? page.locator(locator) : locator
    if (options.mobile) await selector.tap()
    else await selector.click()
  }
  const settle = async () => {
    await page.waitForFunction(() => !!window.__studio)
    await page.evaluate(() => window.__studio.ready())
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    )
  }
  async function snapshot() {
    await settle()
    return page.evaluate(() => {
      const s = window.__studio
      return {
        status: s.status,
        revision: s.revision,
        frame: s.modelFrame,
        lights: s.boundLights,
        lighting: s.lighting,
        backend: s.backend,
        draws: s.draws,
        state: s.state,
        program: s.project.model?.program,
        receipts: s.receipts.map(({ normalized, ...r }) => r),
        message: document.querySelector('#feedback').innerText,
        indicator: document.querySelector('#explain').innerText,
      }
    })
  }
  async function adopt() {
    await page.waitForFunction(
      () => window.__studio.status === 'preview' && !document.querySelector('#adopt').disabled,
    )
    await fire('#adopt')
    await settle()
    assert.equal(await page.evaluate(() => window.__studio.status), 'idle')
  }
  async function drag(id, toX, toZ, role) {
    const points = await page.evaluate(
      ({ id, toX, toZ, role }) => {
        const s = window.__studio
        const bounds = document.querySelector('#space').getBoundingClientRect()
        const obj = s.state.layout.objects.find((o) => o.id === id),
          part = s.project.script.definition.catalogue.find((o) => o.key === obj.key)
        const c = Math.cos(obj.pose.yaw),
          d = Math.sin(obj.pose.yaw)
        for (const [slot, p] of part.parts.entries()) {
          if (role && role !== p.role) continue
          const px = obj.pose.x + p.x * c - p.z * d,
            pz = obj.pose.z + p.z * c + p.x * d
          const center = s.projectPoint(px, p.y, pz)
          for (let i = 0; i < 120; i++) {
            const phase = i * 2.4,
              r = 3 * Math.sqrt(i)
            const x = center.x + Math.cos(phase) * r,
              y = center.y + Math.sin(phase) * r
            if (document.elementFromPoint(bounds.left + x, bounds.top + y)?.tagName !== 'CANVAS')
              continue
            const h = s.hit(x, y)
            if (!h || h.id !== id || (role && h.index !== slot)) continue
            const dest = s.projectPoint(
              h.point.x + toX - (role ? px : obj.pose.x),
              h.point.y,
              h.point.z + toZ - (role ? pz : obj.pose.z),
            )
            if (dest.x < 0 || dest.x >= bounds.width || dest.y < 0 || dest.y >= bounds.height) continue
            return {
              from: [bounds.left + x, bounds.top + y],
              to: [bounds.left + dest.x, bounds.top + dest.y],
            }
          }
        }
      },
      { id, toX, toZ, role },
    )
    assert.ok(points, '未找到未遮挡的可拖拽物件 ' + id)
    if (!role) await page.keyboard.down('Shift')
    try {
      if (options.move) await options.move(...points.from, 450)
      else await page.mouse.move(...points.from)
      await page.mouse.down()
      if (options.move) await options.move(...points.to, 1250)
      else await page.mouse.move(...points.to, { steps: options.record ? 32 : 9 })
      await page.mouse.up()
    } finally {
      if (!role) await page.keyboard.up('Shift')
    }
    await settle()
  }
  async function changeState(k, n) {
    await fire('#modelInputs')
    const input = page.locator('.model-input input[data-input="' + k + '"]')
    await input.fill(String(n))
    await fire(input.locator('..').getByRole('button', { name: '设定' }))
    await page.locator('#sheet').waitFor({ state: 'hidden' })
    await settle()
  }
  async function editVariable(k, key) {
    const id = (await snapshot()).frame.controls[k].id
    await fire('.worldPin[data-instance="' + id + '"]')
    await page.locator('#control-' + k).press(key)
    await settle()
  }
  return { fire, settle, snapshot, adopt, drag, changeState, editVariable }
}
