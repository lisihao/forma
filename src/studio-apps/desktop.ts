import { ObjectAppController } from '../composer/object-app'
import type { HabitatStage } from '../habitat/stage'
import { onDesk, type Device } from '../../plugins/app-studio-devices/render'
import { player } from '../../plugins/app-studio-devices/player'
import { destination, type Destination } from '../../plugins/app-studio-devices/locations'
import type { Station } from '../../plugins/app-studio-devices/sound'
import { local } from './bridge'

export type Grant = { site: Destination } | { speakers: true }
type Hardware = {
  id: string
  result?: {
    application: string
    title?: string
    origin?: string
    status?: number
    playing?: boolean
    duration?: number
  }
}
/** Hardware leases are intentionally absent from C1 snapshots. A saved
 * browser title, model selection or replay cannot start an external app. */
export function desktop(
  stage: HabitatStage,
  anchor: () => string,
  clicked: (device: Device) => void,
  notify: (s: string) => void,
) {
  const surface = stage.workSurface()!
  if (!surface) throw Error('工作桌尚未就绪。')
  const models = onDesk(surface, clicked)
  const audio = player()
  const lifetime = new AbortController()
  let station: Station = 'jazz'
  let lease: Hardware | undefined
  let timer: number | undefined
  let reach: { id: string; targetId: string } | undefined
  let operation: { device: Device; contact: boolean; pose?: unknown } | undefined
  let trace: Record<string, unknown> = {}
  async function unplug() {
    const previous = lease
    lease = undefined
    clearTimeout(timer)
    if (previous)
      await local('revoke', { id: previous.id }).catch(() => notify('本机服务未应答，请检查设备。'))
  }
  function finish() {
    if (reach) stage.workTask({ ...reach, phase: 'completed' })
    reach = undefined
  }
  const controller = new ObjectAppController((id) =>
    ['desktop.browser', 'desktop.radio'].includes(id)
      ? {
          enter() {},
          save: () => ({ station }),
          pause() {
            void unplug()
            void audio.pause()
            models.tune(false, station)
            models.display('已暂停')
          },
          resume() {
            void audio.resume()
            models.tune(true, station)
          },
          exit() {
            void unplug()
            audio.stop()
            models.tune(false, station)
            models.display('本地工作台')
            finish()
          },
        }
      : undefined,
  )
  function off() {
    if (controller.phase !== 'closed') controller.close()
    trace = { stopped: true }
    finish()
  }
  async function operate(device: Device, signal: AbortSignal) {
    finish()
    const targetId = anchor()
    const point = models.point(device)
    const left = device === 'radio'
    // Keep the hand, object and actor in shot while using the existing
    // stage's normal camera and surface approach, including on a new desk.
    const ratio = surface.camera.aspect
    stage.frameAt(
      [point.x + (ratio < 1 ? 0 : 0.28), surface.table.max.y + 0.32, point.z - 0.14],
      left ? -0.59 : 0.49,
      0.145,
      ratio < 1 ? 1.23 : 1.66,
    )
    const task = (reach = { id: crypto.randomUUID(), targetId })
    operation = { device, contact: false }
    const current = operation
    await new Promise<void>((resolve, reject) => {
      const waiting = new AbortController()
      const end = (e?: Error) => {
        if (waiting.signal.aborted) return
        clearTimeout(timeout)
        waiting.abort()
        if (e) {
          finish()
          reject(e)
        } else resolve()
      }
      const timeout = setTimeout(() => {
        current.pose = stage.diagnostics().workTask
        end(Error('搭档未能触到设备，请切换到可操作物件的伴侣再试。'))
      }, 12800)
      signal.addEventListener('abort', () => end(new DOMException('已取消', 'AbortError')), {
        once: true,
        signal: waiting.signal,
      })
      const factory = models.contact(device, () => {
        if (!current.contact) {
          current.contact = true
          current.pose = stage.diagnostics().workTask
          end()
        }
      })
      const issued = stage.workTask({ ...task, phase: 'started' }, factory)
      if (!issued) end(Error('搭档正在使用其他工具。'))
    })
    signal.throwIfAborted()
    setTimeout(() => {
      if (reach === task) finish()
    }, 1500)
  }
  async function connect(grant: Grant, signal: AbortSignal) {
    const id = crypto.randomUUID()
    const state: Hardware = { id }
    lease = state
    const params =
      'site' in grant
        ? {
            id,
            device: 'browser',
            site: grant.site,
            approvedOrigin: destination(grant.site, location.origin).origin,
          }
        : { id, device: 'audio', station, approved: true }
    try {
      const result = await local<NonNullable<Hardware['result']>>('activate', params, signal)
      if (state !== lease || signal.aborted) {
        void local('revoke', { id }).catch(() => {})
        throw new DOMException('已撤销', 'AbortError')
      }
      state.result = result
      timer = window.setTimeout(
        () => {
          if (lease === state) {
            off()
            notify('设备使用已结束。')
          }
        },
        (result.duration ?? 600) * 1000,
      )
      return result
    } catch (e) {
      if (lease === state) await unplug()
      throw e
    }
  }
  async function run(
    device: Device,
    args: { action: string; station?: Station },
    grant: Grant | undefined,
    abort: AbortSignal,
  ) {
    const signal = AbortSignal.any([abort, lifetime.signal])
    signal.throwIfAborted()
    const radio = device === 'radio',
      isLocal = !grant
    if (['close', 'stop'].includes(args.action)) {
      off()
      return (trace = { device, stopped: true })
    }
    if (args.action === 'pause') {
      if (controller.phase !== 'active' || controller.save().appId !== 'desktop.radio')
        throw Error('收音机尚未播放。')
      if (lease) off()
      else controller.pause()
      return (trace = { device, paused: true })
    }
    if (args.action === 'resume' && controller.phase === 'paused' && !grant) {
      controller.resume()
      return (trace = { device, playing: true, station })
    }
    if (radio && isLocal) await audio.unlock()
    await unplug()
    signal.throwIfAborted()
    off()
    controller.open({
      version: 1,
      objectId: device,
      appId: 'desktop.' + device,
      controller: 'aiCompanion',
      state: { station },
    })
    try {
      if (radio)
        station =
          args.action === 'next' ? (station === 'jazz' ? 'sea' : 'jazz') : (args.station ?? station)
      notify(radio ? '搭档正在操作收音机…' : '搭档正在操作工作站…')
      await operate(device, signal)
      const result = grant
        ? await connect(grant, signal)
        : radio
          ? await audio.tune(station, lifetime.signal)
          : { application: 'local', title: '设计参考 · 本地方案', origin: '' }
      signal.throwIfAborted()
      if (radio) models.tune(true, station)
      else if ('title' in result) models.display(result.title || '网页已打开', result.origin)
      return (trace = { device, ...result, ...(radio ? { station } : {}), contact: operation?.contact })
    } catch (e) {
      off()
      throw e
    }
  }
  return {
    run,
    off,
    unlock: audio.unlock,
    diagnostic: () => ({
      device: models.status(),
      app: controller.phase,
      observation: operation,
      output: trace,
      external: !!lease,
      level: audio.meter(),
    }),
    dispose() {
      lifetime.abort()
      off()
      audio.dispose()
      models.dispose()
    },
  }
}
export type Desktop = ReturnType<typeof desktop>
