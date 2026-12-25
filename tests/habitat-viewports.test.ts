import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pairedViews, paneAt } from '../src/spatial/viewports'

test('paired views partition the canvas at every stage of expansion, including odd dimensions', () => {
  for (const [width, height] of [
    [1440, 757],
    [390, 665],
    [767, 765],
    [351, 812],
    [513, 513],
  ]) {
    const v = height > width
    for (const anchor of [0, 1]) {
      const final = pairedViews(width, height, anchor, 1)
      for (const fraction of [0, 0.01, 0.31, 0.5, 0.87, 0.99, 1]) {
        const panes = pairedViews(width, height, anchor, fraction)
        for (const [index, p] of panes.entries()) {
          assert.equal(p.bufferWidth, final[index].width)
          assert.equal(p.bufferHeight, final[index].height)
          assert.ok(p.width > 0 && p.height > 0)
        }
        const first = panes[0],
          second = panes[1]
        assert.equal(v ? first.y + first.height : first.x + first.width, v ? second.y : second.x)
        const seam = v ? second.y : second.x
        const at = (pos: number) => paneAt(panes, v ? 1 : pos, v ? pos : 1)
        const length = v ? height : width
        for (const point of [0, seam - 0.5, seam, length - 1].filter((n) => n >= 0 && n < length))
          assert.equal(at(point), point < seam ? 0 : 1)
        if (!fraction) assert.equal(at(length / 2), anchor)
      }
      assert.equal(paneAt(final, width, height), -1)
      assert.equal(paneAt(final, -1, 0), -1)
    }
  }
})
