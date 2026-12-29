/** Assemble ONLY complete takes. Keep the previous preview intact if an input fails. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chrome, options, sha, viewport } from './record.mjs'
import { encodeShot, ffmpeg, readTake } from './wireframe-split.mjs'

export function timeline(plan) {
  let seconds = 0
  return plan.acts.map((act) => {
    const start = seconds
    const shots = act.shots.map((s) => {
      const at = seconds
      seconds += s.seconds
      return {
        id: s.id,
        title: s.title,
        start: at,
        poster: at + s.poster,
        frame: Math.floor((at + s.poster) * plan.fps),
      }
    })
    return { title: act.title, start, end: seconds, shots }
  })
}

function probe(file, plan, chapters) {
  const {
    streams,
    format,
    chapters: markers,
  } = JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-count_frames',
      '-show_streams',
      '-show_format',
      '-show_chapters',
      '-of',
      'json',
      file,
    ]),
  )
  const [v] = streams
  assert.equal(streams.filter((s) => s.codec_type === 'video').length, 1)
  assert.equal(streams.filter((s) => s.codec_type === 'audio').length, 0)
  assert.equal(v.codec_name, 'h264')
  assert.equal(v.pix_fmt, 'yuv420p')
  assert.equal(v.width, viewport.width)
  assert.equal(v.height, viewport.height)
  assert.equal(v.avg_frame_rate, plan.fps + '/1')
  assert.equal(Number(v.nb_frames), plan.frames)
  assert.equal(Number(v.nb_read_frames), plan.frames)
  assert.ok(Math.abs(Number(format.duration) - plan.seconds) < 1 / plan.fps)
  assert.deepEqual(
    markers.map((c) => [c.tags.title, Number(c.start_time), Number(c.end_time)]),
    chapters.map((c) => [c.title, c.start, c.end]),
  )
  return {
    codec: v.codec_name,
    profile: v.profile,
    pixelFormat: v.pix_fmt,
    colorSpace: v.color_space,
    width: v.width,
    height: v.height,
    fps: v.avg_frame_rate,
    frames: Number(v.nb_read_frames),
    seconds: Number(format.duration),
    bytes: statSync(file).size,
    sha256: sha(readFileSync(file)),
    audio: false,
  }
}

// A static contact print. All picture cells are decoded from the final MP4.
async function contact(dir, plan, chapters) {
  const frames = chapters.flatMap((c) => c.shots)
  const which = frames.map((s) => 'eq(n,' + s.frame + ')').join('+')
  ffmpeg(
    '-i',
    join(dir, 'preview.mp4'),
    '-map',
    '0:v:0',
    '-vf',
    "select='" + which + "'",
    '-fps_mode',
    'passthrough',
    '-start_number',
    '0',
    join(dir, '_still-%03d.png'),
  )
  const browser = await chrome()
  try {
    const page = await browser.newPage({ locale: 'zh-CN' })
    const images = frames.map((s, i) => {
      const file = join(dir, s.id + '.png')
      renameSync(join(dir, '_still-' + String(i).padStart(3, '0') + '.png'), file)
      return 'data:image/png;base64,' + readFileSync(file).toString('base64')
    })
    const jpeg = await page.evaluate(
      async ({ images, chapters, fps, seconds }) => {
        const sheet = document.createElement('canvas'),
          ctx = sheet.getContext('2d')
        const pad = 52,
          gap = 20,
          w = 448,
          h = 252,
          row = h + 57,
          ink = '#192823',
          paper = '#f4f5f4',
          accent = '#136452'
        sheet.width = 2 * pad + 4 * w + 3 * gap
        sheet.height =
          124 + chapters.reduce((n, c) => n + 58 + Math.ceil(c.shots.length / 4) * row, 0) + 24
        ctx.fillStyle = paper
        ctx.fillRect(0, 0, sheet.width, sheet.height)
        function label(text, x, y, px, weight = 500, color = ink, maxWidth = 1200) {
          ctx.font = weight + ' ' + px + 'px system-ui,"PingFang SC",sans-serif'
          ctx.fillStyle = color
          ctx.fillText(text, x, y, maxWidth)
        }
        const time = (s) =>
          [Math.floor(s / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':')
        label('Forma   /   Habitat', pad, 81, 52, 650)
        ctx.textAlign = 'right'
        label(
          'Chrome     ' + time(seconds) + '     1920 × 1080     ' + fps + ' fps',
          sheet.width - pad,
          78,
          25,
        )
        ctx.textAlign = 'left'
        let y = 124,
          index = 0
        for (const chapter of chapters) {
          label(chapter.title, pad, y + 30, 29, 650)
          y += 58
          for (const [i, s] of chapter.shots.entries()) {
            const img = new Image()
            img.src = images[index++]
            await img.decode()
            const x = pad + (i % 4) * (w + gap)
            ctx.imageSmoothingQuality = 'high'
            ctx.drawImage(img, x, y, w, h)
            label(time(s.start), x, y + h + 30, 20, 600, accent)
            label(s.title, x + 76, y + h + 30, 21, 500, ink, w - 76)
            if (i % 4 === 3 || i === chapter.shots.length - 1) y += row
          }
        }
        return sheet.toDataURL('image/jpeg', 0.94).split(',')[1]
      },
      { images, chapters, fps: plan.fps, seconds: plan.seconds },
    )
    writeFileSync(join(dir, 'contact-sheet.jpg'), Buffer.from(jpeg, 'base64'))
  } finally {
    await browser.close()
  }
}

function assemble(dir, p, chapters) {
  const files = [],
    metadata = [';FFMETADATA1']
  for (const [i, act] of p.acts.entries()) {
    const { start, end, title } = chapters[i]
    metadata.push(
      '[CHAPTER]',
      'TIMEBASE=1/1000',
      'START=' + start * 1000,
      'END=' + end * 1000,
      'title=' + title.replace(/[\\;#=]/g, '\\$&'),
    )
    for (const shot of act.shots) {
      const clip = 'take-' + shot.id + '.mp4'
      console.log('Encoding', clip)
      encodeShot(join(p.dir, act.id), shot, p.fps, join(dir, clip))
      files.push('file ' + clip)
    }
  }
  const list = join(dir, 'clips.ffconcat'),
    tags = join(dir, 'chapters.ffmeta')
  writeFileSync(list, files.join('\n') + '\n')
  writeFileSync(tags, metadata.join('\n') + '\n')
  const movie = join(dir, 'preview.mp4')
  ffmpeg(
    '-f',
    'concat',
    '-i',
    list,
    '-f',
    'ffmetadata',
    '-i',
    tags,
    '-map',
    '0:v:0',
    '-map_chapters',
    '1',
    '-c:v',
    'copy',
    '-an',
    '-movflags',
    '+faststart',
    movie,
  )
  return probe(movie, p, chapters)
}

export function summarize(takes, requested) {
  for (const key of ['runtime', 'recorder']) {
    assert.match(takes[0][key], /^[0-9a-f]{64}$/)
    assert.ok(
      takes.every((t) => t[key] === takes[0][key]),
      'Mixed ' + key + ' versions. Record the affected acts again.',
    )
  }
  const tracks = takes.flatMap((t) => t.shots.flatMap((s) => s.tracks))
  const sum = (k) => tracks.reduce((total, t) => total + t[k], 0)
  const webgl = Object.fromEntries(
    ['frames', 'ticksWithoutDraw', 'pendingTicks', 'pendingWithoutDraw'].map((k) => [
      k,
      tracks.reduce((total, t) => total + t.webgl[k], 0),
    ]),
  )
  const capture = {
    requested,
    received: sum('frames'),
    wallSeconds: sum('wallSeconds'),
    fps: sum('frames') / sum('wallSeconds'),
    dropped: requested - sum('frames'),
    consecutiveIdentical: sum('repeats'),
    webgl,
  }
  assert.equal(capture.dropped, 0)
  return capture
}

async function main() {
  const plan = options()
  const chapters = timeline(plan)
  if (plan.dry)
    return console.log(JSON.stringify({ frames: plan.frames, fps: plan.fps, chapters }, null, 2))
  const takes = plan.acts.map((act) => readTake(act, plan))
  const capture = summarize(takes, plan.captures)
  const dir = mkdtempSync(join(plan.dir, '.edit-'))
  const dest = join(plan.dir, plan.only ? 'preview-' + plan.only : 'preview')
  try {
    const video = assemble(dir, plan, chapters)
    await contact(dir, plan, chapters)
    const ffmpegVersion = execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0]
    writeFileSync(
      join(dir, 'report.json'),
      JSON.stringify({ video, capture, ffmpegVersion, chapters, takes }, null, 2) + '\n',
    )
    mkdirSync(dest, { recursive: true })
    for (const shot of plan.acts.flatMap((a) => a.shots)) {
      renameSync(join(dir, shot.id + '.png'), join(dest, shot.id + '.png'))
      if (shot.split)
        renameSync(join(dir, 'take-' + shot.id + '.mp4'), join(dest, shot.id + '-split.mp4'))
    }
    for (const file of ['preview.mp4', 'contact-sheet.jpg', 'report.json'])
      renameSync(join(dir, file), join(dest, file))
    console.log(JSON.stringify({ dest, video, capture }, null, 2))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
