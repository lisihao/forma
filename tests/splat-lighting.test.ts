import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Color, Vector3 } from 'three'
import { supportsSplatGrip, type SplatRig } from '../plugins/actor-splat-gnm/protocol'
import { splatRecolor, splatShadowProxy } from '../plugins/actor-splat-gnm/runtime'
import type { ActorLighting } from '../src/plugins/types'
import { lensLevels } from '../src/spatial/room-lens'

// Samples from the island and meadow at the same hour, in scene-linear RGB.
const rain: ActorLighting = {
  irradiance: [0.621, 0.671, 0.727],
  weather: 0,
  rain: 1,
  portrait: false,
  ...lensLevels({ mode: 0 }, 0, 1.08),
}
const meadow: ActorLighting = {
  ...rain,
  irradiance: [3.782, 2.966, 2.134],
  weather: 1,
  rain: 0,
}
function effective(light: ActorLighting) {
  return splatRecolor(light)
    .toArray()
    .map((c) => c ** 2.2 * light.gain * light.exposureFactor)
}

test('rain is cool and moderated, a low sun is warm and the studio stays neutral', () => {
  const [r, g, b] = effective(rain)
  assert.ok(r >= 0.48 && r < g && g < b && b <= 0.65)
  const [red, green, blue] = effective(meadow)
  assert.ok(red <= 1.01 && red > green && green > blue && blue > b)
  const overcast = effective({ ...rain, irradiance: [0.4, 0.4, 0.4], rain: 0 })
  assert.ok(overcast[0] < overcast[2] && overcast[1] <= 0.65)
  const out = new Color()
  splatRecolor(meadow, out)
  assert.deepEqual(splatRecolor({ ...rain, portrait: true, gain: 2 }, out).toArray(), [1, 1, 1])
  assert.deepEqual(splatRecolor(rain, out), splatRecolor(rain), 'tint must not accumulate')
})

test('phone and film use their respective resolve gains once, with no boost for negative EV', () => {
  const phone = lensLevels({ mode: 1 }, 1, 1.08)
  const film = lensLevels({ mode: 2, finish: 'cinema' }, 1, 1.08)
  assert.deepEqual(phone, { gain: 2.16, exposureFactor: 1, optical: true })
  assert.deepEqual(film, { gain: 1.08, exposureFactor: 2 ** 0.54, optical: true })
  assert.deepEqual(lensLevels({ mode: 0 }, 1, 1.08), { gain: 1.08, exposureFactor: 1, optical: false })
  for (const levels of [phone, film]) {
    const sample = { ...rain, ...levels }
    assert.ok(splatRecolor(sample).g < splatRecolor(rain).g)
    effective(sample).forEach((c, i) => assert.ok(Math.abs(c - effective(rain)[i]) < 1e-6))
  }
  assert.deepEqual(splatRecolor({ ...rain, gain: 0.33 }), splatRecolor({ ...rain, gain: 1 }))
})

test('shadow proxy fits off-centre and planar splats, writes neither colour nor depth', () => {
  const proxy = splatShadowProxy(new Box3(new Vector3(-1, 0, 1), new Vector3(0, 2, 1)))
  try {
    assert.deepEqual(proxy.position.toArray(), [-0.5, 1, 1])
    assert.deepEqual(proxy.scale.toArray(), [0.39, 0.98, 0.05])
    assert.ok(proxy.visible && proxy.castShadow && !proxy.receiveShadow)
    assert.ok(!proxy.material.colorWrite && !proxy.material.depthWrite)
    assert.ok(proxy.geometry.index!.count <= 600)
  } finally {
    proxy.geometry.dispose()
    proxy.material.dispose()
  }
})

test('the panel and runtime require a palm and all three weighted right-arm segments', () => {
  const model: SplatRig = {
    format: 'forma.splat-companion.v1',
    attribution: { author: 'Forma', license: 'MITNC-1.0' },
    count: 3,
    palm: [0, 0.68, 0.12],
    bones: [
      { name: 'rightUpperArm', pivot: [0, 1.3, 0], weights: [[0, 1, 1]] },
      { name: 'rightForearm', pivot: [0, 1.05, 0], weights: [[1, 1, 1]] },
      { name: 'rightHand', pivot: [0, 0.75, 0.1], weights: [[2, 1, 1]] },
    ],
  }
  assert.ok(supportsSplatGrip(model))
  assert.ok(!supportsSplatGrip())
  assert.ok(!supportsSplatGrip({ ...model, palm: undefined }))
  assert.ok(!supportsSplatGrip({ ...model, bones: model.bones.slice(0, 2) }))
  const hand = model.bones[2]
  hand.pivot = model.bones[1].pivot
  assert.ok(!supportsSplatGrip(model))
  hand.pivot = [0, 0.75, 0.1]
  hand.weights[0][2] = 0
  assert.ok(!supportsSplatGrip(model))
})
