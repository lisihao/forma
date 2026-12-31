import { readFile, writeFile } from 'node:fs/promises'
import { renderLumen } from './lumen-bridge.ts'
import { shotSchema } from './lumen-scene.ts'

const [, , input, output, recipe] = process.argv
if (!input || !output)
  throw Error('node --import tsx tools/render/lumen.ts input.glb output.png [shot.json]')
const settings = shotSchema.parse(recipe ? JSON.parse(await readFile(recipe, 'utf8')) : {})
if (!output.toLowerCase().endsWith(settings.orbit ? '.mp4' : '.png'))
  throw Error('环绕镜头请输出 .mp4，单帧请输出 .png。')
const { data, scene, receipt } = await renderLumen(await readFile(input), settings)
await Promise.all([
  writeFile(output, data),
  writeFile(output + '.scene.json', JSON.stringify(scene, null, 2) + '\n'),
  writeFile(output + '.receipt.json', JSON.stringify(receipt, null, 2) + '\n'),
])
console.log(JSON.stringify(receipt, null, 2))
