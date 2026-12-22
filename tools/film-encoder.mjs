import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

// Preserve real CDP timestamps. Repeated screen frames fill time spent on actual work.
export async function encode(dir, frames, markers, cards, destination) {
  assert.ok(frames.length > 120)
  const length = markers.at(-1)[0]
  frames.sort((a, b) => a[1] - b[1])
  const reader = (input) => [
    '-f',
    'image2pipe',
    '-framerate',
    '30',
    '-vcodec',
    'mjpeg',
    '-i',
    'pipe:' + input,
  ]
  const ff = spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      ...reader(0),
      ...reader(3),
      '-filter_complex',
      '[0:v]format=yuv420p[v];[1:v]format=yuv420p[s];[v][s]vstack=inputs=2:shortest=1[out]',
      '-map',
      '[out]',
      '-an',
      '-c:v',
      'libx264',
      '-crf',
      '15',
      '-preset',
      'fast',
      '-movflags',
      '+faststart',
      destination,
    ],
    { stdio: ['pipe', 'ignore', 'inherit', 'pipe'] },
  )
  const done = once(ff, 'close')
  function* main() {
    let at = 0,
      last = -1,
      buffer
    for (let tick = 0; tick < Math.round(length * 30); tick++) {
      const stamp = frames[0][1] + tick / 30
      while (at + 1 < frames.length && frames[at + 1][1] <= stamp) at++
      if (last !== at) {
        last = at
        buffer = readFileSync(join(dir, frames[at][0]))
      }
      yield buffer
    }
  }
  function* subtitles() {
    let at = 0
    for (let tick = 0; tick < Math.round(length * 30); tick++) {
      while (at + 1 < markers.length && markers[at + 1][0] <= tick / 30) at++
      yield cards[at]
    }
  }
  await Promise.all([pipeline(main(), ff.stdin), pipeline(subtitles(), ff.stdio[3])])
  const [exit] = await done
  assert.equal(exit, 0)
  console.log(frames.length, 'real frames', length, 'seconds', destination)
}
