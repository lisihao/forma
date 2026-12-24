#!/usr/bin/env node
/** Prepare browser-sized sRGB textures from the project's pinned CC0 sources.
 * Never replace an existing output directory. Requires ImageMagick and cwebp. */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  rmdirSync,
  statSync,
  unlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const sources = [
  {
    name: 'oak',
    source: 'public/places/wood.jpg',
    sha256: '377fa07523a1d2a52fb4a3b099eba0e81a6167038210cdd9791c07a0f1d39497',
    width: 1536,
    height: 1536,
    encoding: 'lossy-97',
  },
  {
    name: 'view',
    source: 'public/places/grove.jpg',
    sha256: '96c641a18238c06c5e2fce19f8ec976c65304cd13368015b6c0b8ebab78c703a',
    width: 3072,
    height: 1536,
    encoding: 'near-lossless-50',
  },
  {
    name: 'art',
    source: 'public/lab/wheat.jpg',
    sha256: 'e1efd8d461fc08d8937945ddfabd9a51e8e0bdc60b101bb2552db620f092d580',
    width: 1024,
    height: 815,
    encoding: 'lossy-97',
  },
]
const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 2_000_000 })
  if (result.error || result.status !== 0)
    throw Error(
      command + ' failed: ' + (result.error?.message ?? result.stderr.trim() ?? 'unknown error'),
    )
  return result.stdout.trim()
}

const usage = 'Usage: node tools/prepare-room-textures.mjs [--out NEW_DIRECTORY]'
const args = process.argv.slice(2)
try {
  if (args.length === 1 && args[0] === '--help') {
    console.log(usage)
  } else {
    if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1])) throw Error(usage)
    const destination = resolve(args[1] ?? join(root, 'public/room-textures'))
    if (existsSync(destination)) throw Error('Output already exists: ' + destination)
    if (!statSync(dirname(destination)).isDirectory()) throw Error('Output parent must be a directory')
    // Verify exactly the locally documented originals before making derived copies.
    for (const source of sources)
      if (sha256(join(root, source.source)) !== source.sha256)
        throw Error('Source digest does not match: ' + source.source)
    const temp = mkdtempSync(join(tmpdir(), 'forma-room-textures-'))
    let created = false
    const written = []
    try {
      const rows = []
      for (const source of sources) {
        const png = join(temp, source.name + '.png')
        const webp = join(temp, source.name + '.webp')
        run('magick', [
          join(root, source.source),
          '-colorspace',
          'sRGB',
          '-filter',
          'Lanczos',
          '-resize',
          source.width + 'x>',
          '-strip',
          '-depth',
          '8',
          'PNG24:' + png,
        ])
        const encoding =
          source.encoding === 'lossy-97'
            ? ['-q', '97', '-m', '6', '-sharp_yuv']
            : ['-near_lossless', '50', '-q', '90', '-m', '6']
        run('cwebp', ['-quiet', ...encoding, png, '-o', webp])
        if (
          run('magick', ['identify', '-format', '%wx%h', webp]) !==
          source.width + 'x' + source.height
        )
          throw Error('Unexpected output dimensions: ' + source.name)
        rows.push({
          file: source.name + '.webp',
          source: source.source,
          sourceSHA256: source.sha256,
          encoding: source.encoding,
          width: source.width,
          height: source.height,
          bytes: statSync(webp).size,
          sha256: sha256(webp),
        })
      }
      // mkdir is also the no-overwrite guard if another process wins the race.
      mkdirSync(destination)
      created = true
      for (const row of rows) {
        const output = join(destination, row.file)
        copyFileSync(join(temp, row.file), output, constants.COPYFILE_EXCL)
        written.push(output)
      }
      console.log(JSON.stringify({ format: 'forma.room-textures/1', rows }, null, 2))
    } catch (error) {
      if (created) {
        for (const file of written) unlinkSync(file)
        try {
          rmdirSync(destination)
        } catch {
          // Never remove a file that this invocation did not create.
        }
      }
      throw error
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
