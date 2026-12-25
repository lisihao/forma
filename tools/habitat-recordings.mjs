#!/usr/bin/env node
/** Optional authoring step. Only fetch the verified CC0 previews when explicitly requested.
 * The player receives three local clips and has no source-site dependency. */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cache = resolve(root, '.local/habitat2/location')
const output = resolve(root, 'public/habitat/audio')
const tracks = [
  {
    name: 'rain',
    input: 'shanghai.mp3',
    preview: '347/347014_6280432-hq.mp3',
    sha: '35c298240b0650b111d7a921b34d79b06f70eb3b4a2571fc2ddc12e7269b0c67',
    start: 18,
    seconds: 16,
    hz: 130,
    gain: 16,
    rate: '80k',
  },
  {
    name: 'birds',
    input: 'hangzhou.mp3',
    preview: '402/402824_7118036-hq.mp3',
    sha: 'b314ea2641880ed3d47ad6f25d041aeae820902542ff3ec3d42cfda59e7fa0ad',
    start: 128,
    seconds: 15,
    hz: 850,
    gain: 17,
    rate: '56k',
  },
  {
    name: 'wind',
    input: 'leaves.mp3',
    preview: '444/444919_8439257-hq.mp3',
    sha: '3fcce3415e2f8598e8c382157011c9cbd47c90b5677304f20fc9a30b7453cf91',
    start: 66,
    seconds: 14,
    hz: 120,
    gain: 18,
    rate: '40k',
  },
]
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
mkdirSync(cache, { recursive: true })
mkdirSync(output, { recursive: true })
const tmp = mkdtempSync(resolve(cache, 'edit-'))
try {
  for (const t of tracks) {
    const input = resolve(cache, t.input)
    const target = resolve(tmp, t.name + '.opus')
    if (!existsSync(input)) {
      const part = resolve(tmp, t.input)
      execFileSync('curl', [
        '-fsSL',
        '--proto',
        '=https',
        '--proto-redir',
        '=https',
        '--retry',
        '2',
        '--max-time',
        '1200',
        'https://cdn.freesound.org/previews/' + t.preview,
        '-o',
        part,
      ])
      if (digest(part) !== t.sha) throw Error('Source changed: ' + t.input)
      renameSync(part, input)
    }
    if (digest(input) !== t.sha) throw Error('Unexpected local recording: ' + t.input)
    // Rotate the leading second to the end. Fade onto that second, leaving the
    // end of the result immediately adjacent to the first sample at t = 1.
    const filter =
      '[0:a]aresample=48000,highpass=f=' +
      t.hz +
      ',volume=' +
      t.gain +
      'dB,asplit=2[main][head];' +
      '[main]atrim=start=1:end=' +
      (t.seconds + 1) +
      ',asetpts=PTS-STARTPTS[a];' +
      '[head]atrim=end=1,asetpts=PTS-STARTPTS[b];' +
      '[a][b]acrossfade=d=1:c1=qsin:c2=qsin[loop]'
    execFileSync('ffmpeg', [
      '-nostdin',
      '-v',
      'error',
      '-ss',
      String(t.start),
      '-t',
      String(t.seconds + 1),
      '-i',
      input,
      '-filter_complex',
      filter,
      '-map',
      '[loop]',
      '-map_metadata',
      '-1',
      '-fflags',
      '+bitexact',
      '-flags:a',
      '+bitexact',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-c:a',
      'libopus',
      '-application',
      'audio',
      '-b:a',
      t.rate,
      '-vbr',
      'constrained',
      '-compression_level',
      '10',
      target,
    ])
    const pcm = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', target, '-f', 'f32le', '-'], {
      maxBuffer: 10 * 1024 * 1024,
    })
    if (pcm.length !== t.seconds * 48000 * 2 * 4) throw Error('Unexpected duration: ' + t.name)
    let peak = 0
    for (let i = 0; i < pcm.length; i += 4) peak = Math.max(peak, Math.abs(pcm.readFloatLE(i)))
    if (!(peak > 0.01 && peak < 1)) throw Error('Silent or clipped recording: ' + t.name)
    console.log(
      t.name,
      readFileSync(target).length,
      'bytes',
      digest(target),
      t.seconds + 's',
      'peak',
      peak.toFixed(4),
    )
  }
  for (const { name } of tracks)
    renameSync(resolve(tmp, name + '.opus'), resolve(output, name + '.opus'))
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
