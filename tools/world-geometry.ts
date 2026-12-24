/** Bake inexpensive, synchronous collision proxies from the exact meshes the player loads.
 * Run with node --import tsx tools/world-geometry.ts after changing a catalogue mesh. */
import { readFile, writeFile } from 'node:fs/promises'
import { importGlb } from '../src/spatial/glb'
import { worldResourcePaths } from '../src/composer/world-resources'

const manifest: Record<string, unknown> = {}
for (const path of worldResourcePaths.filter((p) => p.endsWith('.glb'))) {
  const bytes = await readFile(new URL('../public' + path, import.meta.url))
  const asset = await importGlb(new Uint8Array(bytes))
  manifest[path] = { digest: asset.digest, parts: asset.parts.map((p) => p.proxy) }
}
await writeFile(
  new URL('../src/composer/world-geometry.json', import.meta.url),
  JSON.stringify(manifest, null, 2) + '\n',
)
