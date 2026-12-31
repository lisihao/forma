import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compareVisual,
  selectVisualMatch,
  visualSignature,
  type Raster,
} from '../src/assets-hub/visual-match'

function picture(kind: 'tall' | 'wide' | 'empty', color: [number, number, number]): Raster {
  const width = 96,
    height = 96,
    data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const fill =
        kind === 'tall'
          ? x >= 32 && x < 64 && y >= 18 && y < 78
          : kind === 'wide'
            ? x >= 15 && x < 81 && y >= 34 && y < 62
            : false
      const p = (y * width + x) * 4
      for (let c = 0; c < 3; c++) data[p + c] = fill ? color[c] : 245
      data[p + 3] = 255
    }
  return { width, height, data }
}
const tall = visualSignature(picture('tall', [177, 93, 19]))!
const wide = visualSignature(picture('wide', [52, 120, 42]))!

test('从轮廓、比例和颜色匹配，不依赖名称', () => {
  assert(compareVisual(tall, tall) > 0.99)
  assert(compareVisual(tall, wide) < 0.76)
  const match = selectVisualMatch(tall, [
    { uri: 'asset://local/a@1', title: '甲', view: 'front', signature: tall },
    { uri: 'asset://local/b@1', title: '乙', view: 'front', signature: wide },
  ])
  assert.equal(match?.uri, 'asset://local/a@1')
  assert.equal(match?.view, 'front')
})

test('拒绝空图、低置信和不同资产重复候选；同资产不同视角不算重复', () => {
  assert.equal(visualSignature(picture('empty', [0, 0, 0])), undefined)
  assert.equal(
    selectVisualMatch(tall, [
      { uri: 'asset://local/b@1', title: '乙', view: 'front', signature: wide },
    ]),
    undefined,
  )
  const candidate = { uri: 'asset://local/a@1', title: '甲', view: 'front', signature: tall }
  assert.equal(
    selectVisualMatch(tall, [candidate, { ...candidate, uri: 'asset://local/b@1' }]),
    undefined,
  )
  assert.equal(
    selectVisualMatch(tall, [candidate, { ...candidate, view: 'right' }])?.uri,
    candidate.uri,
  )
})

test('错误尺寸的像素输入不抛异常或制造候选', () => {
  assert.equal(visualSignature({ width: 100, height: 100, data: new Uint8ClampedArray(4) }), undefined)
  assert.equal(visualSignature({ width: 0, height: 0, data: new Uint8ClampedArray() }), undefined)
})
