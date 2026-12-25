/** Rebuild the lightweight Habitat derivatives. Preserve both GNM atlas dimensions
 * and orientation. The other products keep their original registered textures. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'

mkdirSync('public/habitat', { recursive: true })
for (const [input, name, quality, width] of [
  ['guide/lin.png', 'lin', 92],
  ['guide/wardrobe.png', 'wardrobe', 88],
  ['room-textures/art.webp', 'art', 76, 512],
  ['room-textures/oak.webp', 'oak', 80, 1280],
]) {
  const out = 'public/habitat/' + name + '.webp'
  execFileSync(
    'cwebp',
    [
      '-quiet',
      '-m',
      '6',
      '-q',
      String(quality),
      ...(width ? ['-resize', String(width), '0'] : []),
      'public/' + input,
      '-o',
      out,
    ],
    { stdio: 'inherit' },
  )
  console.log(name, statSync(out).size)
}
