/** Match two real Inspector passes before revealing one across the other.
 * ffmpeg only chooses source pixels. Neither image moves in screen space. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { frameName, sha, viewport } from './record.mjs'

export function ffmpeg(...args) {
  return execFileSync(
    'ffmpeg',
    ['-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', '-y', ...args],
    { maxBuffer: 16_000_000 },
  )
}

export function validateTracks(shot, tracks) {
  assert.deepEqual(
    tracks.map((t) => t.mode),
    shot.split ? ['final', shot.split] : ['final'],
    shot.id + ' passes',
  )
  for (const t of tracks) {
    assert.equal(t.frames, shot.frames, shot.id + ' missing capture')
    assert.equal(t.dropped, 0)
    const { frames, ticksWithoutDraw, pendingTicks, pendingWithoutDraw } = t.webgl
    for (const value of [frames, ticksWithoutDraw, pendingTicks, pendingWithoutDraw])
      assert.ok(Number.isSafeInteger(value) && value >= 0)
    assert.ok(
      ticksWithoutDraw <= t.frames && pendingTicks <= t.frames && frames >= t.frames - ticksWithoutDraw,
    )
    assert.ok(pendingWithoutDraw <= Math.min(ticksWithoutDraw, pendingTicks))
    for (const [path, test] of Object.entries(shot.proof ?? {})) {
      const hit = t.seen?.[path]
      assert.ok(
        Number.isInteger(hit?.frame) && hit.frame >= 0 && hit.frame < t.frames,
        shot.id + ' missing ' + path,
      )
      assert.ok(
        typeof test === 'object'
          ? typeof hit.value === 'number' && hit.value > test.gt
          : hit.value === test,
        shot.id + ' incorrect ' + path,
      )
    }
    assert.ok(Number.isFinite(t.wallSeconds) && t.wallSeconds > 0)
    assert.ok(Number.isInteger(t.repeats) && t.repeats >= 0 && t.repeats < t.frames)
    assert.match(t.cameraSha256, /^[0-9a-f]{64}$/)
    assert.match(t.sha256, /^[0-9a-f]{64}$/)
  }
  if (shot.split) {
    assert.equal(tracks[0].cameraSha256, tracks[1].cameraSha256, 'Inspector camera drift')
    assert.notEqual(tracks[0].sha256, tracks[1].sha256, 'identical Inspector and Final')
  }
}

export function readTake(act, { dir, fps }) {
  const folder = join(dir, act.id)
  const take = JSON.parse(readFileSync(join(folder, 'capture.json'), 'utf8'))
  assert.equal(take.actHash, sha(JSON.stringify(act)), act.id + ' shotlist changed, record it again')
  assert.equal(take.fps, fps)
  assert.deepEqual(take.viewport, viewport)
  assert.deepEqual(
    take.shots.map((s) => s.id),
    act.shots.map((s) => s.id),
  )
  for (const [i, shot] of act.shots.entries()) {
    const tracks = take.shots[i].tracks
    validateTracks(shot, tracks)
    for (const t of tracks) {
      const hash = createHash('sha256')
      for (let n = 0; n < t.frames; n++)
        hash.update(readFileSync(join(folder, shot.id, t.mode, frameName(n))))
      assert.equal(hash.digest('hex'), t.sha256, shot.id + ' missing or replaced source frames')
    }
  }
  return take
}

// Plane-relative coordinates also align the subsampled chroma. Cosine ease
// takes the seam fully off both edges and returns to the original material.
export function filter(shot) {
  const convert =
    'scale=iw:ih:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p'
  if (!shot.split) return '[0:v]' + convert + '[out]'
  const edge = 'W*(0.5-0.5*cos(2*PI*clip((T/' + shot.seconds + '-0.06)/0.88,0,1)))'
  return (
    '[0:v]' +
    convert +
    '[a];[1:v]' +
    convert +
    "[b];[a][b]blend=all_expr='if(lt(X," +
    edge +
    "),B,A)':shortest=1[out]"
  )
}

export function encodeShot(folder, shot, fps, file) {
  const inputs = ['final', ...(shot.split ? [shot.split] : [])].flatMap((mode) => [
    '-framerate',
    String(fps),
    '-start_number',
    '0',
    '-i',
    join(folder, shot.id, mode, '%05d.jpg'),
  ])
  ffmpeg(
    ...inputs,
    '-filter_complex',
    filter(shot),
    '-map',
    '[out]',
    '-an',
    '-fps_mode',
    'passthrough',
    '-frames:v',
    String(shot.frames),
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '17',
    '-pix_fmt',
    'yuv420p',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    file,
  )
}
