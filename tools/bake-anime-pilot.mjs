// Bake only the reviewed MIT tree. No editor, DOM, Clay binaries, browser or download.
// See docs/habitat/anime-pilot-actor.md for the blob-filtered checkout.
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { build } from 'esbuild'
import { BufferGeometry, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'meshoptimizer/decoder'
import { packPilot } from './anime-pilot/glb.mjs'
import { optimizePilot } from './anime-pilot/optimize.mjs'
import { splitPilot } from './anime-pilot/split.mjs'

const args = process.argv.slice(2)
if (args.length && (args.length !== 1 || args[0] !== '--check'))
  throw Error('Usage: node tools/bake-anime-pilot.mjs [--check]')
const revision = 'acd77b1dc71295ae664a1c0c40779b85bf34cda2'
const project = fileURLToPath(new URL('../', import.meta.url))
const source = resolve(project, '.local/anime-pilot')
const output = resolve(project, 'public/plugins/actor-anime-code')
const git = (...args) =>
  execFileSync('git', ['-C', source, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
  }).trim()
const sheets = ['clear.png', 'coat.png', 'legs.png']
const inputs = [
  'models',
  'src/player',
  'src/world/light.ts',
  ...sheets.map((n) => 'assets/textures/' + n),
]
if (git('rev-parse', 'HEAD') !== revision || git('status', '--porcelain', '--', ...inputs))
  throw Error(
    'Expected clean anime-pilot sources at ' + revision + '. See docs/habitat/anime-pilot-actor.md',
  )

async function sculpt() {
  const temp = await mkdtemp(resolve(project, '.local/pilot-'))
  try {
    // Keep the upstream tables, contact-ray bake and clip builder intact. Only
    // scheduling and event markers belong to the original viewer.
    const outfile = resolve(temp, 'bake.mjs')
    await build({
      entryPoints: [resolve(source, 'models/pilot.ts')],
      platform: 'node',
      format: 'esm',
      target: 'node22',
      bundle: true,
      outfile,
      external: ['three'],
      alias: { 'clay/modeling': resolve(project, 'tools/anime-pilot/modeling.mjs') },
      plugins: [
        {
          name: 'pilot-offline',
          setup(builder) {
            builder.onResolve({ filter: /^clay$/ }, () => ({ path: 'clay', namespace: 'pilot' }))
            builder.onLoad({ filter: /.*/, namespace: 'pilot' }, () => ({
              contents:
                'export const task = { async wait() {} }; export function setAnimationMarkers(clip, markers) { clip.markers = markers }',
            }))
          },
        },
      ],
    })
    const { default: bake } = await import(pathToFileURL(outfile).href)
    return await bake()
  } finally {
    await rm(temp, { force: true, recursive: true })
  }
}

// These RGB masks encode signed distances and alpha, so keep every channel
// and texel. Combine IDAT chunks and choose the shortest lossless deflate.
function optimizePng(png) {
  const blocks = []
  let start, end
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at)
    if (png.toString('ascii', at + 4, at + 8) === 'IDAT') {
      start ??= at
      end = at + size + 12
      blocks.push(png.subarray(at + 8, end - 4))
    }
    at += size + 12
  }
  let best = Buffer.concat(blocks)
  const rows = inflateSync(best)
  for (const strategy of [0, 1, 3]) {
    const trial = deflateSync(rows, { level: 9, memLevel: 9, strategy })
    if (trial.length < best.length) best = trial
  }
  const chunk = Buffer.alloc(best.length + 12)
  chunk.writeUInt32BE(best.length)
  chunk.write('IDAT', 4)
  best.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), best.length + 8)
  return Buffer.concat([png.subarray(0, start), chunk, png.subarray(end)])
}

// On the closed scalp the endpoints coincide. The strand generator can
// propagate a zero tangent down a whole column. Repair only missing normals,
// retaining the artist's normals (including ink edges) everywhere else.
function repairNormals({ index, attributes: { position, normal } }) {
  const missing = []
  const vector = new Vector3()
  for (let i = 0; i < normal.count; i++)
    if (vector.fromBufferAttribute(normal, i).lengthSq() < 1e-10) missing.push(i)
  if (!missing.length) return
  const surface = new BufferGeometry().setIndex(index).setAttribute('position', position)
  surface.computeVertexNormals()
  for (const i of missing) {
    vector.fromBufferAttribute(surface.attributes.normal, i)
    if (vector.lengthSq() < 1e-10) {
      // A collapsed end can have only zero-area faces. Borrow the normal of
      // the closest healthy vertex on this same part.
      const at = new Vector3().fromBufferAttribute(position, i)
      const point = new Vector3(),
        candidate = new Vector3()
      let distance = Infinity
      for (let j = 0; j < position.count; j++) {
        const d = point.fromBufferAttribute(position, j).distanceToSquared(at)
        if (d >= distance || candidate.fromBufferAttribute(normal, j).lengthSq() < 1e-10) continue
        distance = d
        vector.copy(candidate)
      }
    }
    if (vector.lengthSq() < 1e-10) throw Error('Normal has no valid neighbour')
    normal.setXYZ(i, vector.x, vector.y, vector.z)
  }
  surface.dispose()
}

function compareIndices(before, after) {
  // Meshopt can cycle a triangle's indices; a reflection would break ink.
  const a = before.array,
    b = after.array
  if (a.length !== b.length || a.length % 3) throw Error('Bad triangle count')
  for (let j = 0; j < a.length; j += 3) {
    if (
      ![0, 1, 2].some(
        (k) =>
          a[j] === b[j + k] && a[j + 1] === b[j + ((k + 1) % 3)] && a[j + 2] === b[j + ((k + 2) % 3)],
      )
    )
      throw Error('Triangle changed at ' + j / 3)
  }
}

const { root, animations } = await sculpt()
root.traverse((o) => {
  if (!o.isSkinnedMesh) return
  repairNormals(o.geometry)
  // A few painted bevels interpolate normals without restoring unit length.
  o.geometry.normalizeNormals()
})
const clips = animations.filter((c) => c.name === 'Idle_Loop' || c.name === 'Walk_Loop')
const packed = await packPilot(root, clips, revision)
const { bytes: optimized } = await optimizePilot(packed)
const { pilot: glb, pistol } = splitPilot(optimized)
// Verify the actual browser decoder before replacing any committed asset.
const check = await new GLTFLoader()
  .setMeshoptDecoder(MeshoptDecoder)
  .parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '')
const checkPistol = await new GLTFLoader()
  .setMeshoptDecoder(MeshoptDecoder)
  .parseAsync(pistol.buffer.slice(pistol.byteOffset, pistol.byteOffset + pistol.byteLength), '')
if (check.animations.length !== 2 || check.animations.some((c) => !c.validate()))
  throw Error('Failed animation round trip')
for (const clip of clips) {
  const decoded = check.animations.find((c) => c.name === clip.name)
  if (!decoded || decoded.tracks.length !== clip.tracks.length)
    throw Error('Lost animation ' + clip.name)
  for (const track of clip.tracks) {
    const next = decoded.tracks.find((t) => t.name === track.name)
    if (
      !next ||
      !['times', 'values'].every(
        (k) => track[k].length === next[k].length && track[k].every((v, i) => v === next[k][i]),
      )
    )
      throw Error('Changed animation samples: ' + track.name)
  }
}
const bind = root.getObjectByName('Torso').skeleton
const loaded = check.scene.getObjectByName('Torso').skeleton
if (
  loaded.bones.length !== bind.bones.length ||
  bind.bones.some(
    (bone, i) =>
      bone.name !== loaded.bones[i].name ||
      bind.boneInverses[i].elements.some(
        (v, j) => Math.fround(v) !== loaded.boneInverses[i].elements[j],
      ),
  )
)
  throw Error('Changed joint palette or inverse bind matrix')
for (const name of ['Torso', 'Legs', 'Coat', 'Face', 'Hair', 'Pistol']) {
  const before = root.getObjectByName(name)
  const after = (name === 'Pistol' ? checkPistol.scene : check.scene).getObjectByName(name)
  if (
    !after?.isSkinnedMesh ||
    !after.skeleton.getBoneByName('Head') ||
    before.geometry.index.count !== after.geometry.index.count
  )
    throw Error('Lost mesh: ' + name)
  compareIndices(before.geometry.index, after.geometry.index)
  for (const [key, attr] of Object.entries(before.geometry.attributes)) {
    const decoded = after.geometry.getAttribute(key === 'color' ? '_paint' : key)
    const tolerance = key === 'uv' ? 0.002 : key === 'position' ? 0.00001 : 0.001
    if (
      attr.array.length !== decoded.array.length ||
      !decoded.array.every((v, i) => Math.abs(v - attr.array[i]) <= tolerance)
    )
      throw Error('Precision loss in ' + name + ' ' + key)
  }
}
const files = { 'pilot.glb': glb, 'pistol.glb': pistol }
for (const name of sheets)
  files[name] = optimizePng(await readFile(resolve(source, 'assets/textures', name)))
for (const name of ['coat'])
  files[name + '.webp'] = execFileSync(
    'cwebp',
    ['-quiet', '-lossless', '-exact', '-o', '-', '--', '-'],
    {
      input: files[name + '.png'],
      maxBuffer: 4 * 1024 * 1024,
    },
  )
await mkdir(output, { recursive: true })
for (const [name, bytes] of Object.entries(files)) {
  const path = resolve(output, name)
  if (args.length) {
    if (!(await readFile(path)).equals(bytes)) throw Error('Baked asset differs: ' + name)
  } else await writeFile(path, bytes)
  console.log(name, bytes.length, 'bytes')
}
