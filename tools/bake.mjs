#!/usr/bin/env node
// Rebuild the public offline scan catalogue from a verified Poly Haven collection.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(process.argv[2] ?? path.join(project, '.local/scans'))
const out = path.join(project, 'public/objects')
const cataloguePath = path.join(project, 'src/catalogue/scans.json')
const docsPath = path.join(project, 'docs/assets.md')
const entries = [
  ['antique_ceramic_vase_01', 'vase'],
  ['carved_wooden_elephant', 'elephant'],
  ['lambis_shell', 'shell'],
  ['brass_vase_02', 'brass'],
  ['bronze_whale_statue', 'whale'],
  ['jug_01', 'jug'],
  ['ceramic_vase_03', 'slender'],
  ['ceramic_vase_01', 'ceramic'],
  ['marble_bust_01', 'bust'],
  ['wooden_bowl_01', 'bowl'],
  ['seadogs_compass', 'compass'],
  ['wicker_basket_01', 'basket'],
]
const sha = (data) => createHash('sha256').update(data).digest('hex')
const within = (base, p) => p.startsWith(base + path.sep)
function safeFile(dir, relative) {
  if (
    typeof relative !== 'string' ||
    !relative ||
    path.isAbsolute(relative) ||
    relative.includes('\\') ||
    relative.split('/').some((p) => !p || p === '.' || p === '..')
  )
    throw Error('Unsafe source path')
  const realRoot = fs.realpathSync(dir),
    file = fs.realpathSync(path.join(realRoot, relative))
  if (!within(realRoot, file) || !fs.statSync(file).isFile())
    throw Error('Source file escapes asset directory')
  return file
}
function verifyFile(dir, f) {
  if (!f || !/^[a-f0-9]{64}$/.test(f.sha256)) throw Error('Missing recorded source digest')
  const file = safeFile(dir, f.path),
    data = fs.readFileSync(file)
  if (data.length !== f.bytes || sha(data) !== f.sha256) throw Error('Source size or SHA-256 mismatch')
  return { file, data }
}
function texture(g, ref) {
  const t = g.textures?.[ref?.index],
    image = g.images?.[t?.source]
  if (!image?.uri || (ref.texCoord ?? 0) !== 0) throw Error('Missing or unsupported material texture')
  return image.uri
}
function inspectMesh(bytes) {
  if (bytes.length < 16 || bytes.toString('ascii', 0, 4) !== 'FMS1') throw Error('Invalid FMS1 header')
  const vertices = bytes.readUInt32LE(4),
    count = bytes.readUInt32LE(8)
  if (!vertices || !count || count % 3 || bytes.length !== 16 + vertices * 32 + count * 4)
    throw Error('Invalid FMS1 length')
  let radius = 0,
    min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < vertices; i++) {
    const p = 16 + i * 32,
      xyz = [0, 1, 2].map((j) => bytes.readFloatLE(p + j * 4))
    const values = Array.from({ length: 8 }, (_, j) => bytes.readFloatLE(p + j * 4))
    if (values.some((v) => !Number.isFinite(v))) throw Error('Non-finite vertex or UV')
    for (let j = 0; j < 3; j++) {
      min[j] = Math.min(min[j], xyz[j])
      max[j] = Math.max(max[j], xyz[j])
    }
    radius = Math.max(radius, Math.hypot(xyz[0], xyz[2]))
  }
  for (let i = 0; i < count; i++)
    if (bytes.readUInt32LE(16 + vertices * 32 + i * 4) >= vertices)
      throw Error('Mesh index out of range')
  if (Math.abs(min[1]) > 1e-5 || Math.abs(min[0] + max[0]) > 1e-5 || Math.abs(min[2] + max[2]) > 1e-5)
    throw Error('Mesh is not grounded and centered')
  return { vertices, triangles: count / 3, radius, size: max.map((v, i) => v - min[i]) }
}
function main() {
  if (process.argv.length > 3) throw Error('Usage: node tools/bake.mjs [local-input-root]')
  const sourceManifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
  const jobs = entries.map(([id, key]) => {
    const record = sourceManifest.results?.find((x) => x.id === id && x.status === 'ok')
    if (!record) throw Error(`Missing verified model: ${id}`)
    const dir = path.join(root, id),
      gltfRec = record.files.find((f) => f.role === 'gltf')
    const g = JSON.parse(verifyFile(dir, gltfRec).data),
      material = g.materials?.[0]
    if (
      g.materials?.length !== 1 ||
      !material?.normalTexture ||
      !material.pbrMetallicRoughness?.baseColorTexture ||
      !material.pbrMetallicRoughness?.metallicRoughnessTexture
    )
      throw Error(`Missing required material channel: ${id}`)
    const pbr = material.pbrMetallicRoughness
    const imageRefs = [
      texture(g, pbr.baseColorTexture),
      texture(g, pbr.metallicRoughnessTexture),
      texture(g, material.normalTexture),
    ]
    const images = imageRefs.map((uri) => {
      const file = record.files.find((f) => f.path === uri)
      const read = verifyFile(dir, file)
      if (!/\.jpe?g$/i.test(uri) || read.data[0] !== 0xff || read.data[1] !== 0xd8)
        throw Error(`Non-JPEG texture: ${id}`)
      return read
    })
    for (const b of g.buffers || [])
      verifyFile(
        dir,
        record.files.find((f) => f.path === b.uri),
      )
    const occlusion = material.occlusionTexture
      ? texture(g, material.occlusionTexture) === imageRefs[1]
      : false
    return { id, key, dir, record, images, occlusion }
  })
  fs.mkdirSync(out, { recursive: true })
  fs.mkdirSync(path.dirname(cataloguePath), { recursive: true })
  fs.mkdirSync(path.dirname(docsPath), { recursive: true })
  const catalogue = {},
    docs = []
  for (const j of jobs) {
    const temporary = path.join(out, `.bake-${randomUUID()}`),
      tempMesh = temporary + '.mesh'
    try {
      const proc = spawnSync(
        process.execPath,
        [path.join(project, 'tools/scan.mjs'), j.dir, temporary, '18000'],
        { cwd: project, encoding: 'utf8', maxBuffer: 1_000_000 },
      )
      if (proc.error || proc.status !== 0) {
        const reason = (proc.stderr || proc.error?.message || 'conversion failed')
          .replaceAll(root, '<input>')
          .replaceAll(project, '<project>')
          .trim()
        throw Error(`scan failed for ${j.id}: ${reason}`)
      }
      const result = JSON.parse(proc.stdout.trim()),
        mesh = fs.readFileSync(tempMesh),
        checked = inspectMesh(mesh)
      if (
        checked.vertices !== result.vertices ||
        checked.triangles !== result.triangles ||
        checked.triangles > 18000 ||
        checked.size.some((v, i) => Math.abs(v - result.size[i]) > 1e-5)
      )
        throw Error(`Mesh verification failed for ${j.id}`)
      const targets = [
        [`${j.key}.mesh`, mesh],
        ...j.images.map((im, i) => [`${j.key}${['', '-arm', '-normal'][i]}.jpg`, im.data]),
      ]
      for (const [name, data] of targets) fs.writeFileSync(path.join(out, name), data)
      catalogue[j.key] = {
        size: checked.size,
        radius: checked.radius,
        triangles: checked.triangles,
        vertices: checked.vertices,
        metallicFactor: result.metallicFactor,
        roughnessFactor: result.roughnessFactor,
        baseColorFactor: result.baseColorFactor,
        occlusion: j.occlusion,
        source: j.record.page,
      }
      docs.push({
        id: j.id,
        key: j.key,
        name: j.record.name,
        authors: j.record.authors,
        page: j.record.page,
        original: j.record.triangles,
        converted: checked.triangles,
        images: j.record.files.filter((f) =>
          j.images.some((im) => im.file === safeFile(j.dir, f.path)),
        ),
        targets: targets.map(([name, data]) => ({ name, sha256: sha(data) })),
      })
      console.log(`${j.key}: ${checked.triangles} triangles, ${checked.vertices} vertices`)
    } finally {
      if (fs.existsSync(tempMesh)) fs.unlinkSync(tempMesh)
    }
  }
  fs.writeFileSync(cataloguePath, JSON.stringify(catalogue, null, 2) + '\n')
  const lines = [
    '# Public assets',
    '',
    'The object models and texture files below originate from [Poly Haven](https://polyhaven.com/) and are provided under [CC0](https://polyhaven.com/license). The original models were simplified locally into static FMS1 meshes with `node tools/scan.mjs <asset-directory> <output-stem> 18000`; texture JPEGs are unmodified official 1K images. Source and destination SHA-256 values can be verified against the offline collection manifest.',
    '',
    'Rebuild offline with `node tools/bake.mjs [local-input-root]`; the default input is `.local/scans`. The input root must contain `manifest.json` and the listed model directories. No network access is used. The converter may simplify further to meet the 18,000-triangle budget while preserving seams.',
    '',
    'The `-arm.jpg` names follow a shared public naming convention. Elephant, slender and bust use the original **roughness-only** grayscale JPEGs from the source glTF; their metallic factor is zero. Consult `occlusion` in the catalogue before using R as ambient occlusion. All twelve source glTF materials omit an explicit occlusion texture, so this flag is false. The whale material also specifies a glTF specular-color extension which this catalogue does not encode.',
    '',
    '| Key | Source and author | Original triangles | FMS1 triangles |',
    '| --- | --- | ---: | ---: |',
  ]
  for (const d of docs)
    lines.push(
      `| ${d.key} | [${d.name}](${d.page}) — ${Object.keys(d.authors || {}).join(', ')} | ${d.original} | ${d.converted} |`,
    )
  lines.push('', '## Public resource SHA-256', '')
  for (const d of docs) {
    lines.push(`### ${d.key}`, '')
    for (const f of d.targets) lines.push(`- \`${f.name}\`: \`${f.sha256}\``)
    lines.push('')
  }
  lines.push(
    '## Other scene assets',
    '',
    'See [wood](places/wood.md), [panoramas](places/scenery.md), and [characters](places/characters.md) for their sources, authors, licensing and hashes.',
  )
  fs.writeFileSync(docsPath, lines.join('\n') + '\n')
}
try {
  main()
} catch (error) {
  let message = String(error?.message ?? error)
    .replaceAll(root, '<input>')
    .replaceAll(project, '<project>')
  console.error(`bake: ${message}`)
  process.exitCode = 1
}
