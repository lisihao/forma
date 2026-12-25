/** Optional authoring sidecar. Blender is never linked or invoked on the runtime path. */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { bakeScene } from './lightmap/scene'

const scratch = resolve('.local/habitat2/bake'),
  out = 'public/habitat'
const blender =
  process.env.BLENDER_BIN ||
  (process.platform === 'darwin' ? '/Applications/Blender.app/Contents/MacOS/Blender' : 'blender')
const ktx = process.env.KTX_BIN || 'ktx'
const flags = process.argv.slice(2)
if (flags.some((f) => !['--check', '--encode'].includes(f)) || flags.length > 1)
  throw Error(
    'Use no flag to bake, --encode for a matching saved bake, or --check to verify shipped maps',
  )
const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
const baker = resolve('tools/lightmap/bake.py'),
  bakerSha256 = digest(baker)
const cmd = (program: string, args: string[]) => {
  const result = spawnSync(program, args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 30 * 60_000,
  })
  if (result.error) throw result.error
  const log = result.stdout + '\n' + result.stderr
  if (result.status !== 0)
    throw Error(program + ' exited ' + (result.status ?? result.signal) + '\n' + log.slice(-2400))
  return log
}
const samples = 384
const args = [
  'create',
  '--format',
  'R8G8B8A8_UNORM',
  '--assign-tf',
  'linear',
  '--assign-texcoord-origin',
  'top-left',
  '--generate-mipmap',
  '--mipmap-filter',
  'box',
  '--encode',
  'uastc',
  '--uastc-quality',
  '2',
  '--uastc-rdo',
  '--uastc-rdo-l',
  '3',
  '--uastc-rdo-b',
  '2',
  '--uastc-rdo-d',
  '16384',
  '--uastc-rdo-m',
  '--zstd',
  '18',
]
const completed: (() => void)[] = []
for (const skin of ['jiangnan-study', 'modern-studio'] as const) {
  const { json, atlas, hash } = bakeScene(skin)
  const input = join(scratch, skin + '.input.json'),
    png = join(scratch, skin + '.png'),
    receipt = join(scratch, skin + '.json')
  const shipping = join(out, skin + '.ktx2'),
    meta = join(out, skin + '.json')
  if (flags[0] === '--check') {
    const data = JSON.parse(readFileSync(meta, 'utf8'))
    if (
      data.sourceSha256 !== hash ||
      data.bakerSha256 !== bakerSha256 ||
      data.textureSha256 !== digest(shipping) ||
      data.width !== atlas.size ||
      data.height !== atlas.size ||
      data.skin !== skin ||
      data.engine !== 'CYCLES' ||
      data.backend !== 'METAL' ||
      !data.devices?.length ||
      data.skylight?.samples !== samples ||
      data.charts !== atlas.rects.length ||
      JSON.stringify(data.options) !== JSON.stringify(args)
    )
      throw Error('Stale Habitat bake: ' + skin)
    console.log(skin, 'matches runtime geometry, baker and texture')
    continue
  }
  mkdirSync(scratch, { recursive: true })
  mkdirSync(out, { recursive: true })
  const fingerprint = join(scratch, skin + '.stamp')
  const identity = () => JSON.stringify([hash, bakerSha256, samples, digest(png), digest(receipt)])
  if (flags[0] !== '--encode') {
    writeFileSync(input, json)
    console.log('Starting Cycles Metal for ' + skin + ' (' + atlas.rects.length + ' charts)')
    const log = cmd(blender, [
      '--background',
      '--factory-startup',
      '--disable-autoexec',
      '--python-exit-code',
      '1',
      '--debug-cycles',
      '-P',
      baker,
      '--',
      input,
      png,
      '--samples',
      String(samples),
    ])
    writeFileSync(join(scratch, skin + '.log'), log)
    const traces = log.split('\n').filter((s) => s.includes('Path tracing on:'))
    if (traces.length < 2 || traces.some((s) => !s.includes('(Metal)')))
      throw Error('Both passes must use Metal')
    writeFileSync(fingerprint, identity())
  } else if (!existsSync(fingerprint) || readFileSync(fingerprint, 'utf8') !== identity())
    throw Error('No matching bake')
  const data = JSON.parse(readFileSync(receipt, 'utf8'))
  if (
    data.engine !== 'CYCLES' ||
    data.backend !== 'METAL' ||
    !data.devices?.length ||
    data.skin !== skin ||
    data.width !== atlas.size ||
    data.height !== atlas.size ||
    data.skylight.samples !== samples
  )
    throw Error('Invalid bake receipt')
  const dest = join(scratch, skin + '.ktx2')
  cmd(ktx, [...args, png, dest])
  cmd(ktx, ['validate', dest])
  const textureSha256 = digest(dest)
  const info = {
    ...data,
    charts: atlas.rects.length,
    sourceSha256: hash,
    bakerSha256,
    textureSha256,
    encoder: cmd(ktx, ['--version']).trim(),
    options: args,
  }
  completed.push(() => {
    copyFileSync(dest, shipping)
    writeFileSync(meta, JSON.stringify(info, null, 2) + '\n')
  })
  console.log(
    skin,
    textureSha256,
    readFileSync(dest).length,
    'bytes',
    data.skylight.seconds,
    data.contact.seconds,
  )
}

// Never publish a partial run if the other skin fails to bake or validate.
for (const publish of completed) publish()
