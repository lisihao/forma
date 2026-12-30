import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { importGlb } from '../src/spatial/glb'
import { compareShape, measureShape, type Soup } from '../tools/acceptance/shape'

const load = async (name: string): Promise<Soup[]> => {
  const asset = await importGlb(
    new Uint8Array(
      await readFile(new URL(`../public/plugins/forge-sculta/${name}.glb`, import.meta.url)),
    ),
    { identityMode: 'file-only' },
  )
  return asset.parts.flatMap((part) =>
    part.primitives.map((p) => ({ positions: p.positions, indices: p.indices })),
  )
}
const transform = (soups: Soup[], fn: (x: number, y: number, z: number) => number[]): Soup[] =>
  soups.map(({ positions, indices }) => {
    const out: number[] = []
    for (let i = 0; i < positions.length; i += 3)
      out.push(...fn(positions[i], positions[i + 1], positions[i + 2]))
    return { positions: out, indices }
  })
for (const name of ['espresso-pot', 'mini-pavilion'])
  test(`${name}: scale invariance and shape counterexamples`, async () => {
    const source = await load(name),
      m = measureShape(source)
    const same = compareShape(
      transform(source, (x, y, z) => [x * 2.3 + 10, y * 2.3 - 4, z * 2.3 + 8]),
      source,
    )
    for (const key of ['front', 'right', 'back', 'top'] as const)
      assert.ok(same[key] > 0.99, `${name} ${key}: ${same[key]}`)
    assert.ok(Math.abs(same.depthRatio - 1) < 1e-5)
    const flat = compareShape(
      transform(source, (x, y, z) => [x, y, z * 0.01]),
      source,
    )
    const thick = compareShape(
      transform(source, (x, y, z) => [x, y, z * 2]),
      source,
    )
    // Keep the original bounds while extruding the entire original front silhouette.
    let minZ = Infinity,
      maxZ = -Infinity
    for (const soup of source)
      for (let i = 2; i < soup.positions.length; i += 3) {
        minZ = Math.min(minZ, soup.positions[i])
        maxZ = Math.max(maxZ, soup.positions[i])
      }
    const forged = compareShape(
      transform(source, (x, y, z) => [x, y, z < (minZ + maxZ) / 2 ? minZ : maxZ]),
      source,
    )
    assert.ok(flat.depthRatio < 0.02 && flat.right < 0.7 && flat.top < 0.7, JSON.stringify(flat))
    assert.ok(thick.depthRatio > 1.99 && (thick.front < 0.8 || thick.back < 0.8), JSON.stringify(thick))
    assert.ok(forged.back < 0.9 || forged.right < 0.9 || forged.top < 0.9, JSON.stringify(forged))
    const summary = (v: ReturnType<typeof compareShape>) => ({
      front: v.front,
      right: v.right,
      back: v.back,
      top: v.top,
      depthRatio: v.depthRatio,
    })
    console.log(
      name,
      JSON.stringify({
        measure: m,
        same: summary(same),
        flat: summary(flat),
        thick: summary(thick),
        forged: summary(forged),
      }),
    )
  })
test('invalid geometry fails explicitly', () => {
  assert.throws(() => measureShape([]))
  assert.throws(() => measureShape([{ positions: [0, 0, 0, 1, 1, NaN, 2, 1, 0], indices: [0, 1, 2] }]))
})
