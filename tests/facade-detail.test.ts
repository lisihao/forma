import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { facadeAssembly } from '../src/world-ir/facade-rule'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'
import { brickPattern } from '../plugins/material-matsynth/brick-pattern'

const observation = {
  description: 'House',
  roof: 'gable',
  storeys: 2,
  windows: 6,
  doors: 1,
  widthRatio: 1.8,
  wallColour: 'red',
  uncertainty: 'not measured',
  massing: 'right',
}
function pieces(config: unknown) {
  return compileAssembly(assemblySchema.parse(config)).steps.flatMap((s) => s.pieces)
}

test('wing ridge ends at the main gable surface over editable dimensions', () => {
  const base = facadeAssembly(observation, { width: 11, depth: 8.65 })
  for (const width of [5, 11, 24, 30])
    for (const depth of [2, 8.65, 20, 30])
      for (const projection of [0.4, 1.2, 2.4]) {
        const all = pieces({ ...base, values: { width, depth, wing_projection: projection } })
        const ridge = all.find(
          (p) =>
            p.component === 'wing' && p.finish === 'stone' && p.size[0] === 0.16 && p.size[1] === 0.16,
        )!
        const main = all.find((p) => !p.component && p.finish === 'slate' && p.rotate[0] > 0)!
        assert.ok(ridge && main)
        const normal = new THREE.Vector3(0, 1, 0).applyEuler(
          new THREE.Euler(...(main.rotate.map(THREE.MathUtils.degToRad) as [number, number, number])),
        )
        const onSurface = new THREE.Vector3(...main.at).addScaledVector(normal, main.size[1] / 2)
        const rearZ = ridge.at[2] - ridge.size[2] / 2
        const upperRear = new THREE.Vector3(ridge.at[0], ridge.at[1] + ridge.size[1] / 2, rearZ)
        assert.ok(
          Math.abs(upperRear.sub(onSurface).dot(normal)) < 0.002,
          'ridge ends on the main roof surface',
        )
        assert.ok(rearZ >= 0 && rearZ <= depth / 2, 'join stays on the front slope')
        assert.ok(Math.abs(ridge.at[2] + ridge.size[2] / 2 - (depth / 2 + projection + 0.3)) < 1e-8)
      }
})

test('hip and flat main roofs use low wing covers that follow editable depth', () => {
  for (const roof of ['hip', 'flat', 'shed']) {
    const base = facadeAssembly({ ...observation, roof }, { width: 11, depth: 8.65 })
    for (const projection of [0.4, 1.2, 2.4]) {
      const wing = pieces({ ...base, values: { wing_projection: projection } }).filter(
        (p) => p.component === 'wing',
      )
      const roofCover = wing.find((p) => p.finish === 'stone' && p.size[1] === 0.18)!
      assert.ok(roofCover)
      assert.equal(roofCover.size[2], projection + 0.3)
      assert.ok(roofCover.at[1] + roofCover.size[1] / 2 <= (roof === 'hip' ? 6 : 6.18) + 1e-9)
      assert.equal(
        wing.some((p) => p.shape === 'prism'),
        false,
      )
    }
  }
})
test('terrace rails retain a safe three-sided footprint, independent of wing and edge bays', () => {
  let sawWide = false,
    sawLimited = false
  for (const massing of ['single', 'left', 'right', 'center']) {
    const base = facadeAssembly(
      {
        ...observation,
        roof: 'hip',
        wallColour: 'white',
        massing,
        terrace: 'present',
        porch: 'present',
        windows: 8,
        doors: 2,
      },
      { width: 12, depth: 8 },
    )
    for (const reach of [0.5, 1.2, 1.5]) {
      const all = pieces({ ...base, values: { terrace_projection: reach } })
      const terrace = all.filter((p) => p.component === 'terrace')
      const deck = terrace.find((p) => p.finish === 'oak')!
      const door = terrace.find((p) => p.finish === 'glass')!
      const rail = terrace.filter((p) => p.finish === 'metal')
      assert.ok(deck && door && rail.length > 10)
      assert.equal(deck.at[0], door.at[0])
      assert.equal(deck.size[2], reach)
      assert.ok(rail.every((p) => p.tint === '#bc9a70'))
      const top = rail.filter((p) => p.at[1] > 4 && p.size[1] < 0.1)
      assert.equal(top.length, 3)
      assert.equal(top.filter((p) => p.size[2] === reach).length, 2)
      const span = deck.size[0]
      if (span > 3) sawWide = true
      if (span < 2) sawLimited = true
      const wingWalls = all.filter(
        (p) => p.component === 'wing' && p.size[0] === 0.18 && p.size[1] === 6 && p.size[2] === 1.2,
      )
      if (wingWalls.length) {
        const wingMin = Math.min(...wingWalls.map((p) => p.at[0] - p.size[0] / 2))
        const wingMax = Math.max(...wingWalls.map((p) => p.at[0] + p.size[0] / 2))
        assert.ok(
          deck.at[0] + span / 2 <= wingMin || deck.at[0] - span / 2 >= wingMax,
          'deck does not cross wing walls',
        )
      }
    }
  }
  assert.ok(sawWide && sawLimited, 'layout handles both free and constrained neighbours')
})

function oldBrick(side: number, value: number, tint: number) {
  const rgb = [(tint >> 16) & 255, (tint >> 8) & 255, tint & 255],
    out = new Uint8Array(side * side * 4)
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const row = Math.floor((y / side) * 2),
        ry = ((y / side) * 2) % 1,
        cx = ((x / side) * 2 + row * 0.5) % 1
      const mortar = Math.min(ry, 1 - ry) < 0.067 || Math.min(cx, 1 - cx) < 0.023
      const brick = Math.floor((x / side) * 2 + row * 0.5) % 2,
        variation = 0.93 + ((brick * 17 + row * 29) % 13) / 100
      for (let c = 0; c < 3; c++)
        out[(y * side + x) * 4 + c] = mortar
          ? [194, 184, 171][c]
          : Math.min(255, Math.round(((value * rgb[c]) / 255) * variation * 1.35))
    }
  return out
}
function distantContrast(data: ArrayLike<number>, side: number) {
  const cells: number[] = []
  for (let y = 0; y < side; y += 8)
    for (let x = 0; x < side; x += 8) {
      let sum = 0
      for (let dy = 0; dy < 8; dy++)
        for (let dx = 0; dx < 8; dx++) {
          const i = ((y + dy) * side + x + dx) * 4
          sum += (data[i] + data[i + 1] + data[i + 2]) / 3
        }
      cells.push(sum / 64)
    }
  const mean = cells.reduce((a, b) => a + b, 0) / cells.length
  return { mean, contrast: Math.sqrt(cells.reduce((a, b) => a + (b - mean) ** 2, 0) / cells.length) }
}
test('brick keeps bounded colour and stronger coarse-scale joint contrast with mipmapped filtering', () => {
  const side = 128,
    tint = 0xae7165
  const source = new THREE.DataTexture(new Uint8Array(side * side * 4).fill(175), side, side)
  const texture = brickPattern(source, tint),
    data = texture.image.data as Uint8Array
  const baseline = distantContrast(oldBrick(side, 175, tint), side),
    changed = distantContrast(data, side)
  assert.ok(changed.contrast > baseline.contrast, 'coarse averaging retains more joint contrast')
  assert.ok(changed.mean > 95 && changed.mean < 150, 'mean luminance avoids black and clipped white')
  assert.equal(texture.generateMipmaps, true)
  assert.equal(texture.minFilter, THREE.LinearMipmapLinearFilter)
  assert.equal(texture.magFilter, THREE.LinearFilter)
  assert.ok(texture.anisotropy >= 8)
  for (let i = 0; i < data.length; i += 4)
    assert.ok(data[i] <= 232 && data[i + 1] <= 232 && data[i + 2] <= 232)
  texture.dispose()
  source.dispose()
})
