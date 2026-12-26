#!/usr/bin/env node
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const usage = 'Usage: node tools/matsynth-compare.mjs --input <dir> --out <html>'
try {
  const args = process.argv.slice(2)
  if (args.includes('--help')) {
    console.log(usage)
    process.exit(0)
  }
  if (
    args.length !== 4 ||
    new Set([args[0], args[2]]).size !== 2 ||
    !['--input', '--out'].includes(args[0]) ||
    !['--input', '--out'].includes(args[2]) ||
    !args[1] ||
    !args[3] ||
    args[1].startsWith('--') ||
    args[3].startsWith('--')
  )
    throw new Error(usage)
  const opts = Object.fromEntries([
    [args[0], args[1]],
    [args[2], args[3]],
  ])
  const names = ['atelier-before', 'atelier-after', 'closeup-before', 'closeup-512', 'closeup-after']
  const images = {}
  for (const name of names) {
    const path = resolve(opts['--input'], `${name}.webp`)
    let bytes
    try {
      bytes = await readFile(path)
    } catch (error) {
      throw new Error(`Cannot read ${path}: ${error.message}`)
    }
    if (
      bytes.length < 12 ||
      bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WEBP'
    )
      throw new Error(`Not a WebP image: ${path}`)
    images[name] = `data:image/webp;base64,${bytes.toString('base64')}`
  }
  const template = await readFile(
    fileURLToPath(new URL('./matsynth-compare.html', import.meta.url)),
    'utf8',
  )
  const marker = '/* EMBEDDED_IMAGES */ null'
  if (template.split(marker).length !== 2)
    throw new Error('Comparison template has an invalid image marker')
  const logo = await readFile(new URL('../public/forma.svg', import.meta.url), 'utf8')
  const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8')
  const html = template
    .replace('__ATELIER_BEFORE__', () => images['atelier-before'])
    .replace('__ATELIER_AFTER__', () => images['atelier-after'])
    .replace(marker, () =>
      JSON.stringify({
        'closeup-before': images['closeup-before'],
        'closeup-after': images['closeup-after'],
        'closeup-512': images['closeup-512'],
      }),
    )
    .replace('<!-- FORMA_MARK -->', () => logo.trim().replace('<svg ', '<svg aria-hidden="true" '))
    .replace(
      '<!-- LICENSE -->',
      () =>
        '<!--\n' +
        license.replaceAll('--', '—') +
        '\nMatsynth by Andreas Xirtus and contributors, MPL-2.0. https://github.com/xirtus/Matsynth\n-->',
    )
  const out = resolve(opts['--out'])
  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, html)
  console.log(`Wrote ${out}`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
