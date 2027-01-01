import { motionPacks, clipKey } from '../motion/community'
import type { HabitatStage } from '../habitat/stage'
import type { Surface } from './camera'
import { message } from '../studio/controls'

export function installGesture(
  stage: HabitatStage,
  surface: Surface,
  clip: string,
  root: HTMLElement,
  signal: AbortSignal,
  notice: (s: string) => void,
  onReady?: () => Promise<void>,
) {
  let evidence: unknown
  async function begin() {
    for (let i = 0; i < 600 && !signal.aborted; i++) {
      const director = await stage.motionRoom()
      const ready = (stage.diagnostics().guide as { ready?: boolean })?.ready
      if (!director || !ready) {
        await new Promise((r) => setTimeout(r, 50))
        continue
      }
      if (signal.aborted || root.hidden) return
      await onReady?.()
      if (signal.aborted) return
      const pack = motionPacks().find((p) => p.id === clip)
      if (!pack) throw Error('远眺动作未安装。')
      const light = surface.sunDirection()
      const yaw = Math.atan2(light.x, light.z)
      const elevation = (Math.asin(light.y) * 180) / Math.PI
      const shade = elevation > 0 && elevation < 43 && !director.seated
      const request = crypto.randomUUID()
      if (shade) {
        const result = await director.submit(
          { v: 1, id: request, actorId: 'aiCompanion', op: 'clip', key: clipKey(pack), strength: 1 },
          undefined,
          yaw,
        )
        if (result.reason) throw Error('暂时无法远眺。')
      }
      evidence = { towardSun: shade, sun: light.toArray(), elevation, yaw, request, clip: pack.id }
      root.dataset.ready = 'true'
      return
    }
    if (!signal.aborted) throw Error('正在等待伴侣就绪。')
  }
  void begin().catch((e) => notice(message(e)))
  return () => evidence
}
