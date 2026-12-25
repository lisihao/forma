/** Optional authoring job for the PBR maps, separate from dev, build and pack.
 * Source detail and attribution: docs/habitat/phase2.md. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, existsSync, renameSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

const dir = resolve('.local/habitat2/materials'),
  dest = resolve('public/habitat')
mkdirSync(dir, { recursive: true })
mkdirSync(dest, { recursive: true })
function scan(name, member, channel, sha) {
  const input = resolve(dir, name + '-' + member + '.jpg')
  const verify = (path) => {
    if (createHash('sha256').update(readFileSync(path)).digest('hex') !== sha)
      throw Error('Changed scan: ' + name + '/' + member)
  }
  if (!existsSync(input)) {
    const part = input + '.part'
    execFileSync('curl', [
      '-fsSL',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--retry',
      '2',
      '--max-time',
      '600',
      '-A',
      'FormaHabitat/0.1',
      'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/' +
        name +
        '/' +
        name +
        '_' +
        channel +
        '_1k.jpg',
      '-o',
      part,
    ])
    verify(part)
    renameSync(part, input)
  }
  verify(input)
  return input
}
function compress(src, name, w, q) {
  const out = resolve(dest, name + '.webp')
  execFileSync('cwebp', [
    '-quiet',
    '-m',
    '6',
    '-q',
    String(q),
    '-resize',
    String(w),
    '0',
    src,
    '-o',
    out,
  ])
  console.log(name, statSync(out).size)
}
compress(
  scan(
    'black_walnut_veneer_02',
    'Diffuse',
    'diff',
    'fb123dbccd477791ff911511f1483d0fa87b424f05da852d4c75b3dc19c92b45',
  ),
  'walnut',
  1024,
  82,
)
compress(
  scan(
    'wood_table_worn',
    'nor_gl',
    'nor_gl',
    '0d494f3fe08320a05f0f966a7a3ca3c4cd6e3f7cde5b176b9bc167b5593fd00d',
  ),
  'polish-normal',
  640,
  82,
)
compress(
  scan(
    'wood_table_worn',
    'Rough',
    'rough',
    'ebc4a15d7d3495ee1b67ba18f67bffcefac3f93881d1394fa3e22a25f9fe5c72',
  ),
  'polish',
  512,
  75,
)
const samples = [
  scan(
    'worn_mossy_plasterwall',
    'Diffuse',
    'diff',
    '415cbcbe8f70269569aa4f2f1efc13ca1bd5f2fabc791dff428ef0fa243e1e9e',
  ),
  scan(
    'grey_roof_tiles',
    'Diffuse',
    'diff',
    'f61107b70cf56074c9db09384a332620c94c678ed2baabfae78029a8242e49a3',
  ),
  scan(
    'white_plaster_rough_01',
    'Diffuse',
    'diff',
    '8d3b209ec5bbcee3db7a883c6c2eee982b7c18a268e6f43766ee540c7c28ebcb',
  ),
]
const atlas = resolve(dir, 'court-finish.png')
execFileSync('magick', [
  '(',
  ...samples,
  '-resize',
  '384x384!',
  '+append',
  ')',
  '(',
  'public/room-textures/view.webp',
  '-crop',
  '2184x728+660+120',
  '+repage',
  '-resize',
  '1152x384!',
  ')',
  '-append',
  '-strip',
  atlas,
])
compress(atlas, 'court-finish', 1152, 68)
compress(
  scan(
    'bark_brown_02',
    'Diffuse',
    'diff',
    '920fa0bed0c9d78c1d530e99795113afd532d7db746de440f4a85d7c83ed0f1a',
  ),
  'bark',
  384,
  75,
)
compress(
  scan(
    'rough_linen',
    'Diffuse',
    'diff',
    '04897d7611d7390ddf5b2c6f7273f448dfc48341fdbd1f4f207fa30b331d7f57',
  ),
  'linen',
  384,
  78,
)
