import test from 'node:test'
import assert from 'node:assert/strict'
import { architecture } from '../src/places/architecture'
import type { LayoutKind, Palette, SetDesign } from '../src/places/solid'

const layouts: LayoutKind[] = ['pavilion', 'loft', 'court']
const palettes: Palette[] = ['coast', 'grove', 'dusk']

// A conservative circular visitor is approximated by expanding axis-aligned blocks.
function reachability(scene: SetDesign) {
  const step = 0.1,
    radius = 0.18,
    n = 75
  const point = (i: number) => -3.7 + i * step
  const free = (x: number, z: number) =>
    x >= -3.7 + radius &&
    x <= 3.7 - radius &&
    z >= -3.7 + radius &&
    z <= 3.7 - radius &&
    scene.blocks.every(
      (b) => Math.abs(x - b.x) > b.w / 2 + radius || Math.abs(z - b.z) > b.d / 2 + radius,
    )
  const start = [37, Math.round((scene.home.at[2] + 3.7) / step)] as const
  const queue: [number, number][] = [[...start]],
    seen = new Set([start.join(',')])
  for (let k = 0; k < queue.length; k++) {
    const [i, j] = queue[k]
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const x = i + di,
        z = j + dj,
        key = `${x},${z}`
      if (x >= 0 && z >= 0 && x < n && z < n && !seen.has(key) && free(point(x), point(z))) {
        seen.add(key)
        queue.push([x, z])
      }
    }
  }
  return (x: number, z: number, within = 0.16) =>
    queue.some(([i, j]) => Math.hypot(point(i) - x, point(j) - z) <= within)
}

for (const layout of layouts)
  test(`${layout}: scene contract, surfaces and reachable actor spots`, () => {
    const scene = architecture(layout, 'coast', 42)
    assert.ok(scene.parts.length > 0 && scene.parts.length <= 340)
    assert.deepEqual(scene.home, { at: [0, 1.43, 1.85], look: [0, 1.1, -0.16], fov: 42 })
    assert.deepEqual(scene.surfaces[0], {
      key: 'bench',
      at: [0, 0.85, 0],
      w: 2.65,
      d: 1.05,
      yaw: 0,
      label: '工作台',
    })
    assert.deepEqual(scene.surfaces, [
      { key: 'bench', at: [0, 0.85, 0], w: 2.65, d: 1.05, yaw: 0, label: '工作台' },
      { key: 'left', at: [-2.75, 0.785, 0.45], w: 0.9, d: 0.56, yaw: 0, label: '左侧边柜' },
      { key: 'right', at: [2.75, 0.785, 0.45], w: 0.9, d: 0.56, yaw: 0, label: '右侧边柜' },
    ])
    // The entire advertised worktop is supported at the declared height, including the flush inlay.
    for (const x of [-1.2, -0.7, 0, 0.7, 1.2])
      for (const z of [-0.45, 0, 0.45]) {
        assert.ok(
          scene.parts.some(
            (p) =>
              p.shape === 'box' &&
              Math.abs(p.at[1] + p.size[1] / 2 - 0.85) < 1e-6 &&
              Math.abs(x - p.at[0]) <= p.size[0] / 2 &&
              Math.abs(z - p.at[2]) <= p.size[2] / 2,
          ),
          `unsupported worktop ${x},${z}`,
        )
      }
    if (layout === 'loft')
      assert.ok(
        scene.parts.some(
          (p) =>
            p.material === 'leather' &&
            p.size[1] <= 0.01 &&
            Math.abs(p.at[1] + p.size[1] / 2 - 0.85) < 1e-6,
        ),
      )
    assert.deepEqual(scene.actorSpots, [
      { at: [1.07, 0, -0.9], yaw: 0 },
      { at: [-1.5, 0, -1.8], yaw: 0.35 },
      { at: [1.9, 0, 1.95], yaw: -2.6 },
    ])
    if (layout === 'pavilion') {
      const leaves = scene.parts.filter((p) => p.material === 'leaves')
      const twigs = scene.parts.filter(
        (p) => p.shape === 'tube' && p.material === 'wood' && p.size[0] <= 0.01,
      )
      assert.ok(leaves.length >= 20 && twigs.length >= leaves.length)
      for (const leaf of leaves)
        assert.ok(
          twigs.some(
            (t) =>
              Math.hypot(leaf.at[0] - t.at[0], leaf.at[1] - t.at[1], leaf.at[2] - t.at[2]) <=
              t.size[1] / 2 + 0.005,
          ),
          'leaf has no nearby twig',
        )
    }
    for (const p of scene.parts) {
      assert.ok([...p.at, ...p.size, p.color].every(Number.isFinite))
      assert.ok(p.size.every((v) => v > 0))
      if (p.shape === 'vessel') {
        assert.ok(p.profile, 'vessel needs an explicit profile')
        const [base, belly, lip, waist, wall] = p.profile
        assert.equal(belly, p.size[0] / 2)
        assert.ok(base > 0 && lip > 0 && base <= belly && lip <= belly)
        assert.ok(wall > 0 && wall < base && wall < lip && waist >= 0 && waist <= 1)
      }
    }
    for (const b of scene.blocks)
      assert.ok([b.x, b.z, b.w, b.d].every(Number.isFinite) && b.w > 0 && b.d > 0)
    const reachable = reachability(scene)
    for (const spot of scene.actorSpots)
      assert.ok(reachable(spot.at[0], spot.at[2]), `actor ${spot.at} unreachable`)
    assert.ok(reachable(0, 0.525 + 0.3, 0.2), 'workbench front inaccessible')
    for (const surface of scene.surfaces.slice(1)) {
      assert.ok(
        reachable(surface.at[0], surface.at[2] + surface.d / 2 + 0.3, 0.2),
        `${surface.key} inaccessible`,
      )
    }
    // The horizontal centre of the panorama remains open at standing eye height.
    assert.ok(
      !scene.parts.some(
        (p) =>
          p.shape === 'box' &&
          Math.abs(p.at[0]) < p.size[0] / 2 &&
          p.at[2] < -1 &&
          p.at[1] - p.size[1] / 2 < 1.4 &&
          p.at[1] + p.size[1] / 2 > 1.4,
      ),
    )
    // No small objects are placed above the main worktop in its footprint.
    assert.ok(
      !scene.parts.some(
        (p) =>
          Math.abs(p.at[0]) < 1.325 && Math.abs(p.at[2]) < 0.525 && p.at[1] > 0.85 && p.at[1] < 1.6,
      ),
    )
  })

test('seeded layouts are reproducible, distinct, and support all palettes', () => {
  for (const layout of layouts)
    for (const palette of palettes) {
      const scene = architecture(layout, palette, 8)
      assert.deepEqual(scene, architecture(layout, palette, 8))
      assert.notDeepEqual(scene.parts, architecture(layout, palette, 9).parts)
    }
  assert.notDeepEqual(
    architecture('pavilion', 'coast', 8).parts,
    architecture('court', 'coast', 8).parts,
  )
})
