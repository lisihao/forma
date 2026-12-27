import * as THREE from 'three'
import { z } from 'zod'
import { glowColors, objectRule, objectPose, ruleActive } from '../../src/composer/behavior'
import type { FormaPlugin } from '../../src/plugins/types'
import manifest from './plugin.json'
import { bindFinish } from '../material-matsynth/finish'

const durations = [15, 25, 45] as const
const schema = z
  .object({
    rule: objectRule.optional(),
    minutes: z.union([z.literal(15), z.literal(25), z.literal(45)]).default(25),
    position: z.tuple([z.number().min(-1.24).max(1.24), z.number().min(-0.45).max(0.45)]).optional(),
    remainingMs: z
      .number()
      .int()
      .min(0)
      .max(45 * 60_000)
      .optional(),
    deadline: z.number().int().nonnegative().nullable().default(null),
  })
  .strict()
  .transform((value) => ({ ...value, remainingMs: value.remainingMs ?? value.minutes * 60_000 }))
  .refine(
    (value) => value.remainingMs <= value.minutes * 60_000,
    'Remaining time exceeds selected duration',
  )
export type Config = z.infer<typeof schema>
const remaining = (config: Config, now: number) =>
  config.deadline === null
    ? config.remainingMs
    : Math.max(0, Math.min(config.remainingMs, config.deadline - now))
const timeText = (ms: number) => {
  const seconds = Math.ceil(ms / 1000)
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

/** One cancellable, idle-free clock for either visual representation. */
function clock(
  render: (config: Config, ms: number) => void,
  dispatch: (action: string) => boolean | void,
  onTick: () => void = () => {},
) {
  let config: Config | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const completed = new Set<number>()
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  const draw = () => {
    if (config && !disposed) render(config, remaining(config, Date.now()))
  }
  const schedule = () => {
    stop()
    if (!config || config.deadline === null || disposed) return
    const deadline = config.deadline
    if (deadline <= Date.now() && completed.has(deadline)) return
    timer = setTimeout(
      () => {
        timer = undefined
        if (disposed || !config || config.deadline !== deadline) return
        draw()
        onTick()
        if (Date.now() >= deadline) {
          if (!completed.has(deadline)) {
            // A preview owns the session until adoption or cancellation.
            // Retry only after its next host update, never on a polling loop.
            if (dispatch('finish') !== false) completed.add(deadline)
          }
        } else schedule()
      },
      Math.max(0, Math.min(1000, deadline - Date.now())),
    )
  }
  return {
    update(value: Config) {
      if (disposed) return
      config = value
      draw()
      schedule()
    },
    dispose() {
      disposed = true
      stop()
    },
  }
}

const plugin: FormaPlugin = {
  ...manifest,
  apiVersion: manifest.apiVersion as 1,
  register(host) {
    host.widgets.register<Config>({
      id: 'focus-dial',
      title: '专注表盘',
      schema,
      hint: '点中央切换时长，点外圈开始或暂停',
      summary: (config) =>
        config.minutes +
        ' 分钟' +
        (config.deadline === null ? (config.remainingMs === 0 ? ' 已完成' : '') : ' 计时中'),
      actions: {
        cycle(config) {
          const minutes = durations[(durations.indexOf(config.minutes) + 1) % durations.length]
          return { ...config, minutes, remainingMs: minutes * 60_000, deadline: null }
        },
        toggle(config, now) {
          if (config.deadline !== null && config.deadline > now)
            return { ...config, remainingMs: remaining(config, now), deadline: null }
          const ms =
            config.deadline !== null
              ? config.minutes * 60_000
              : config.remainingMs || config.minutes * 60_000
          return { ...config, remainingMs: ms, deadline: now + ms }
        },
        finish(config, now) {
          if (config.deadline === null || config.deadline > now) return config
          return { ...config, remainingMs: 0, deadline: null }
        },
      },
      rule: (config) => config.rule,
      bindingDomains: { minutes: durations, running: [0, 1] },
      bindings: {
        minutes: (config) => config.minutes,
        running: (config) => Number(config.deadline !== null),
      },
      mount(ctx) {
        const group = new THREE.Group()
        const stand = new THREE.Group()
        ctx.root.add(stand)
        // The face leans towards the seated viewer while its lower edge meets the stand.
        group.position.y = 0.245
        group.rotation.x = Math.PI / 4
        stand.add(group)
        const metal = new THREE.MeshStandardMaterial({
          color: 0xb89862,
          metalness: 0.76,
          roughness: 0.27,
        })
        const darkMetal = new THREE.MeshStandardMaterial({
          color: 0x343538,
          metalness: 0.7,
          roughness: 0.35,
        })
        const face = new THREE.MeshStandardMaterial({
          color: 0x172b30,
          metalness: 0.25,
          roughness: 0.42,
        })
        const cream = new THREE.MeshStandardMaterial({
          color: 0xeadbb7,
          metalness: 0.25,
          roughness: 0.42,
        })
        const ink = new THREE.MeshStandardMaterial({
          color: 0xc68158,
          metalness: 0.55,
          roughness: 0.32,
        })
        // Bevelled rounded plinth and a soft contact patch anchor the instrument to the desk.
        const outline = new THREE.Shape()
        const w = 0.25,
          d = 0.155,
          r = 0.075
        outline.moveTo(-w + r, -d)
        outline.lineTo(w - r, -d)
        outline.quadraticCurveTo(w, -d, w, -d + r)
        outline.lineTo(w, d - r)
        outline.quadraticCurveTo(w, d, w - r, d)
        outline.lineTo(-w + r, d)
        outline.quadraticCurveTo(-w, d, -w, d - r)
        outline.lineTo(-w, -d + r)
        outline.quadraticCurveTo(-w, -d, -w + r, -d)
        const base = new THREE.Mesh(
          new THREE.ExtrudeGeometry(outline, {
            depth: 0.027,
            bevelEnabled: true,
            bevelSize: 0.008,
            bevelThickness: 0.008,
            bevelSegments: 3,
          }),
          darkMetal,
        )
        const baseUV = base.geometry.getAttribute('uv')
        for (let i = 0; i < baseUV.count; i++) baseUV.setXY(i, baseUV.getX(i) * 4, baseUV.getY(i) * 4)
        base.rotation.x = -Math.PI / 2
        base.position.y = 0.009
        stand.add(base)
        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.018, 48), metal)
        foot.scale.z = 0.65
        foot.position.y = 0.052
        stand.add(foot)
        let shadowTexture: THREE.CanvasTexture | undefined
        if (typeof document !== 'undefined') {
          const shadowCanvas = document.createElement('canvas')
          shadowCanvas.width = shadowCanvas.height = 128
          const shadowContext = shadowCanvas.getContext('2d')
          if (shadowContext) {
            const gradient = shadowContext.createRadialGradient(64, 64, 10, 64, 64, 62)
            gradient.addColorStop(0, 'rgba(0,0,0,0.38)')
            gradient.addColorStop(1, 'rgba(0,0,0,0)')
            shadowContext.fillStyle = gradient
            shadowContext.fillRect(0, 0, 128, 128)
            shadowTexture = new THREE.CanvasTexture(shadowCanvas)
            const shadow = new THREE.Mesh(
              new THREE.PlaneGeometry(0.76, 0.48),
              new THREE.MeshBasicMaterial({
                map: shadowTexture,
                transparent: true,
                depthWrite: false,
                polygonOffset: true,
                polygonOffsetFactor: -1,
              }),
            )
            shadow.rotation.x = -Math.PI / 2
            shadow.position.y = 0.002
            stand.add(shadow)
          }
        }
        const support = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 0.055), darkMetal)
        support.position.set(0, 0.12, -0.06)
        stand.add(support)
        const cylinder = (radius: number, height: number, y: number, material: THREE.Material) => {
          const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 64), material)
          mesh.position.y = y
          group.add(mesh)
          return mesh
        }
        cylinder(0.31, 0.038, 0.019, darkMetal)
        // Turn the bezel on its own axis. U follows the circumference, so
        // the finishing scratches curve round the dial and catch grazing light.
        const profile = [
          [0.304, 0.022],
          [0.311, 0.029],
          [0.313, 0.035],
          [0.313, 0.047],
          [0.311, 0.052],
          [0.306, 0.058],
          [0.303, 0.06],
          [0.302, 0.06],
          [0.3, 0.058],
          [0.299, 0.058],
          [0.283, 0.058],
          [0.281, 0.058],
          [0.278, 0.062],
          [0.275, 0.063],
          [0.273, 0.059],
          [0.273, 0.046],
        ].map(([radius, y]) => new THREE.Vector2(radius, y))
        const bezel = new THREE.LatheGeometry(profile, 256)
        const uv = bezel.getAttribute('uv')
        // Arc length keeps a constant scratch pitch across the bevels and
        // the flat annulus. The brushed-steel source tile spans 108 mm.
        const arc = [0]
        for (let i = 1; i < profile.length; i++)
          arc.push(arc[i - 1] + profile[i].distanceTo(profile[i - 1]))
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 9, arc[i % profile.length] / 0.22)
        const rim = new THREE.Mesh(bezel, metal)
        rim.name = 'focus-bezel'
        group.add(rim)
        cylinder(0.278, 0.008, 0.055, face)
        // Fine metal outer and inner chapter rings retain depth under oblique light.
        for (const radius of [0.286, 0.205]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.0022, 8, 80), metal)
          ring.rotation.x = Math.PI / 2
          ring.position.y = 0.061
          group.add(ring)
        }
        // Two instanced batches replace sixty independent draw calls.
        for (const major of [false, true]) {
          const marks = new THREE.InstancedMesh(
            new THREE.BoxGeometry(major ? 0.006 : 0.0025, 0.003, major ? 0.026 : 0.012),
            major ? cream : metal,
            major ? 12 : 48,
          )
          const matrix = new THREE.Matrix4(),
            rotation = new THREE.Quaternion(),
            scale = new THREE.Vector3(1, 1, 1)
          let index = 0
          for (let i = 0; i < 60; i++) {
            if ((i % 5 === 0) !== major) continue
            const angle = (i * Math.PI) / 30
            rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -angle)
            matrix.compose(
              new THREE.Vector3(Math.sin(angle) * 0.245, 0.063, -Math.cos(angle) * 0.245),
              rotation,
              scale,
            )
            marks.setMatrixAt(index++, matrix)
          }
          marks.instanceMatrix.needsUpdate = true
          group.add(marks)
        }
        const pointer = new THREE.Group()
        pointer.name = 'focus-pointer'
        pointer.position.y = 0.069
        group.add(pointer)
        const needle = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.005, 0.22), ink)
        needle.position.z = -0.11
        pointer.add(needle)
        cylinder(0.018, 0.009, 0.073, metal)
        cylinder(0.008, 0.01, 0.079, darkMetal)
        // The whole face is the click target.
        const hit = new THREE.Mesh(
          new THREE.CircleGeometry(0.275, 48),
          new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }),
        )
        hit.name = 'focus-hit'
        hit.rotation.x = -Math.PI / 2
        hit.position.y = 0.084
        group.add(hit)
        let texture: THREE.CanvasTexture | undefined
        let paint: ((config: Config, ms: number) => void) | undefined
        if (typeof document !== 'undefined') {
          const canvas = document.createElement('canvas')
          canvas.width = 512
          canvas.height = 512
          const context = canvas.getContext('2d')
          if (context) {
            texture = new THREE.CanvasTexture(canvas)
            texture.colorSpace = THREE.SRGBColorSpace
            const label = new THREE.Mesh(
              new THREE.PlaneGeometry(0.42, 0.42),
              new THREE.MeshBasicMaterial({
                map: texture,
                transparent: true,
                depthWrite: false,
                side: THREE.DoubleSide,
              }),
            )
            label.rotation.x = -Math.PI / 2
            label.position.y = 0.085
            label.renderOrder = 2
            group.add(label)
            paint = (config, ms) => {
              context.clearRect(0, 0, 512, 512)
              context.textAlign = 'center'
              // The inset masks the pointer behind the display, not through the digits.
              context.fillStyle = '#14272a'
              context.beginPath()
              context.roundRect(77, 246, 358, 112, 16)
              context.fill()
              context.strokeStyle = '#aa9067'
              context.lineWidth = 3
              context.stroke()
              context.fillStyle = '#f5e8c7'
              context.font = '600 104px monospace'
              context.fillText(timeText(ms), 256, 335, 334)
              context.fillStyle = '#e0c89a'
              context.font = '600 27px sans-serif'
              context.fillText(config.deadline === null ? 'FOCUS' : 'IN SESSION', 256, 150)
              context.font = '500 24px sans-serif'
              context.fillText(`${config.minutes} MIN`, 256, 400)
              texture!.needsUpdate = true
            }
          }
        }
        const finishes = [
          bindFinish(ctx, metal, 'brushed_steel', {
            color: 0xffce7d,
            metalness: 0.89,
            roughness: 1.05,
            relief: 8,
            overlay(mat, map) {
              mat.map = map
              // The belt cuts are subtle in bare steel. A tinted satin
              // finish amplifies their contrast in colour and gloss together.
              mat.onBeforeCompile = (shader) => {
                shader.fragmentShader = shader.fragmentShader
                  .replace(
                    '#include <map_fragment>',
                    `
                    #include <map_fragment>
                    float tooth = clamp((sampledDiffuseColor.g - .545) * 6.4, -.24, .24);
                    diffuseColor.rgb *= 1.0 + tooth;
                  `,
                  )
                  .replace(
                    '#include <roughnessmap_fragment>',
                    `
                    #include <roughnessmap_fragment>
                    roughnessFactor = clamp(roughnessFactor - tooth * .44, .17, .48);
                  `,
                  )
              }
            },
          }),
          bindFinish(ctx, darkMetal, 'brushed_steel', {
            color: 0xb48a54,
            metalness: 0.81,
            roughness: 1.15,
            relief: 6,
          }),
          bindFinish(ctx, face, 'leather', {
            color: 0x46a6d1,
            metalness: 0.035,
            roughness: 1.05,
            relief: 0.62,
            repeat: [2.1, 2.1],
          }),
        ]
        const ticker = clock(
          (config, ms) => {
            pointer.rotation.y = -(ms / (60 * 60_000)) * Math.PI * 2
            paint?.(config, ms)
          },
          ctx.dispatch,
          ctx.request,
        )
        let disposed = false
        const dispose = () => {
          if (disposed) return
          disposed = true
          ticker.dispose()
          ctx.signal.removeEventListener('abort', dispose)
          for (const release of finishes) release()
          ctx.root.remove(stand)
          const geometries = new Set<THREE.BufferGeometry>(),
            materials = new Set<THREE.Material>()
          stand.traverse((object) => {
            if (object instanceof THREE.InstancedMesh) object.dispose()
            if (object instanceof THREE.Mesh) {
              geometries.add(object.geometry)
              for (const material of Array.isArray(object.material)
                ? object.material
                : [object.material])
                materials.add(material)
            }
          })
          geometries.forEach((item) => item.dispose())
          materials.forEach((item) => item.dispose())
          texture?.dispose()
          shadowTexture?.dispose()
        }
        ctx.signal.addEventListener('abort', dispose, { once: true })
        return {
          update(state) {
            const [x, z] = state.config.position ?? [0.32, 0.22]
            const { rule } = state.config
            const pose = objectPose(
              rule && { rule, click: 'toggle' },
              0,
              !!rule && ruleActive(rule, state.view.facts),
            )
            stand.position.set(ctx.desk.x + x, ctx.desk.top + pose.lift, ctx.desk.z + z)
            stand.rotation.set(0, pose.yaw, pose.tilt)
            metal.emissive.setHex(pose.glow ? glowColors[pose.glow] : 0)
            ticker.update(state.config)
          },
          pick(ray) {
            group.updateWorldMatrix(true, true)
            const intersection = ray.intersectObject(hit)[0]
            if (!intersection) return undefined
            const point = group.worldToLocal(intersection.point.clone())
            return Math.hypot(point.x, point.z) <= 0.14 ? 'cycle' : 'toggle'
          },
          dispose,
        }
      },
      render2d(ctx) {
        const container = document.createElement('div')
        container.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;font:inherit'
        const readout = document.createElement('output')
        readout.style.cssText =
          'font-variant-numeric:tabular-nums;font-size:18px;font-weight:600;min-width:4em'
        const cycle = document.createElement('button'),
          toggle = document.createElement('button')
        for (const button of [cycle, toggle])
          button.style.cssText =
            'min-height:44px;padding:0 12px;border:1px solid;border-radius:7px;cursor:pointer'
        cycle.dataset.action = 'cycle'
        toggle.dataset.action = 'toggle'
        cycle.addEventListener('click', () => ctx.dispatch('cycle'))
        toggle.addEventListener('click', () => ctx.dispatch('toggle'))
        container.append(readout, cycle, toggle)
        ctx.root.append(container)
        const ticker = clock((config, ms) => {
          readout.textContent = timeText(ms)
          cycle.textContent = `${config.minutes} 分钟 · 切换`
          toggle.textContent = config.deadline !== null && ms > 0 ? '暂停' : '开始'
          readout.setAttribute('aria-label', `剩余 ${readout.textContent}`)
        }, ctx.dispatch)
        let disposed = false
        const dispose = () => {
          if (disposed) return
          disposed = true
          ticker.dispose()
          ctx.signal.removeEventListener('abort', dispose)
          container.remove()
        }
        ctx.signal.addEventListener('abort', dispose, { once: true })
        return {
          update(state) {
            ticker.update(state.config)
          },
          dispose,
        }
      },
    })
  },
}
export default plugin
