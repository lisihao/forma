/** Optional developer sidecar. No runtime dependency on a native package.
 * Never put a caller-supplied filename, graph or shell command on the CLI. */
import { execFile } from 'node:child_process'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { promisify } from 'node:util'
import {
  makeLumenScene,
  lumenMaterials,
  shotSchema,
  studioHDR,
  type ShotOptions,
} from './lumen-scene.ts'

const run = promisify(execFile)
export const trustedLumenRoot = () => resolve(process.env.FORMA_LUMEN_HOME || '.local/lumen')
export async function localLumen(root = trustedLumenRoot()) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return
  const parent = join(root, 'node_modules/@lumiscia')
  const cli = join(parent, 'lumen-cli/bin/lumen.js')
  const oidn = join(root, 'oidn/lib')
  try {
    await Promise.all([access(cli), access(join(parent, 'lumen-cli-darwin-arm64/bin/lumen'))])
    for (const pkg of ['lumen-cli', 'lumen-cli-darwin-arm64']) {
      const manifest = JSON.parse(await readFile(join(parent, pkg, 'package.json'), 'utf8'))
      if (manifest.version !== '0.9.0' || manifest.name !== '@lumiscia/' + pkg) return
    }
    const denoiser = await access(join(oidn, 'libOpenImageDenoise.2.dylib')).then(
      () => true,
      () => false,
    )
    return { cli, oidn, denoiser }
  } catch {
    return
  }
}

type Report = { ok: boolean; diagnostics: { code: string; message: string }[] }
export function checkPathResult(report: Report, log: string, denoise: boolean) {
  if (
    !report.ok ||
    report.diagnostics.some((d) => d.code === 'scene.path_tracing_unavailable') ||
    log.includes('scene.path_tracing_unavailable')
  )
    throw Error('Lumen 未完成路径追踪，已拒绝回退图。')
  const adapter = log.match(/selected wgpu adapter adapter=(.+?) backend=Metal\b/)?.[1]
  if (!adapter) throw Error('Lumen 没有确认 Metal 设备。')
  const device = log.match(/opened Open Image Denoise on_cpu=(false|true)/)?.[1]
  const unavailable = report.diagnostics.some((d) => d.code === 'scene.denoiser_unavailable')
  const oidn = !denoise || unavailable || !device ? 'off' : device === 'false' ? 'Metal' : 'CPU'
  return { adapter, backend: 'Metal', oidn }
}

export async function renderLumen(bytes: Buffer, options: ShotOptions = {}, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const installed = await localLumen()
  if (!installed) throw Error('本机尚未安装 Lumen 0.9.0。')
  const settings = shotSchema.parse(options)
  settings.denoise &&= installed.denoiser
  const scene = makeLumenScene(bytes, settings)
  const { data: model, transmissionPanes } = lumenMaterials(bytes)
  const folder = await mkdtemp(join(tmpdir(), 'forma-render-'))
  const name = settings.orbit ? 'render.mp4' : 'render.png'
  const start = performance.now()
  try {
    await Promise.all([
      writeFile(join(folder, 'subject.glb'), model),
      writeFile(join(folder, 'studio.hdr'), studioHDR()),
      writeFile(join(folder, 'scene.json'), JSON.stringify(scene)),
    ])
    signal?.throwIfAborted()
    const { stdout, stderr } = await run(
      process.execPath,
      [
        installed.cli,
        'render',
        'scene.json',
        '--media-root',
        '.',
        '--report',
        'report.json',
        '-o',
        name,
        ...(settings.orbit ? ['--codec', 'h264', '--quality', 'high'] : []),
      ],
      {
        cwd: folder,
        signal,
        timeout: settings.orbit ? 3_600_000 : 240_000,
        maxBuffer: 6 * 1024 * 1024,
        env: {
          PATH: dirname(process.execPath) + ':/usr/bin:/bin',
          HOME: folder,
          TMPDIR: folder,
          WGPU_BACKEND: 'metal',
          LUMEN_OIDN_DOWNLOAD: '0',
          LUMEN_OIDN_DIR: installed.oidn,
          RUST_LOG: 'info',
          NO_COLOR: '1',
        },
      },
    )
    const report = JSON.parse(await readFile(join(folder, 'report.json'), 'utf8')) as Report
    const log = stdout + '\n' + stderr
    const devices = checkPathResult(report, log, settings.denoise)
    const frames = Number(log.match(/render complete frames=(\d+)/)?.[1])
    if (frames !== scene.timeline.duration_frames) throw Error('渲染帧数不完整。')
    const data = await readFile(join(folder, name))
    const digest = (value: Buffer) => createHash('sha256').update(value).digest('hex')
    return {
      data,
      scene,
      receipt: {
        version: '0.9.0',
        ...devices,
        frames,
        settings,
        elapsedMs: Math.round(performance.now() - start),
        cliMs: Number(log.match(/\btotal_ms=(\d+)/)?.[1]) || null,
        sourceSha256: digest(bytes),
        renderedGlbSha256: digest(model),
        outputSha256: digest(data),
        transmissionPanes,
        diagnostics: report.diagnostics.map((d) => d.code),
        evidence: log
          .split('\n')
          .filter((line) =>
            /selected wgpu adapter|opened Open Image Denoise|render complete frames=/.test(line),
          ),
      },
    }
  } finally {
    await rm(folder, { force: true, recursive: true })
  }
}
