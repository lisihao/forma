import { readFile, writeFile, readdir } from 'node:fs/promises'
const parts = [
  `Forma · third-party notices

See docs/assets.md and docs/places for bundled artist credits and model provenance.

NVIDIA SimReady Assets (CC BY 4.0)
Source: https://huggingface.co/datasets/nvidia/simready-assets
License: https://creativecommons.org/licenses/by/4.0/

Forma includes only a compact directory index with derived categories and bilingual
search labels. No NVIDIA SimReady USD models, textures or converted geometry are
bundled in the repository or player. Online previews load metadata and a thumbnail
on request. The CLI downloads one selected package into the user's local cache.
Documentation screenshots show the attributed previews in the Forma interface.`,
]
for (const key of ['@fontsource-variable/geist', 'lucide', 'three', 'zod', 'meshoptimizer']) {
  const root = 'node_modules/' + key
  const meta = JSON.parse(await readFile(root + '/package.json', 'utf8'))
  parts.push(
    key + ' ' + meta.version + ' · ' + meta.license,
    await readFile(root + (key === 'meshoptimizer' ? '/LICENSE.md' : '/LICENSE'), 'utf8'),
  )
}
// Follow the furniture parser's runtime dependencies, including nested versions.
const packages = JSON.parse(await readFile('package-lock.json', 'utf8')).packages
const seen = new Set()
async function notices(path) {
  if (seen.has(path)) return
  seen.add(path)
  const meta = packages[path]
  const license = (await readdir(path)).find((k) => /^LICENSE(?:\.txt)?$/i.test(k))
  if (!license) throw Error('Missing notice for ' + path)
  parts.push(
    path.split('/').at(-1) + ' ' + meta.version + ' · ' + meta.license,
    await readFile(path + '/' + license, 'utf8'),
  )
  for (const key of Object.keys(meta.dependencies ?? {})) {
    let scope = path
    while (scope && !packages[scope + '/node_modules/' + key])
      scope = scope.split('/').slice(0, -2).join('/')
    await notices((scope ? scope + '/' : '') + 'node_modules/' + key)
  }
}
for (const name of ['css-select', 'domutils', 'htmlparser2']) await notices('node_modules/' + name)
parts.push(
  'GNM Body 4.0 · Copyright 2026 Google LLC · Apache-2.0\n' +
    'https://github.com/google/GNM · https://huggingface.co/google/gnm-v4\n' +
    'public/guide/lin.fgm is a modified, dressed character. Forma selected an identity, fitted expression controls, retained exposed mesh regions, reduced weights and added original geometry. See docs/home-assets.md.',
  await readFile('tools/gnm/LICENSE', 'utf8'),
)
// The hand-curated asset provenance and bundled Basis notices follow the
// generated dependency list. Updating package licences must preserve them.
let assets = await readFile('tools/asset-notices.txt', 'utf8')
for (const [marker, path] of [
  ['{{pixivLicense}}', 'node_modules/@pixiv/three-vrm/LICENSE'],
  ['{{matsynthLicense}}', 'third_party/matsynth/LICENSE-MPL-2.0'],
  ['{{sparkLicense}}', 'node_modules/@sparkjsdev/spark/LICENSE'],
]) {
  if (!assets.includes(marker)) throw Error('Missing asset notice for ' + path)
  const license = await readFile(path, 'utf8')
  assets = assets.replace(marker, () => license.trimEnd())
}
parts.push(assets)
await writeFile(
  'public/NOTICES.txt',
  parts
    .join('\n\n')
    .replace(/[ \t]+$/gm, '')
    .trimEnd() + '\n',
)
