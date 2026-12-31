import { strict as assert } from 'node:assert'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import * as THREE from 'three'
import { decodePilot } from '../plugins/actor-anime-code/runtime'

// Canonical split-pilot streams used by contact and procedural hair painting.
// A future asset change should deliberately reassess these invariants.
const preserved = {
  Torso: {
    position: 'ea20fd2f0e5124770838577843bec25ea47e44cac035f9507e097d0038313632',
    skinWeight: '6ff0bc463ff584245e4d6726c357c675ba22c11f49b6a86029a7bc7bd49d6f1e',
  },
  Hair: {
    uv: '14ca848de97d296685138f63c4e21d91dad508ee188168ae523acd261440007b',
    _paint: '19671706cd0cc6e85d264750afda698f1ca703baaa587de7110fe06584507083',
  },
}
test('compressed pilot preserves authored hand and hair streams', async () => {
  const gltf = await decodePilot(
    await readFile(new URL('../public/plugins/actor-anime-code/pilot.glb', import.meta.url)),
  )
  for (const [name, attrs] of Object.entries(preserved)) {
    const mesh = gltf.scene.getObjectByName(name) as THREE.SkinnedMesh
    assert.ok(mesh?.isSkinnedMesh)
    for (const [key, hash] of Object.entries(attrs)) {
      const attr = mesh.geometry.getAttribute(key)
      const a = attr.array
      assert.equal(
        createHash('sha256')
          .update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
          .digest('hex'),
        hash,
        `${name}.${key}`,
      )
    }
  }
})
