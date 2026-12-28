/** Capture the live browser surface. Chrome sends a frame on change, including
 * no frames at all during the idle views. Preserve those holds in the MP4. */
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

export async function record(page, out) {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' })
  } catch {
    return
  }
  const client = await page.context().newCDPSession(page)
  const folder = await mkdtemp(join(tmpdir(), 'forma-q4c2-capture-'))
  const frames = [],
    writes = []
  client.on('Page.screencastFrame', (event) => {
    void client.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(() => {})
    const time = event.metadata.timestamp
    if (!Number.isFinite(time) || time <= frames.at(-1)?.time) return
    const file = frames.length + '.jpg'
    frames.push({ file, time })
    writes.push(writeFile(join(folder, file), Buffer.from(event.data, 'base64')))
  })
  await client.send('Page.startScreencast', { format: 'jpeg', quality: 94, everyNthFrame: 1 })
  await page.waitForTimeout(950)
  return async () => {
    try {
      await client.send('Page.stopScreencast')
      await client.detach()
      await Promise.all(writes)
      if (!frames.length) throw Error('Chrome returned no frames')
      const path = join(out, 'CoBuilt-Home.mp4')
      const lines = frames.flatMap(({ file, time }, i) => [
        'file ' + file,
        'duration ' + (frames[i + 1] ? frames[i + 1].time - time : 1.4),
      ])
      await writeFile(
        join(folder, 'recording.txt'),
        [...lines, 'file ' + frames.at(-1).file].join('\n'),
      )
      execFileSync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-f',
          'concat',
          '-i',
          'recording.txt',
          '-an',
          '-vf',
          'fps=30,scale=iw:ih:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
          '-c:v',
          'libx264',
          '-crf',
          '17',
          '-preset',
          'veryfast',
          '-colorspace',
          'bt709',
          '-color_primaries',
          'bt709',
          '-color_trc',
          'bt709',
          '-movflags',
          '+faststart',
          path,
        ],
        { cwd: folder },
      )
      return {
        received: frames.length,
        captureSeconds: frames.at(-1).time - frames[0].time,
        bytes: (await stat(path)).size,
      }
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }
}
