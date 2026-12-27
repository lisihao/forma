import * as THREE from 'three'
import type { FormaPlugin, WidgetContext, WidgetInstance } from '../../src/plugins/types'
import type { GlbAsset } from '../../src/spatial/glb'
import { createLibrary, displayName, resources, schema, type Config, type Library } from './artifact'
import { buildObject, objectPose } from './finish'
import { createExplosion, partOutline } from './explode'
import { createArticulation } from './articulation'
import type { PhysicsObject, PhysicsObservation } from '../../src/physics/types'
import { edit } from './editor'
import { ruleActive, type ForgeFacts } from './proposal'
import manifest from './plugin.json'

const rotate = (config: Config) => ({ ...config, turn: (config.turn + 1) % 8 })
const clickNames = { turn: '旋转 45°', lift: '切换高度', tilt: '切换倾斜', glow: '切换灯光' }
function summary(config: Config, facts?: ForgeFacts) {
  const app = behavior(config)
  if (facts && app?.rule.metric.includes('_') && app.rule.actions.includes('glow'))
    return objectPose(app, config.turn, active(config, facts)).glow ? '已点亮' : '熄灭'
  return config.app
    ? config.app.title + '　' + clickNames[config.app.click]
    : displayName(config.design) + '　' + config.turn * 45 + '°'
}
const behavior = (config: Config) => config.app ?? config.behavior
const active = (config: Config, facts: ForgeFacts) => {
  const binding = behavior(config)
  return !!binding && ruleActive(binding.rule, facts)
}
type Display = ReturnType<typeof buildObject> & {
  digest: string
  explosion: ReturnType<typeof createExplosion>
  outline: ReturnType<typeof partOutline>
  parts: string[]
  articulate?: ReturnType<typeof createArticulation>
}
type MountState =
  | { phase: 'empty' | 'disposed' }
  | { phase: 'loading'; design: string; previous?: Display }
  | { phase: 'ready'; design: string; display: Display }
  | { phase: 'error'; design: string; message: string }

export function mountObject(
  ctx: WidgetContext,
  library: Pick<Library, 'model'> & Partial<Pick<Library, 'onReview'>>,
): WidgetInstance<Config> {
  let state: MountState = { phase: 'empty' }
  let config: Config
  let expanded = false
  let selected: string | undefined
  let triggered = false
  let latestPose: { object: PhysicsObject; observation: PhysicsObservation } | undefined
  let motion: number | undefined
  function stopMotion() {
    if (motion !== undefined) cancelAnimationFrame(motion)
    motion = undefined
  }
  function visible() {
    return state.phase === 'ready'
      ? state.display
      : state.phase === 'loading'
        ? state.previous
        : undefined
  }
  function release(display?: Display) {
    display?.outline()
    display?.explosion.dispose()
    display?.group.removeFromParent()
    display?.dispose()
  }
  function pose(display: Display, first = false, spin = false) {
    const { lift, yaw, tilt, glow } = objectPose(behavior(config), config.turn, triggered)
    const [x, z] = config.position
    const y = ctx.desk.top + lift
    display.setGlow(glow)
    const { position, rotation } = display.group
    if (
      first ||
      position.x !== ctx.desk.x + x ||
      position.z !== ctx.desk.z + z ||
      position.y !== y ||
      rotation.z !== tilt ||
      rotation.y !== yaw
    ) {
      stopMotion()
      position.set(ctx.desk.x + x, y, ctx.desk.z + z)
      rotation.set(0, yaw, tilt, 'YXZ')
      ctx.geometryChanged?.()
      // A single finite turn on the rising edge, including for symmetric
      // objects. No clock is needed to hold the final pose.
      if (
        spin &&
        typeof window !== 'undefined' &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        const start = performance.now()
        const step = (time: number) => {
          if (state.phase !== 'ready' || state.display !== display || ctx.signal.aborted) return
          const t = Math.min(1, Math.max(0, (time - start) / 460))
          rotation.y = yaw - (1 - t) ** 3 * (Math.PI * 2.5)
          ctx.geometryChanged?.()
          motion = t < 1 ? requestAnimationFrame(step) : undefined
        }
        motion = requestAnimationFrame(step)
      }
    }
  }
  function attach(design: string, asset: GlbAsset) {
    if (config.app && config.app.glb !== asset.digest) throw Error('作品与模型回执的几何摘要不符')
    const built = buildObject(ctx, asset, config.app?.materials, config.partEdits)
    const display: Display = {
      ...built,
      digest: asset.digest,
      parts: asset.parts.map((p) => p.name),
      explosion: createExplosion(built.group, () => ctx.geometryChanged?.()),
      outline: partOutline(built.group),
    }
    ctx.root.add(display.group)
    release(visible())
    state = { phase: 'ready', design, display }
    if (latestPose) {
      display.articulate = createArticulation(built.group)
      display.articulate(latestPose.object, latestPose.observation)
    }
    display.explosion.set(expanded, true)
    display.outline(selected)
    pose(display, true)
  }
  const unwatch = library.onReview?.(({ design, asset }) => {
    if (!ctx.signal.aborted && state.phase === 'error' && state.design === design) attach(design, asset)
  })
  function dispose() {
    if (state.phase === 'disposed') return
    unwatch?.()
    stopMotion()
    release(visible())
    state = { phase: 'disposed' }
    ctx.signal.removeEventListener('abort', dispose)
  }
  ctx.signal.addEventListener('abort', dispose, { once: true })
  return {
    update({ config: next, view }) {
      if (ctx.signal.aborted || state.phase === 'disposed') return
      const previous = config
      const wasActive = triggered
      config = next
      triggered = active(next, view.facts)
      if (
        'design' in state &&
        state.design === next.design &&
        previous.app?.glb === next.app?.glb &&
        JSON.stringify(previous.app?.materials) === JSON.stringify(next.app?.materials) &&
        JSON.stringify(previous.partEdits) === JSON.stringify(next.partEdits)
      ) {
        if (
          state.phase === 'ready' &&
          (wasActive !== triggered ||
            previous.turn !== next.turn ||
            behavior(previous)?.click !== behavior(next)?.click ||
            JSON.stringify(behavior(previous)?.rule) !== JSON.stringify(behavior(next)?.rule) ||
            next.position.some((n, i) => n !== previous.position[i]))
        )
          pose(
            state.display,
            false,
            !wasActive && triggered && behavior(next)?.rule.actions.includes('spin'),
          )
        return
      }
      stopMotion()
      // Keep the mounted drawing until the successor owns its finish leases.
      // This also avoids re-baking shared textures during a parameter edit.
      const request = { phase: 'loading', design: next.design, previous: visible() } as const
      state = request
      void library
        .model(next.design)
        .then((asset) => {
          // A→B→A still has three distinct owners. A late callback from the
          // first A must not allocate any GL handle for the last A.
          if (state !== request || ctx.signal.aborted) return
          attach(request.design, asset)
        })
        .catch((error) => {
          if (state !== request || ctx.signal.aborted) return
          release(request.previous)
          const message = error instanceof Error ? error.message : '无法读取作品'
          state = { phase: 'error', design: request.design, message }
          ctx.geometryChanged?.()
          ctx.error?.(message)
        })
    },
    articulate(object: PhysicsObject, observation: PhysicsObservation) {
      if (state.phase === 'disposed' || ctx.signal.aborted) return
      latestPose = { object, observation }
      const display = visible()
      if (display) (display.articulate ??= createArticulation(display.group))(object, observation)
    },
    parts: () => visible()?.parts ?? [],
    inspectParts(open, part) {
      expanded = open
      selected = part
      const display = visible()
      display?.explosion.set(open)
      display?.outline(part)
      ctx.request()
    },
    pickPart(ray) {
      if (state.phase !== 'ready') return
      const { group } = state.display
      group.updateWorldMatrix(true, true)
      const hit = ray.intersectObjects(group.children, false)[0]
      if (hit?.object.userData.partName)
        return { name: hit.object.userData.partName, distance: hit.distance }
    },
    pick(ray) {
      if (state.phase !== 'ready') return
      state.display.group.updateWorldMatrix(true, true)
      if (ray.intersectObject(state.display.group, true).length) return 'turn'
    },
    diagnostics() {
      if (state.phase !== 'ready')
        return { phase: state.phase, error: state.phase === 'error' ? state.message : undefined }
      const binding = behavior(config)
      const meshes = state.display.group.children.filter(
        (o): o is THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> =>
          o instanceof THREE.Mesh && !!o.userData.partKey,
      )
      const bound = meshes.filter(
        (m) =>
          m.material.map?.name.startsWith('Matsynth/') &&
          m.material.normalMap &&
          m.material.roughnessMap,
      )
      return {
        phase: state.phase,
        digest: state.display.digest,
        explosion: state.display.explosion.amount,
        selected,
        parts: meshes.map((m) => ({
          name: m.userData.partName,
          finish: m.material.map?.name.split('/')[1],
          glow: m.material.emissive.getHexString(),
          position: m.position.toArray(),
        })),
        turn: config.turn,
        ...(binding
          ? {
              active: triggered,
              when: binding.rule.when,
              click: binding.click,
              lift: state.display.group.position.y - ctx.desk.top,
              tilt: state.display.group.rotation.z,
              yaw: state.display.group.rotation.y,
              glow:
                meshes.find((m) => m.material.emissive.getHex())?.material.emissive.getHexString() ??
                '000000',
              litMeshes: meshes.filter((m) => m.material.emissive.getHex()).length,
              litParts: [
                ...new Set(
                  meshes.filter((m) => m.material.emissive.getHex()).map((m) => m.name.split(' / ')[0]),
                ),
              ],
            }
          : {}),
        meshes: meshes.length,
        finished: bound.length,
        finishes: [...new Set(bound.map((m) => m.material.map!.name.split('/')[1]))].sort(),
      }
    },
    dispose,
  }
}

const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: 1,
  register(host) {
    const library = createLibrary()
    host.widgets.register<Config>({
      id: 'forge',
      title: '造物',
      schema,
      resources,
      hint: '点击作品交互，在透视台的「造物」中查看规则或换一件。',
      summary,
      guide: (config, facts) => (active(config, facts) ? behavior(config)?.rule.message : undefined),
      actions: { turn: rotate },
      rule: (config) => behavior(config)?.rule,
      bindingDomains: { turn: [0, 1, 2, 3, 4, 5, 6, 7], custom: [0, 1] },
      bindings: {
        turn: (config) => config.turn,
        custom: (config) => Number(config.design.startsWith('v1.')),
      },
      editor: (context) => edit(context, library),
      mount: (ctx) => mountObject(ctx, library),
      render2d(ctx) {
        const rotate = document.createElement('button')
        rotate.type = 'button'
        rotate.onclick = () => ctx.dispatch('turn')
        ctx.root.append(rotate)
        return {
          update({ config, view }) {
            const row = view.spec.ecs?.find((e) => e.id === ctx.id)
            const action = row?.transfer
            rotate.textContent = action
              ? action.mode === 'pour'
                ? '倒向下一只容器'
                : '传递给下一个目标'
              : summary(config) +
                (behavior(config) ? (active(config, view.facts) ? '　已触发' : '　未触发') : '　旋转')
          },
          dispose() {
            rotate.remove()
          },
        }
      },
    })
  },
}
export default plugin
