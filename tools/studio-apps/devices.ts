import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { z } from 'zod'
import { sampleRate, synth, type Station } from '../../plugins/app-studio-devices/sound'
import { destination } from '../../plugins/app-studio-devices/locations'

const session = z.uuid()
const launch = z.discriminatedUnion('device', [
  z.strictObject({
    device: z.literal('browser'),
    id: session,
    approvedOrigin: z.string().max(120),
    site: z.enum(['studio', 'architecture', 'museum']),
  }),
  z.strictObject({
    device: z.literal('audio'),
    id: session,
    approved: z.literal(true),
    station: z.enum(['jazz', 'sea']),
  }),
])
export function wave(station: Station) {
  const [l, r] = synth(station)
  const n = 4 * l.length,
    b = Buffer.alloc(44 + n)
  b.write('RIFF')
  b.writeUInt32LE(n + 36, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(2, 22)
  b.writeUInt32LE(sampleRate, 24)
  b.writeUInt32LE(4 * sampleRate, 28)
  b.writeUInt16LE(4, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(n, 40)
  const pcm = (f: number) => Math.round(32767 * Math.min(1, Math.max(-1, f)))
  for (let i = 0; i < l.length; i++) {
    b.writeInt16LE(pcm(l[i]), 44 + i * 4)
    b.writeInt16LE(pcm(r[i]), 46 + i * 4)
  }
  return b
}
type Running = { controller: AbortController; release: () => void; done: ReturnType<typeof setTimeout> }
export function studioDevices() {
  const live = new Map<string, Running>()
  function stop(id: string) {
    const row = live.get(id)
    if (!row) return false
    live.delete(id)
    clearTimeout(row.done)
    row.controller.abort()
    row.release()
    return true
  }
  async function handle(op: string, raw: unknown, origin: string, signal: AbortSignal) {
    if (op === 'revoke') return { revoked: stop(z.strictObject({ id: session }).parse(raw).id) }
    if (op !== 'activate') throw Error('未登记的设备操作。')
    const a = launch.parse(raw)
    if (live.has(a.id) || live.size >= 4) throw Error('请先关闭已有的外部连接。')
    const { id } = a,
      controller = new AbortController()
    const row: Running = {
      controller,
      release: () => {},
      done: setTimeout(() => stop(id), 10 * 60 * 1000),
    }
    live.set(id, row)
    const combined = AbortSignal.any([controller.signal, signal])
    try {
      combined.throwIfAborted()
      if (a.device === 'browser') {
        const target = destination(a.site, origin)
        if (a.approvedOrigin !== target.origin) throw Error('站点与本次授权不符。')
        const { chromium } = await import('playwright-core')
        const browser = await chromium.launch({
          channel: 'chrome',
          headless: false,
          args: ['--disable-background-networking', '--no-first-run', '--window-size=1040,780'],
        })
        row.release = () => void browser.close().catch(() => {})
        browser.once('disconnected', () => stop(id))
        if (combined.aborted) {
          row.release()
          combined.throwIfAborted()
        }
        const page = await browser.newPage({
          viewport: { width: 1024, height: 680 },
          serviceWorkers: 'block',
        })
        await page.route('**/*', (route) =>
          new URL(route.request().url()).origin === target.origin ? route.continue() : route.abort(),
        )
        await page.routeWebSocket('**/*', (socket) => socket.close())
        const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 25000 })
        if (!response?.ok() || new URL(page.url()).origin !== target.origin) throw Error('站点未打开。')
        combined.throwIfAborted()
        return {
          opened: true,
          application: 'Google Chrome',
          origin: target.origin,
          title: (await page.title()).slice(0, 96),
          status: response.status(),
        }
      }
      if (process.platform !== 'darwin') throw Error('本机缺少 macOS 音频输出。')
      const folder = await mkdtemp(join(tmpdir(), 'forma-radio-'))
      const file = join(folder, 'station.wav')
      try {
        const data = wave(a.station)
        await writeFile(file, data, { mode: 0o600 })
        combined.throwIfAborted()
        const player = spawn('/usr/bin/afplay', ['-v', '0.32', file], { stdio: 'ignore' })
        const clean = () => void rm(folder, { recursive: true, force: true })
        player.once('exit', () => {
          clean()
          stop(id)
        })
        row.release = () => {
          if (player.exitCode === null) player.kill('SIGTERM')
        }
        await once(player, 'spawn')
        if (combined.aborted) {
          row.release()
          combined.throwIfAborted()
        }
        return {
          playing: true,
          application: 'macOS afplay',
          bytes: data.length,
          duration: (data.length - 44) / (4 * sampleRate),
        }
      } catch (e) {
        await rm(folder, { recursive: true, force: true })
        throw e
      }
    } catch (e) {
      stop(id)
      throw e
    }
  }
  return {
    handle,
    close: () => {
      for (const id of live.keys()) stop(id)
    },
  }
}
