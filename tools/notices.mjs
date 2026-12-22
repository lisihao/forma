import { readFile, writeFile } from 'node:fs/promises'
const parts = [
  'Forma · third-party notices\n\nThe resources served by the demo are local. See docs/assets.md and docs/places for artist credits and model provenance.',
]
for (const key of ['@fontsource-variable/geist', 'lucide', 'three', 'zod', 'meshoptimizer']) {
  const root = 'node_modules/' + key
  const meta = JSON.parse(await readFile(root + '/package.json', 'utf8'))
  parts.push(
    key + ' ' + meta.version + ' · ' + meta.license,
    await readFile(root + (key === 'meshoptimizer' ? '/LICENSE.md' : '/LICENSE'), 'utf8'),
  )
}
await writeFile('public/NOTICES.txt', parts.join('\n\n').trimEnd() + '\n')
