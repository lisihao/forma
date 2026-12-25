/** Finish an uncut browser take. Use the actual Web Audio timeline and one
 * constant gain. Limit transient peaks without automating the field recordings. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

function ff(...args) {
  execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', '-y', ...args], {
    stdio: 'inherit',
  })
}
function inspect(file, ...args) {
  return JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', ...args, '-of', 'json', file], {
      encoding: 'utf8',
      maxBuffer: 16_000_000,
    }),
  )
}
function levels(file, prefix = '') {
  const r = spawnSync(
    'ffmpeg',
    [
      '-nostdin',
      '-hide_banner',
      '-nostats',
      '-i',
      file,
      '-vn',
      '-af',
      prefix + 'loudnorm=I=-20:TP=-2:LRA=11:print_format=json',
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf8' },
  )
  if (r.error) throw r.error
  assert.equal(r.status, 0, r.stderr)
  const stats = JSON.parse(r.stderr.match(/\{[^{}]*"input_i"[^{}]*\}/)?.[0] ?? '{}')
  const lufs = Number(stats.input_i),
    peak = Number(stats.input_tp)
  assert.ok(Number.isFinite(lufs) && Number.isFinite(peak), 'Audio must contain a measurable signal')
  return { lufs, peak }
}
export function finishFilm({ temp, rawVideo, rawAudio, framesWritten, audioOffset, tourStart }) {
  const length = framesWritten / 30
  const packets = inspect(
    rawAudio,
    '-select_streams',
    'a:0',
    '-show_packets',
    '-show_entries',
    'packet=pts_time,duration_time',
  ).packets
  assert.ok(packets.length > 0)
  const last = packets.at(-1)
  const audioPacketEndSeconds = Number(last.pts_time) + Number(last.duration_time)
  assert.ok(
    audioPacketEndSeconds >= length + audioOffset - 0.25,
    'Audio ended early: ' + audioPacketEndSeconds,
  )
  const video = join(temp, 'Forma-Demo.mp4')
  const align =
    'atrim=start=' +
    audioOffset.toFixed(4) +
    ':duration=' +
    length.toFixed(4) +
    ',asetpts=PTS-STARTPTS,'
  const input = levels(rawAudio, align)
  const gainDb = +(-20 - input.lufs).toFixed(2)
  const limiter = 'alimiter=limit=0.75:level=0:latency=1:release=65'
  const fade = 'afade=t=in:d=0.15,afade=t=out:st=' + (length - 0.45).toFixed(4) + ':d=0.45'
  ff(
    '-i',
    rawVideo,
    '-i',
    rawAudio,
    '-filter_complex',
    `[1:a]${align}volume=${gainDb.toFixed(2)}dB,${limiter},apad,${fade}[a]`,
    '-map',
    '0:v:0',
    '-map',
    '[a]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-t',
    length.toFixed(6),
    '-movflags',
    '+faststart',
    video,
  )
  const probe = inspect(video, '-show_streams', '-show_format')
  probe.format.filename = 'Forma-Demo.mp4'
  const v = probe.streams.find((s) => s.codec_type === 'video'),
    a = probe.streams.find((s) => s.codec_type === 'audio')
  const duration = Number(probe.format.duration)
  assert.equal(v?.codec_name, 'h264')
  assert.equal(v.pix_fmt, 'yuv420p')
  assert.equal(v.width, 1440)
  assert.equal(v.height, 900)
  assert.equal(v.avg_frame_rate, '30/1')
  assert.equal(Number(v.nb_frames), framesWritten)
  assert.equal(a?.codec_name, 'aac')
  assert.equal(a.channels, 2)
  assert.equal(a.sample_rate, '48000')
  assert.ok(Number(v.bit_rate) > 0 && Number(a.bit_rate) > 0)
  assert.ok(Math.abs(Number(a.duration) - Number(v.duration)) < 0.1)
  assert.ok(Math.abs(duration - length) < 0.1)
  if (tourStart !== undefined)
    assert.ok(duration >= 60 && duration <= 90, 'Unexpected duration ' + duration)
  // Decode every packet, then extract actual presentation frames for inspection.
  ff('-i', video, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-')
  const output = levels(video)
  assert.ok(output.peak < 0, 'Audio clipped')
  const offset = tourStart / 1000
  const contactFrameSeconds =
    tourStart === undefined
      ? Array.from({ length: 12 }, (_, i) => (length * (i + 0.5)) / 12)
      : [0.5, ...[0.95, 4, 11.4, 28, 39, 44.9, 48.6, 55.7, 59, 70.5, 84].map((t) => t + offset)]
  const files = contactFrameSeconds.map((position, i) => {
    const image = join(temp, 'key-' + i + '.jpg')
    ff('-ss', position.toFixed(3), '-i', video, '-frames:v', '1', '-q:v', '2', '-update', '1', image)
    return image
  })
  const frameHashes = files.map((f) => createHash('sha256').update(readFileSync(f)).digest('hex'))
  if (tourStart !== undefined)
    assert.equal(new Set(frameHashes).size, files.length, 'Repeated scene in keyframes')
  const inputs = files.flatMap((f) => ['-i', f])
  const layout = files.map((_, i) => `${(i % 4) * 432}_${Math.floor(i / 4) * 270}`).join('|')
  const scales = files.map((_, i) => `[${i}:v]scale=432:270:flags=lanczos[v${i}]`).join(';')
  const filters =
    scales +
    ';' +
    files.map((_, i) => `[v${i}]`).join('') +
    'xstack=inputs=' +
    files.length +
    ':layout=' +
    layout +
    '[out]'
  ff(
    ...inputs,
    '-filter_complex',
    filters,
    '-map',
    '[out]',
    '-frames:v',
    '1',
    '-update',
    '1',
    '-q:v',
    '2',
    join(temp, 'Forma-Demo-contact.jpg'),
  )
  return {
    audioPacketEndSeconds,
    volume: { input, gainDb, limiter, output },
    contactFrameSeconds,
    frameHashes,
    probe,
  }
}
