import { resolve } from 'node:path'
import { center } from '../compute/center'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { shotSchema } from './lumen-scene.ts'
import { localLumen, renderLumen, trustedLumenRoot } from './lumen-bridge.ts'

/** Called only behind the design service's same-origin / loopback gate.
 * The browser can supply a self-contained model; never a path or node graph. */
export function lumenEndpoint() {
  let active = false
  return async (req: IncomingMessage, res: ServerResponse, signal: AbortSignal) => {
    const json = (status: number, body: unknown) => {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    const cfg = center().state().tools.lumen
    // A user-entered path can be probed, never launched by a browser request.
    const installed =
      cfg.enabled && (!cfg.path || resolve(cfg.path) === trustedLumenRoot())
        ? await localLumen()
        : undefined
    const op = req.headers['x-forma-operation']
    if (op === 'availability') return json(200, { available: !!installed, oidn: !!installed?.denoiser })
    if (!installed) return json(503, { error: '本机未安装 Lumen 0.9.0。' })
    if (op !== 'render') return json(400, { error: '请从交付面板发起渲染。' })
    if (active) return json(409, { error: '本机正在出图，请稍后再试。' })
    active = true
    try {
      const parts: Buffer[] = []
      let count = 0
      for await (const chunk of req) {
        count += chunk.length
        if (count > 64 * 1024 * 1024) return json(413, { error: 'GLB 超过 64 MiB，请从命令行渲染。' })
        parts.push(chunk)
      }
      const shot = req.headers['x-forma-interior-camera']
      const options =
        typeof shot === 'string'
          ? shotSchema
              .pick({
                width: true,
                height: true,
                camera: true,
                samples: true,
                bounces: true,
                denoise: true,
              })
              .parse(JSON.parse(shot))
          : undefined
      if (
        options &&
        (!options.camera ||
          options.width > 1024 ||
          options.height > 1024 ||
          options.samples > 64 ||
          options.bounces > 8)
      )
        return json(400, { error: '内景相机超出工作台限制。' })
      const { data, receipt } = await renderLumen(Buffer.concat(parts), options, signal)
      if (signal.aborted || res.destroyed) return
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        'X-Forma-Samples': receipt.settings.samples,
        'X-Forma-Bounces': receipt.settings.bounces,
        'X-Forma-OIDN': receipt.oidn,
        'X-Forma-Elapsed': receipt.elapsedMs,
        'X-Forma-Alpha-Panes': receipt.transmissionPanes,
      })
      res.end(data)
    } catch (error) {
      if (!signal.aborted)
        json(422, {
          error:
            error instanceof Error && error.message.startsWith('Lumen ')
              ? error.message
              : '本机出图未完成。请确认模型完整且设备支持 Metal 路径追踪。',
        })
    } finally {
      active = false
    }
  }
}
