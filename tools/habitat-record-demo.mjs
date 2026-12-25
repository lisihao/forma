/** Record the built Habitat application in real time. No page state is synthesized. */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rename, writeFile, rm, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { preview } from 'vite'
import { waitForHabitat } from './habitat-gpu-check.mjs'
import { finishFilm } from './habitat-film.mjs'
import { chromium } from 'playwright-core'

const smoke = process.argv.includes('--smoke')
if (process.argv.some((arg, i) => i > 1 && arg !== '--smoke'))
  throw Error('Usage: node tools/habitat-record-demo.mjs [--smoke]')
const out = resolve(smoke ? '.local/phase4-record' : 'deliverables/Habitat-Phase4')
const input = 'dist/habitat.html'
await mkdir(out, { recursive: true })
const temp = await mkdtemp(join(out, '.record-'))
const rawVideo = join(temp, 'capture.mp4')
const rawAudio = join(temp, 'capture.webm')
const sha256 = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
const htmlHash = await sha256(input)
const runtimeHash = await sha256('dist/forma-habitat-runtime.html')
const server = await preview({ preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
let ff
const errors = []
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: 'zh-CN',
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 500))
  })
  // Mirror only the actual output bus, leaving the browser's graph and its mix intact.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (destination, ...args) {
      const result = connect.call(this, destination, ...args)
      if (destination === this.context.destination) {
        if (!window.__recordAudio) {
          const stream = this.context.createMediaStreamDestination()
          const recorder = new MediaRecorder(stream.stream, { mimeType: 'audio/webm;codecs=pcm' })
          const chunks = []
          recorder.ondataavailable = (event) => {
            if (event.data.size) chunks.push(event.data)
          }
          window.__recordAudio = {
            recorder,
            stream,
            chunks,
            context: this.context,

            connections: 0,
          }
        }
        if (window.__recordAudio.context !== this.context)
          throw Error('Multiple audio contexts are not supported')
        connect.call(this, window.__recordAudio.stream)
        window.__recordAudio.connections++
      }
      return result
    }
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (
      (url.origin === origin && !url.pathname.startsWith('/api/')) ||
      ['data:', 'blob:'].includes(url.protocol)
    )
      return route.continue()
    errors.push('Unexpected request: ' + url.pathname)
    return route.abort()
  })
  await page.goto(origin + '/habitat.html?diagnostics', { waitUntil: 'load' })
  await page.waitForFunction(() => window.__habitat?.environment && window.__habitat?.audio, null, {
    timeout: 30000,
  })
  await waitForHabitat(page)
  await page.click('#audio')
  await page.waitForFunction(
    () =>
      window.__recordAudio &&
      window.__habitat.audio.contextState === 'running' &&
      Object.values(window.__habitat.audio.sampleSources).every((source) => source === 'recording'),
    null,
    { timeout: 30000 },
  )
  // A short live opening shot before the full walkthrough. No edits or stills.
  for (const id of ['law', 'test-law', 'accept-law', 'compare']) await page.click('#' + id)
  await waitForHabitat(page)
  await page.mouse.move(454, 309)
  assert.deepEqual(await page.evaluate(() => window.__habitat.futures.map((f) => f.weather)), [0, 1])
  const cdp = await page.context().newCDPSession(page)
  let latest,
    firstTimestamp,
    received = 0,
    latestTimestamp,
    outOfOrder = 0
  const frameTimestamps = [],
    encodedTimestamps = []
  cdp.on('Page.screencastFrame', (frame) => {
    void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {})
    const timestamp = frame.metadata.timestamp * 1000
    if (!Number.isFinite(timestamp)) {
      errors.push('CDP frame has no timestamp')
      return
    }
    if (latestTimestamp !== undefined && timestamp < latestTimestamp) {
      outOfOrder++
      return
    }
    latestTimestamp = timestamp
    firstTimestamp ??= timestamp
    latest = Buffer.from(frame.data, 'base64')
    received++
    frameTimestamps.push(timestamp)
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 })
  const deadline = Date.now() + 10000
  while (!latest && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20))
  assert.ok(latest, 'No browser frames received')
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'image2pipe',
    '-framerate',
    '30',
    '-vcodec',
    'mjpeg',
    '-i',
    'pipe:0',
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '17',
    // Chrome sends full-range JPEG. Explicitly convert its samples and mark
    // the H.264 stream as limited-range BT.709 for browsers and social players.
    '-vf',
    'scale=iw:ih:in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    '-color_range',
    'tv',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    rawVideo,
  ]
  ff = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'inherit'] })
  let ffError
  ff.on('error', (error) => {
    ffError = error
  })
  ff.stdin.on('error', (error) => {
    ffError = error
  })
  const audioStart = await page.evaluate(() => {
    const capture = window.__recordAudio
    capture.recorder.start(1000)
    capture.audioClock = capture.context.currentTime
    capture.startedEpochMs = Date.now()
    return capture.startedEpochMs
  })
  const startEpoch = Date.now()
  const startMono = performance.now()
  let framesWritten = 0,
    duplicated = 0,
    priorTimestamp,
    maxPendingBytes = 0
  const samples = []
  function pump() {
    const due = Math.floor(((performance.now() - startMono) * 30) / 1000) + 1
    while (framesWritten < due) {
      if (latestTimestamp === priorTimestamp) duplicated++
      priorTimestamp = latestTimestamp
      encodedTimestamps.push(latestTimestamp)
      ff.stdin.write(latest)
      framesWritten++
      maxPendingBytes = Math.max(maxPendingBytes, ff.stdin.writableLength)
      if (ff.stdin.writableLength > 64 * 1024 * 1024)
        throw Error('Encoder cannot keep up; stopped at 64 MiB pending frames')
    }
  }
  let timerError
  const ticker = setInterval(() => {
    try {
      pump()
    } catch (e) {
      timerError = e
    }
  }, 10)
  let finalTour = null,
    tourStart
  try {
    await page.mouse.down()
    // Time-based rather than a hard count of input events on a slow display.
    const panStart = performance.now()
    let fraction = 0
    while (fraction < 1) {
      fraction = Math.min(1, (performance.now() - panStart) / 1050)
      const t = fraction * fraction * (3 - 2 * fraction)
      await page.mouse.move(454 - 64 * t, 309 + 14 * t)
    }
    await page.mouse.up()
    await page.click('#back')
    await page.waitForFunction(() => !window.__habitat.stage.portals, null, { polling: 25 })
    await page.mouse.move(1, 1)
    if (!smoke) {
      await page.waitForFunction(
        () => window.__habitat?.tour?.phase === 'idle' && document.querySelector('#tour'),
        null,
        { timeout: 10000 },
      )
      await page.click('#tour')
      tourStart = (await page.evaluate(() => Date.now() - window.__habitat.tour.elapsed)) - startEpoch
      await page.mouse.move(1, 1)
    }
    const stopAt = performance.now() + (smoke ? 3500 : 95000)
    while (performance.now() < stopAt) {
      if (timerError) throw timerError
      if (ffError) throw ffError
      const state = await page.evaluate(() => {
        const { tour, environment, audio, bill, stage, facts } = window.__habitat
        return {
          tour,
          environment,
          audio,
          bill,
          spent: facts.spent,
          pending: facts.pending,
          frames: stage.metrics.frames,
        }
      })
      samples.push({ atMs: Math.round(performance.now() - startMono), ...state })
      if (!smoke && state.tour?.phase === 'interrupted') throw Error('Tour interrupted')
      if (!smoke && state.tour?.phase === 'finished') {
        finalTour = state.tour
        break
      }
      await new Promise((r) => setTimeout(r, 175))
    }
    if (!smoke) {
      assert.ok(finalTour, 'Tour did not finish within 95 seconds')
      const observed = new Set(samples.map((s) => s.tour.cue))
      for (const cue of [
        'table',
        'window',
        'clean',
        'real',
        'proof',
        'remove',
        'doors',
        'carry',
        'mix',
        'adopt',
        'undo',
        'studio',
        'sprint',
        'idle',
      ])
        assert.ok(observed.has(cue), cue)
      assert.ok(samples.some((s) => s.audio.scene.rain && s.audio.levels?.rain > 0))
      assert.ok(samples.some((s) => s.audio.scene.birds && s.audio.levels?.birds > 0))
      assert.ok(samples.every((s) => s.bill.calls === 0))
    }
    pump()
  } finally {
    clearInterval(ticker)
  }
  const stopEpoch = Date.now()
  await cdp.send('Page.stopScreencast')
  ff.stdin.end()
  const encoderDone = once(ff, 'close')
  const timing = await page.evaluate(() => ({
    contextSeconds: window.__recordAudio.context.currentTime - window.__recordAudio.audioClock,
    wallSeconds: (Date.now() - window.__recordAudio.startedEpochMs) / 1000,
    contextState: window.__recordAudio.context.state,
  }))
  const audioBase64 = await page.evaluate(async () => {
    const { recorder, chunks } = window.__recordAudio
    await new Promise((resolve, reject) => {
      recorder.addEventListener('stop', resolve, { once: true })
      recorder.addEventListener('error', reject, { once: true })
      recorder.stop()
    })
    const bytes = new Uint8Array(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 32768)
      binary += String.fromCharCode(...bytes.subarray(i, i + 32768))
    return btoa(binary)
  })
  const [exitCode] = await encoderDone
  assert.equal(exitCode, 0, 'Video encoder failed')
  ff = undefined
  await writeFile(rawAudio, Buffer.from(audioBase64, 'base64'))
  assert.equal(errors.length, 0, errors.join('\n'))
  const audioOffset = (startEpoch - audioStart) / 1000
  console.log({
    audioOffset,
    timing,
    framesWritten,
    seconds: framesWritten / 30,
    wall: (stopEpoch - startEpoch) / 1000,
  })
  assert.equal(timing.contextState, 'running')
  assert.ok(
    Math.abs(timing.contextSeconds - timing.wallSeconds) < 0.2,
    'Audio clock drifted from screen capture',
  )
  assert.ok(audioOffset >= 0)
  const film = finishFilm({ temp, rawVideo, rawAudio, framesWritten, audioOffset, tourStart })
  assert.equal(await sha256(input), htmlHash, 'Production build changed during capture')
  assert.equal(await sha256('dist/forma-habitat-runtime.html'), runtimeHash)
  const receipt = {
    source: input,
    htmlSha256: htmlHash,
    runtimeSha256: runtimeHash,
    chrome: browser.version(),
    video: 'Forma-Demo.mp4',
    sha256: await sha256(join(temp, 'Forma-Demo.mp4')),
    ffmpeg: execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0],
    wallStartEpochMs: startEpoch,
    wallStopEpochMs: stopEpoch,
    firstCdpTimestampEpochMs: firstTimestamp,
    lastCdpTimestampEpochMs: latestTimestamp,
    audioClock: timing,
    audioStartEpochMs: audioStart,
    audioTrimSeconds: audioOffset,
    tourStartMs: tourStart,
    receivedFrames: received,
    encodedFrames: framesWritten,
    duplicateFrames: duplicated,
    outOfOrderFrames: outOfOrder,
    frameTimestampsEpochMs: frameTimestamps,
    encodedFrameSourceTimestampsEpochMs: encodedTimestamps,
    maxPendingBytes,
    finalTour,
    samples,
    ...film,
  }
  await writeFile(join(temp, 'Forma-Demo-recording.json'), JSON.stringify(receipt, null, 2) + '\n')
  for (const file of ['Forma-Demo.mp4', 'Forma-Demo-contact.jpg', 'Forma-Demo-recording.json'])
    await rename(join(temp, file), join(out, file))
  console.log(
    JSON.stringify(
      {
        out,
        duration: film.probe.format.duration,
        received,
        framesWritten,
        duplicated,
        finalTour,
        volume: film.volume,
      },
      null,
      2,
    ),
  )
} finally {
  if (ff) ff.kill('SIGTERM')
  await browser.close()
  await server.close()
  await rm(temp, { recursive: true, force: true })
}
